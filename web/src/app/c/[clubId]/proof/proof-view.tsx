"use client";

import { address } from "@solana/kit";
import { BadgeCheck, Download, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AskTreasury } from "@/components/ask-treasury";
import { AddrLink, HashChip, StatusChip, TxLink } from "@/components/bits";
import { ClosedPeriods } from "@/components/closed-periods";
import { CostPerAttendee, ProvenanceBadge } from "@/components/extras";
import { SponsorsSection, useSponsorView } from "@/components/sponsors";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Notice, Skeleton, Stat } from "@/components/ui";
import { useAppConfig, useClubLive } from "@/lib/api";
import { toHex, verdictHashHex } from "@/lib/canonical";
import { fetchMaybeClaim } from "@/lib/kitty-program";
import type { SponsorView } from "@/lib/sponsors";
import type { PublicClaim } from "@/lib/types";
import { createRpc } from "@/lib/tx";
import { formatUsdc } from "@/lib/usdc";

type VerifyState = "ok" | "bad" | "offchain" | "unreachable" | "none";
interface VerifyResult {
  state: VerifyState;
  message: string;
  local?: string;
  chain?: string;
}

/** Recompute sha256(canonicalJson(verdict)) in the browser and compare it with the on-chain Claim.verdict_hash. */
async function verifyClaim(c: PublicClaim, rpcUrl: string): Promise<VerifyResult> {
  if (!c.verdict || !c.verdict_hash) return { state: "none", message: "No verdict is stored for this claim yet." };
  const local = await verdictHashHex(c.verdict);
  if (local !== c.verdict_hash) {
    return { state: "bad", message: "The stored verdict does not hash to the stored verdict hash.", local };
  }
  if (!c.claim_pda) {
    return {
      state: "offchain",
      message: c.simulated
        ? "Hash recomputed and it matches the stored hash. This claim has no on-chain account (it was simulated), so there is nothing on-chain to compare against."
        : "Hash recomputed and it matches the stored hash. This claim never reached the chain (the agent rejected it as a duplicate, or its transaction failed), so there is no on-chain account to compare against.",
      local,
    };
  }
  try {
    const acct = await fetchMaybeClaim(createRpc(rpcUrl), address(c.claim_pda));
    if (!acct) return { state: "unreachable", message: "The claim account was not found on the cluster. Is the validator running and reset?", local };
    const chain = toHex(acct.verdictHash);
    if (chain === local) return { state: "ok", message: "Match: the verdict shown here is byte-for-byte what the agent attested on-chain.", local, chain };
    return { state: "bad", message: "MISMATCH: the on-chain verdict hash differs from the verdict shown here.", local, chain };
  } catch (e) {
    return { state: "unreachable", message: `Could not read the chain (${e instanceof Error ? e.message : "RPC error"}). Hash matches the stored hash only.`, local };
  }
}

const VERIFY_TONE = { ok: "ok", bad: "bad", offchain: "warn", unreachable: "warn", none: "neutral" } as const;
const VERIFY_LABEL = { ok: "Verified on-chain", bad: "Mismatch", offchain: "Matches stored hash (not on-chain)", unreachable: "Chain unreachable", none: "No verdict" } as const;

