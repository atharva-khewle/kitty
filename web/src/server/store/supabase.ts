import type { ClaimRow, ClubRow, EventRow, MemberRow, Stats } from "@/lib/types";
import { getServiceClient } from "../supabase";
import { isTestClub, newInviteCode, pickFeaturedClub, type DuplicateStore, type Store } from "./types";

const BUCKET = "receipts";

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

export function createSupabaseStore(): Store {
  const db = () => getServiceClient();

  const dup: DuplicateStore = {
    async findByReceiptHash(hash) {
      const r = await db().from("claims").select("id").eq("receipt_hash", hash).neq("status", "failed").limit(1);
      const row = must(r, "findByReceiptHash")[0];
      return row ? { claimId: row.id as string } : null;
    },
    async findByFingerprint(fp) {
      const r = await db().from("claims").select("id").eq("fingerprint", fp).neq("status", "failed").limit(1);
      const row = must(r, "findByFingerprint")[0];
      return row ? { claimId: row.id as string } : null;
    },
    async findSimilarPhash(phash, maxDistance) {
      const r = await db().rpc("find_similar_phash", { p_phash: phash, p_max_distance: maxDistance });
      const rows = must(r, "findSimilarPhash") as { claim_id: string; distance: number }[];
      return rows.map((x) => ({ claimId: x.claim_id, distance: x.distance }));
    },
    async recentClaimsByMember(wallet, sinceIso) {
      const r = await db()
        .from("claims")
        .select("amount_minor, extracted, created_at")
        .eq("member_wallet", wallet)
        .gte("created_at", sinceIso)
        .neq("status", "failed");
      return (must(r, "recentClaimsByMember") as { amount_minor: number; extracted: Record<string, unknown> | null }[]).map(
        (c) => ({
          amountMinor: Number(c.amount_minor),
          vendor: (c.extracted?.vendor as string | undefined) ?? undefined,
          date: (c.extracted?.date as string | undefined) ?? undefined,
        }),
      );
    },
  };

  return {
    kind: "supabase",

    async getClub(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const r = await db().from("clubs").select("*").eq("id", id).maybeSingle();
      return must(r, "getClub") as ClubRow | null;
    },
    async getClubByInvite(code) {
      const r = await db().from("clubs").select("*").eq("invite_code", code).maybeSingle();
      return must(r, "getClubByInvite") as ClubRow | null;
    },
    async createClub(input) {
      const r = await db()
        .from("clubs")
        .insert({ ...input, invite_code: newInviteCode() })
        .select("*")
        .single();
      return must(r, "createClub") as ClubRow;
    },
    async updateClubPolicy(id, policy) {
      must(await db().from("clubs").update({ policy_json: policy }).eq("id", id).select("id"), "updateClubPolicy");
    },
    async updateClubEvent(id, ev) {
      must(
        await db().from("clubs").update({ event_url: ev.url, event_stats: ev.stats, event_stats_at: ev.at }).eq("id", id).select("id"),
        "updateClubEvent",
      );
    },
    async listClubs(limit = 50) {
      const r = await db().from("clubs").select("*").order("created_at", { ascending: false }).limit(limit);
      return must(r, "listClubs") as ClubRow[];
    },

    async listMemberships(wallet) {
      const mr = await db().from("members").select("*").eq("wallet", wallet).neq("status", "removed");
      const members = must(mr, "listMemberships") as MemberRow[];
      if (!members.length) return [];
      const cr = await db().from("clubs").select("*").in("id", members.map((x) => x.club_id));
      const clubs = new Map((must(cr, "listMemberships.clubs") as ClubRow[]).map((c) => [c.id, c]));
      return members.flatMap((member) => {
        const club = clubs.get(member.club_id);
        return club ? [{ member, club }] : [];
      });
    },
    async getMember(clubId, wallet) {
      const r = await db().from("members").select("*").eq("club_id", clubId).eq("wallet", wallet).maybeSingle();
      return must(r, "getMember") as MemberRow | null;
    },
    async listMembers(clubId) {
      const r = await db().from("members").select("*").eq("club_id", clubId).order("created_at");
      return must(r, "listMembers") as MemberRow[];
    },
    async upsertMember(input) {
      const prev = await this.getMember(input.club_id, input.wallet);
      const row = {
        club_id: input.club_id,
        wallet: input.wallet,
        payout: input.payout ?? prev?.payout ?? input.wallet,
        display_name: input.display_name ?? prev?.display_name ?? null,
        email: input.email ?? prev?.email ?? null,
        status: input.status ?? prev?.status ?? "pending",
        member_pda: input.member_pda ?? prev?.member_pda ?? null,
      };
      const r = await db().from("members").upsert(row, { onConflict: "club_id,wallet" }).select("*").single();
      return must(r, "upsertMember") as MemberRow;
    },

    async createClaim(input) {
      const r = await db().from("claims").insert(input).select("*").single();
      return must(r, "createClaim") as ClaimRow;
    },
    async getClaim(id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const r = await db().from("claims").select("*").eq("id", id).maybeSingle();
      return must(r, "getClaim") as ClaimRow | null;
    },
    async updateClaim(id, patch) {
      const r = await db().from("claims").update(patch).eq("id", id).select("*").single();
      return must(r, "updateClaim") as ClaimRow;
    },
    async listClaims(clubId) {
      const r = await db().from("claims").select("*").eq("club_id", clubId).order("created_at", { ascending: false }).limit(500);
      return must(r, "listClaims") as ClaimRow[];
    },

    async addEvent(e) {
      const r = await db()
        .from("events")
        .insert({ club_id: e.club_id, claim_id: e.claim_id ?? null, kind: e.kind, data: e.data ?? {}, tx_sig: e.tx_sig ?? null })
        .select("*")
        .single();
      return must(r, "addEvent") as EventRow;
    },
    async listEvents(clubId, limit = 100, kinds) {
      let q = db().from("events").select("*").eq("club_id", clubId);
      if (kinds) q = q.in("kind", [...kinds]);
      const r = await q.order("id", { ascending: false }).limit(limit);
      return must(r, "listEvents") as EventRow[];
    },

    duplicateStore: () => dup,

    async stats(): Promise<Stats> {
      // E2E test clubs ("E2E ...") are excluded from every public number and from the featured club
      const cr = await db().from("clubs").select("id,name,onchain_id").order("created_at", { ascending: false }).limit(500);
      const all = must(cr, "stats.clubs") as { id: string; name: string; onchain_id: number | null }[];
      const clubs = all.filter((c) => !isTestClub(c.name));
      const ids = clubs.map((c) => c.id);
      const featuredClubId = pickFeaturedClub(clubs);
      if (ids.length === 0) return { clubs: 0, claims: 0, paidMinor: 0, paidCount: 0, flaggedCount: 0, featuredClubId };
      const [claims, paid, flagged] = await Promise.all([
        db().from("claims").select("id", { count: "exact", head: true }).in("club_id", ids).neq("status", "failed"),
        db().from("claims").select("amount_minor").eq("status", "paid").in("club_id", ids).limit(5000),
        db().from("claims").select("id", { count: "exact", head: true }).in("club_id", ids).eq("decision", "flag"),
      ]);
      const paidRows = must(paid, "stats.paid") as { amount_minor: number }[];
      return {
        clubs: ids.length,
        claims: claims.count ?? 0,
        paidMinor: paidRows.reduce((a, c) => a + Number(c.amount_minor), 0),
        paidCount: paidRows.length,
        flaggedCount: flagged.count ?? 0,
        featuredClubId,
      };
    },

    async createUpload(path) {
      const r = await db().storage.from(BUCKET).createSignedUploadUrl(path);
      if (r.error || !r.data) throw new Error(`createSignedUploadUrl: ${r.error?.message ?? "no data"}`);
      return { mode: "signed", path: r.data.path, url: r.data.signedUrl, token: r.data.token };
    },
    async putReceipt(path, bytes, mimeType) {
      const r = await db().storage.from(BUCKET).upload(path, bytes, { contentType: mimeType, upsert: true });
      if (r.error) throw new Error(`upload: ${r.error.message}`);
    },
    async getReceipt(path) {
      const r = await db().storage.from(BUCKET).download(path);
      if (r.error || !r.data) return null;
      return { bytes: new Uint8Array(await r.data.arrayBuffer()), mimeType: r.data.type || "application/octet-stream" };
    },
    async signedReceiptUrl(path, expiresInSecs) {
      const r = await db().storage.from(BUCKET).createSignedUrl(path, expiresInSecs);
      return r.data?.signedUrl ?? null;
    },
  };
}
