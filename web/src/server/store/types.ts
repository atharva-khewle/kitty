import type { ClaimRow, ClubRow, EventRow, EventStatsDTO, MemberRow, MemberStatus, PolicyJson, Stats } from "@/lib/types";

/** The agent package's DuplicateStore (CONTRACT section 6), backed by whichever store is active. */
export interface DuplicateStore {
  findByReceiptHash(hash: string): Promise<{ claimId: string } | null>;
  findByFingerprint(fp: string): Promise<{ claimId: string } | null>;
  findSimilarPhash(phash: string, maxDistance: number): Promise<{ claimId: string; distance: number }[]>;
  recentClaimsByMember(
    wallet: string,
    sinceIso: string,
  ): Promise<{ amountMinor: number; vendor?: string; date?: string }[]>;
}

export type NewClub = Omit<ClubRow, "id" | "invite_code" | "created_at" | "event_url" | "event_stats" | "event_stats_at">;

export interface NewClaim {
  club_id: string;
  member_wallet: string;
  amount_minor: number;
  category_id: number;
  note: string | null;
  source_type: ClaimRow["source_type"];
  source_url: string | null;
  file_path: string | null;
}

export interface NewEvent {
  club_id: string;
  claim_id?: string | null;
  kind: string;
  /** public-safe data only: never notes, emails or file paths */
  data?: Record<string, unknown>;
  tx_sig?: string | null;
}

export interface UpsertMember {
  club_id: string;
  wallet: string;
  payout?: string | null;
  display_name?: string | null;
  email?: string | null;
  status?: MemberStatus;
  member_pda?: string | null;
}

/** Everything the server routes need from persistence. Two implementations: memory (mock mode) and Supabase. */
export interface Store {
  readonly kind: "memory" | "supabase";

  getClub(id: string): Promise<ClubRow | null>;
  getClubByInvite(code: string): Promise<ClubRow | null>;
  createClub(input: NewClub): Promise<ClubRow>;
  updateClubPolicy(id: string, policy: PolicyJson): Promise<void>;
  updateClubEvent(id: string, ev: { url: string | null; stats: EventStatsDTO | null; at: string | null }): Promise<void>;
  listClubs(limit?: number): Promise<ClubRow[]>;

  /** every club this wallet belongs to (any status except removed) */
  listMemberships(wallet: string): Promise<{ member: MemberRow; club: ClubRow }[]>;
  getMember(clubId: string, wallet: string): Promise<MemberRow | null>;
  listMembers(clubId: string): Promise<MemberRow[]>;
  upsertMember(input: UpsertMember): Promise<MemberRow>;

  createClaim(input: NewClaim): Promise<ClaimRow>;
  getClaim(id: string): Promise<ClaimRow | null>;
  updateClaim(id: string, patch: Partial<Omit<ClaimRow, "id" | "club_id" | "created_at">>): Promise<ClaimRow>;
  listClaims(clubId: string): Promise<ClaimRow[]>;

  addEvent(e: NewEvent): Promise<EventRow>;
  listEvents(clubId: string, limit?: number): Promise<EventRow[]>;

  duplicateStore(): DuplicateStore;
  stats(): Promise<Stats>;

  // Receipt files (private)
  /** returns a signed upload target. memory mode: the client PUTs raw bytes to `url` (our own route) */
  createUpload(path: string): Promise<{ mode: "signed" | "memory"; path: string; url: string; token?: string }>;
  putReceipt(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  getReceipt(path: string): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
  /** short-lived URL a staff member can open to view the receipt */
  signedReceiptUrl(path: string, expiresInSecs: number): Promise<string | null>;
}

export function newInviteCode(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** Hamming distance between two hex strings of equal nominal length (perceptual hashes). */
export function hexHamming(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  const x = a.padStart(len, "0");
  const y = b.padStart(len, "0");
  let dist = 0;
  for (let i = 0; i < len; i++) {
    let v = parseInt(x[i], 16) ^ parseInt(y[i], 16);
    while (v) {
      dist += v & 1;
      v >>= 1;
    }
  }
  return dist;
}