/** The client half of the proof page. `initialSponsors` is rendered on the server so the sponsor section is in the first HTML. */
export function ProofView({ clubId, initialSponsors }: { clubId: string; initialSponsors: SponsorView | null }) {
  const cfg = useAppConfig();
  const { data, error, loading } = useClubLive(clubId, { auth: false, pollMs: 6000 });
  const sponsors = useSponsorView(clubId, { initial: initialSponsors, refreshKey: `${data?.totals.depositedMinor}:${data?.totals.paidMinor}:${data?.claims.length}` });
  const [results, setResults] = useState<Record<string, VerifyResult | "running">>({});

  const club = data?.club;
  const cats = useMemo(() => new Map((club?.policy.categories ?? []).map((c) => [c.id, c.name])), [club]);

  const byCategory = useMemo(() => {
    const m = new Map<number, number>();
    for (const c of data?.claims ?? []) if (c.status === "paid") m.set(c.category_id, (m.get(c.category_id) ?? 0) + c.amount_minor);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);

  async function verify(c: PublicClaim) {
    setResults((r) => ({ ...r, [c.id]: "running" }));
    const res = await verifyClaim(c, cfg?.rpcUrl ?? "http://127.0.0.1:8899");
    setResults((r) => ({ ...r, [c.id]: res }));
  }

  async function verifyAll() {
    for (const c of data?.claims ?? []) if (c.verdict_hash) await verify(c);
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-80" />
        <Skeleton className="h-28" />
        {/* the sponsor section is server-rendered public data: it is in the first HTML while the rest loads */}
        <SponsorsSection view={sponsors.view} />
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (error && !data) return <Notice tone="bad">Could not load this proof page: {error}</Notice>;
  if (!data || !club) return null;

  const { totals, claims } = data;
  const paid = claims.filter((c) => c.status === "paid");
  const flagged = claims.filter((c) => c.decision === "flag").length;
  const maxCat = byCategory[0]?.[1] ?? 0;
  const anySimulated = claims.some((c) => c.simulated) || totals.source === "derived";

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-1 inline-flex items-center gap-1.5 text-sm font-medium text-ok">
            <ShieldCheck className="size-4" aria-hidden /> Public proof of spend
          </p>
          <h1 className="text-3xl font-semibold tracking-tight">{club.name}</h1>
          <p className="mt-1 max-w-2xl text-muted">
            Every payout from this club&apos;s vault, with the receipt it was based on. Hashes below let you check that nothing was changed after the agent attested it.
          </p>
        </div>
        <div className="flex gap-2">
          <a href={`/api/clubs/${club.id}/report`}>
            <Button variant="secondary">
              <Download className="size-4" aria-hidden /> CSV grant report
            </Button>
          </a>
          <Button onClick={verifyAll}>
            <BadgeCheck className="size-4" aria-hidden /> Verify all
          </Button>
        </div>
      </div>

      {anySimulated ? (
        <Notice tone="warn">
          Some figures on this page are <strong>simulated</strong> (no on-chain account behind them). Those rows are tagged &quot;simulated&quot; and totals are marked derived.
        </Notice>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardBody className="pt-5">
            <Stat label="Deposited" value={`${formatUsdc(totals.depositedMinor)}`} hint={`USDC · ${totals.source === "onchain" ? "from chain" : "derived"}`} />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Paid out" value={formatUsdc(totals.paidMinor)} hint={`${paid.length} payouts`} />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Still in the vault" value={formatUsdc(totals.vaultMinor)} hint="USDC" />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Risky claims caught" value={String(flagged)} hint="flagged for human review" />
          </CardBody>
        </Card>
      </div>

      <SponsorsSection view={sponsors.view} />

      <ClosedPeriods clubId={club.id} rpcUrl={cfg?.rpcUrl ?? "http://127.0.0.1:8899"} refreshKey={`${totals.paidMinor}:${claims.length}`} />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section className="space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">Every claim</h2>
          {claims.length === 0 ? (
            <EmptyState title="No claims yet" />
          ) : (
            claims.map((c) => {
              const v = results[c.id];
              return (
                <Card key={c.id} id={`claim-${c.id}`} className="scroll-mt-24 p-4 transition">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{c.vendor ?? "Unknown vendor"}</h3>
                        <StatusChip claim={c} threshold={club.policy.threshold} />
                        <ProvenanceBadge verdict={c.verdict} />
                      </div>
                      <p className="text-sm text-muted">
                        {cats.get(c.category_id) ?? `Category ${c.category_id}`} · receipt dated {c.receipt_date ?? "unknown"} · filed {new Date(c.created_at).toLocaleDateString()}
                      </p>
                      {c.status === "failed" && c.failure?.message ? (
                        <p className="mt-1 break-words text-sm text-bad">
                          {c.failure.stage === "chain" ? "On-chain step failed: " : ""}
                          {c.failure.message}
                        </p>
                      ) : null}
                    </div>
                    <div className="text-xl font-semibold tabular-nums">{formatUsdc(c.amount_minor)} USDC</div>
                  </div>

                  <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                    <div className="flex items-center gap-2">
                      <span className="text-muted">Receipt hash</span> <HashChip hash={c.receipt_hash} />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted">Verdict hash</span> <HashChip hash={c.verdict_hash} />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted">Agent attested</span>{" "}
                      {c.status === "processing" ? (
                        <span className="text-muted">pending</span>
                      ) : c.tx_attest || c.simulated ? (
                        <TxLink sig={c.tx_attest} />
                      ) : c.status === "failed" ? (
                        <Badge tone="bad">failed{c.failure?.stage === "chain" ? " on-chain" : ""}</Badge>
                      ) : (
                        <span className="text-muted">not sent (rejected before the chain)</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted">Payout</span>
                      {c.status === "paid" ? <TxLink sig={c.tx_pay} /> : <span className="text-muted">{c.status === "rejected" ? "rejected" : "not paid"}</span>}
                    </div>
                    {c.claim_pda ? (
                      <div className="flex items-center gap-2">
                        <span className="text-muted">Claim account</span> <AddrLink addr={c.claim_pda} />
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3">
                    <Button size="sm" variant="secondary" onClick={() => verify(c)} disabled={!c.verdict_hash || v === "running"}>
                      {v === "running" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BadgeCheck className="size-3.5" aria-hidden />}
                      Verify
                    </Button>
                    {v && v !== "running" ? (
                      <div className="min-w-0 flex-1 space-y-1">
                        <Badge tone={VERIFY_TONE[v.state]}>
                          {v.state === "bad" ? <ShieldAlert className="size-3" aria-hidden /> : null}
                          {VERIFY_LABEL[v.state]}
                        </Badge>
                        <p className="text-xs text-muted">{v.message}</p>
                        {v.local ? (
                          <p className="break-all font-mono text-[11px] text-muted">
                            recomputed {v.local}
                            {v.chain ? ` · on-chain ${v.chain}` : ""}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted">Recomputes sha256 of the verdict in your browser and compares it to the on-chain claim.</span>
                    )}
                  </div>
                </Card>
              );
            })
          )}
        </section>

        <aside className="space-y-6">
          <AskTreasury clubId={club.id} claims={claims} compact />
          <CostPerAttendee detail={data} />
          <Card>
            <CardHeader title="Spend by category" subtitle="Paid claims only" />
            <CardBody className="space-y-3">
              {byCategory.length === 0 ? (
                <p className="text-sm text-muted">Nothing paid yet.</p>
              ) : (
                byCategory.map(([id, minor]) => (
                  <div key={id}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{cats.get(id) ?? `Category ${id}`}</span>
                      <span className="tabular-nums text-muted">{formatUsdc(minor)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-card2">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${maxCat ? (minor / maxCat) * 100 : 0}%` }} />
                    </div>
                  </div>
                ))
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="The rules (enforced on-chain)" />
            <CardBody className="space-y-2 text-sm text-muted">
              <p>
                Auto-pay up to <strong className="text-fg">{formatUsdc(club.policy.autoPayLimitMinor)} USDC</strong> when the agent approves.
              </p>
              {(club.policy.dailyAutoCapMinor ?? 0) > 0 ? (
                <p data-testid="daily-cap-line">
                  Without a human, at most <strong className="text-fg">{formatUsdc(club.policy.dailyAutoCapMinor ?? 0)} USDC</strong> can leave per day.
                </p>
              ) : null}
              <p>
                Everything else needs <strong className="text-fg">{club.policy.threshold} of {club.policy.approvers.length}</strong> approvers.
              </p>
              {club.policy.categories.map((c) => (
                <p key={c.id}>
                  {c.name}: cap {formatUsdc(c.capMinor)} USDC{c.periodSecs ? ` per ${Math.round(c.periodSecs / 86400)} days` : ""}
                </p>
              ))}
              <div className="pt-2">{club.pda ? <AddrLink addr={club.pda} label="club account on-chain" /> : <Badge tone="warn">no on-chain account (simulated)</Badge>}</div>
            </CardBody>
          </Card>
          <Link href={`/c/${club.id}`} className="block text-sm text-muted hover:text-fg">
            Club dashboard &rarr;
          </Link>
        </aside>
      </div>
    </div>
  );
}
