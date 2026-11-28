import { authenticate } from "@/server/auth";
import { simHistoryOf, simPolicyOf } from "@/server/claim-history";
import { HttpError, int, json, readJson, route } from "@/server/http";
import { simulateClubPolicy, type SimPolicy } from "@/server/pipeline";
import { getStore } from "@/server/store";

export const runtime = "nodejs";
export const maxDuration = 30;

interface Body {
  /** proposed auto-pay limit, USDC base units (on chain: set_policy.auto_pay_limit) */
  autoPayLimitMinor?: unknown;
  /** proposed blocked keywords (off chain, the agent enforces them) */
  blockedKeywords?: unknown;
  /** proposed receipt age window in days (off chain) */
  dateWindowDays?: unknown;
  /** proposed category caps by id, USDC base units (on chain: set_budget.cap) */
  categories?: unknown;
}

/** Fields left out of the body stay as they are today. Throws 400 on malformed input. */
function proposedPolicy(current: SimPolicy, b: Body): SimPolicy {
  const next: SimPolicy = { ...current, categories: current.categories.map((c) => ({ ...c })) };
  if (b.autoPayLimitMinor !== undefined) next.autoPayLimitMinor = int(b.autoPayLimitMinor, "autoPayLimitMinor", { min: 0, max: Number.MAX_SAFE_INTEGER });
  if (b.dateWindowDays !== undefined) next.dateWindowDays = int(b.dateWindowDays, "dateWindowDays", { min: 1, max: 365 });
  if (b.blockedKeywords !== undefined) {
    if (!Array.isArray(b.blockedKeywords)) throw new HttpError(400, "blockedKeywords must be a list");
    next.blockedKeywords = b.blockedKeywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 30);
  }
  if (b.categories !== undefined) {
    if (!Array.isArray(b.categories)) throw new HttpError(400, "categories must be a list");
    for (const raw of b.categories as Record<string, unknown>[]) {
      const id = int(raw?.id, "category id", { min: 0, max: 255 });
      const cat = next.categories.find((c) => c.id === id);
      if (!cat) throw new HttpError(400, `Category ${id} does not exist in this club`);
      if (raw.capMinor !== undefined) cat.capMinor = int(raw.capMinor, "category capMinor", { min: 0, max: Number.MAX_SAFE_INTEGER });
    }
  }
  return next;
}

/**
 * Policy what-if (admin or approver): replay the deterministic rules over this club's past claims under a PROPOSED policy
 * and return what would have changed. Nothing is written, nothing is signed, and the AI extraction is not re-run.
 */
export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const { raw, body } = await readJson<Body>(req);
  const caller = await authenticate(req, raw);
  if (!caller) throw new HttpError(401, "Sign in with your wallet first");
  const store = getStore();
  const club = await store.getClub(id);
  if (!club) throw new HttpError(404, "Club not found");
  const staff = caller.wallet === club.admin_wallet || Boolean(club.policy_json.approvers?.includes(caller.wallet));
  if (!staff) throw new HttpError(403, "Only the admin or an approver can simulate a policy change");

  const current = simPolicyOf(club.policy_json);
  const proposed = proposedPolicy(current, body);
  const claims = await store.listClaims(club.id);
  const sim = simulateClubPolicy(simHistoryOf(claims), current, proposed);
  const vendors = new Map(claims.map((c) => [c.id, String((c.extracted?.vendor as string | undefined) ?? "")]));
  return json({
    ...sim,
    claims: sim.claims.map((c) => ({ ...c, vendor: vendors.get(c.id) ?? "" })),
    current,
    proposed,
  });
});
