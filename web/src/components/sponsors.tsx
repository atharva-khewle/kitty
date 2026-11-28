"use client";

import { FileText, Info, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { TxLink } from "@/components/bits";
import { Badge, Button, Card, CardBody, CardHeader, Notice } from "@/components/ui";
import { ACCOUNTING_NOTE, ATTRIBUTION_RULE, UNATTRIBUTED_SLUG, type SponsorDeposit, type SponsorSummary, type SponsorView } from "@/lib/sponsors";
import { formatUsdc } from "@/lib/usdc";

/** The sponsor view of a club (public data). `initial` is the server-rendered copy; it is refreshed every few seconds and whenever `refreshKey` changes. */
export function useSponsorView(clubId: string, opts?: { initial?: SponsorView | null; refreshKey?: string | number; pollMs?: number }) {
  const [view, setView] = useState<SponsorView | null>(opts?.initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const refreshKey = opts?.refreshKey;
  const pollMs = opts?.pollMs ?? 8000;
  useEffect(() => {
    let off = false;
    const load = () =>
      fetch(`/api/clubs/${clubId}/sponsors`, { cache: "no-store" })
        .then(async (r) => {
          if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${r.status})`);
          return (await r.json()) as SponsorView;
        })
        .then((v) => {
          if (off) return;
          setView(v);
          setError(null);
        })
        .catch((e) => !off && setError(e instanceof Error ? e.message : String(e)));
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, pollMs);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, [clubId, refreshKey, pollMs]);
  return { view, error };
}

/** YYYY-MM-DD from an ISO timestamp (no locale, so the server-rendered and browser-rendered text are identical). */
const day = (iso: string) => iso.slice(0, 10);

export function earmarkText(earmark: number[], names: Map<number, string>): string {
  return earmark.length ? earmark.map((id) => names.get(id) ?? `Category ${id}`).join(", ") : "Any category";
}

function depositsOf(view: SponsorView, s: SponsorSummary): SponsorDeposit[] {
  return view.deposits.filter((d) => d.slug === s.slug);
}

/** The accounting-view label and the one-sentence rule. Shown wherever sponsor figures appear. */
export function AccountingNote({ className }: { className?: string }) {
  return (
    <Notice tone="info" className={className}>
      <p className="flex items-start gap-2">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          <strong>{ACCOUNTING_NOTE}</strong>
          <span className="mt-1 block text-muted">Rule: {ATTRIBUTION_RULE}</span>
        </span>
      </p>
    </Notice>
  );
}

function SponsorCard({ view, s, names }: { view: SponsorView; s: SponsorSummary; names: Map<number, string> }) {
  const deposits = depositsOf(view, s);
  const allEarmarked = deposits.length > 0 && deposits.every((d) => d.earmark.length > 0);
  const someEarmarked = deposits.some((d) => d.earmark.length > 0);
  const earmarkNames = [...new Set(deposits.flatMap((d) => d.earmark))].map((id) => names.get(id) ?? `Category ${id}`).join(", ");
  const maxSpend = Math.max(1, ...s.spendByCategory.map((c) => c.amountMinor));
  return (
    <Card className="p-5" id={`sponsor-${s.slug}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-tight">
            <span className="break-words">{s.name}</span>
            {s.slug === UNATTRIBUTED_SLUG ? (
              <Badge tone="warn">no sponsor tag</Badge>
            ) : allEarmarked ? (
              <Badge tone="primary">earmarked: {earmarkNames}</Badge>
            ) : someEarmarked ? (
              <Badge tone="primary">general + earmarked: {earmarkNames}</Badge>
            ) : (
              <Badge>general</Badge>
            )}
          </h3>
        </div>
        <Link href={`/c/${view.club.id}/sponsors/${s.slug}`} className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">
          <FileText className="size-4" aria-hidden /> Printable report
        </Link>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Deposited</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{formatUsdc(s.depositedMinor)}</div>
          <div className="text-xs text-muted">USDC</div>
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Spent on their behalf</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{formatUsdc(s.attributedMinor)}</div>
          <div className="text-xs text-muted">USDC · {s.claims.length} claim{s.claims.length === 1 ? "" : "s"}</div>
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Remaining</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{formatUsdc(s.remainingMinor)}</div>
          <div className="text-xs text-muted">USDC</div>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        <div className="text-xs font-medium uppercase tracking-wide text-muted">Spent by category</div>
        {s.spendByCategory.length === 0 ? (
          <p className="text-sm text-muted">Nothing has been paid out of this sponsor&apos;s money yet.</p>
        ) : (
          s.spendByCategory.map((c) => (
            <div key={c.categoryId}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{names.get(c.categoryId) ?? `Category ${c.categoryId}`}</span>
                <span className="tabular-nums text-muted">{formatUsdc(c.amountMinor)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-card2">
                <div className="h-full rounded-full bg-primary" style={{ width: `${(c.amountMinor / maxSpend) * 100}%` }} />
              </div>
            </div>
          ))
        )}
      </div>

      <div className="mt-4 space-y-2 border-t border-border pt-4">
        <div className="text-xs font-medium uppercase tracking-wide text-muted">Deposits and their on-chain tag</div>
        {deposits.map((d) => (
          <div key={d.id} className="rounded-lg bg-card2 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="tabular-nums">
                <strong>{formatUsdc(d.amountMinor)} USDC</strong> <span className="text-muted">on {day(d.at)}</span>
              </span>
              <span className="inline-flex items-center gap-2">
                <Badge>{earmarkText(d.earmark, names)}</Badge>
                <TxLink sig={d.txSig} />
              </span>
            </div>
            {d.memo ? (
              <p className="mt-2 break-all font-mono text-[11px] text-muted" title="The memo recorded in this deposit's transaction">
                {d.memo}
              </p>
            ) : (
              <p className="mt-2 text-xs text-muted">{d.simulated ? "Simulated deposit: no transaction, so no on-chain memo." : "No sponsor memo in this transaction."}</p>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Public proof-page section: every sponsor, what their money paid for, and the tag of each deposit. */
export function SponsorsSection({ view }: { view: SponsorView | null }) {
  if (!view) return null;
  const { attribution: a } = view;
  if (a.sponsors.length === 0 && a.unattributed.amountMinor === 0) return null;
  const names = new Map(view.categories.map((c) => [c.id, c.name]));
  return (
    <section className="space-y-3" aria-labelledby="sponsors-heading">
      <div>
        <h2 id="sponsors-heading" className="text-lg font-semibold tracking-tight">
          Sponsors
        </h2>
        <p className="text-sm text-muted">Where each sponsor&apos;s money went.</p>
      </div>
      <AccountingNote />
      {view.unrecordedDepositMinor > 0 ? (
        <Notice tone="warn">
          {formatUsdc(view.unrecordedDepositMinor)} USDC reached the vault without being recorded here, so it is in no sponsor&apos;s total.
        </Notice>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {a.sponsors.map((s) => (
          <SponsorCard key={s.slug} view={view} s={s} names={names} />
        ))}
      </div>
      {a.unattributed.amountMinor > 0 ? (
        <Notice tone="warn">
          <strong>{formatUsdc(a.unattributed.amountMinor)} USDC</strong> of paid claims could not be charged to any recorded deposit (the money was not deposited yet, or was never recorded).
          {a.unattributed.spendByCategory.length ? (
            <span className="text-muted"> {a.unattributed.spendByCategory.map((c) => `${names.get(c.categoryId) ?? `Category ${c.categoryId}`} ${formatUsdc(c.amountMinor)}`).join(" · ")}</span>
          ) : null}
        </Notice>
      ) : null}
    </section>
  );
}

/** Compact card for the club dashboard: totals per sponsor with a link to the printable report. */
export function SponsorTotalsCard({ view }: { view: SponsorView | null }) {
  const a = view?.attribution;
  if (!view || !a || (a.sponsors.length === 0 && a.unattributed.amountMinor === 0)) return null;
  return (
    <Card>
      <CardHeader title="Sponsors" subtitle="What each sponsor's money paid for (accounting view)." />
      <CardBody className="space-y-3">
        {a.sponsors.map((s) => (
          <div key={s.slug} className="text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate font-medium" title={s.name}>
                {s.name}
              </span>
              <Link href={`/c/${view.club.id}/sponsors/${s.slug}`} className="shrink-0 text-xs text-primary underline-offset-2 hover:underline">
                report
              </Link>
            </div>
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted">
              <span>deposited {formatUsdc(s.depositedMinor)}</span>
              <span>spent {formatUsdc(s.attributedMinor)}</span>
              <span>left {formatUsdc(s.remainingMinor)}</span>
            </div>
          </div>
        ))}
        {a.unattributed.amountMinor > 0 ? <p className="text-xs text-warn">{formatUsdc(a.unattributed.amountMinor)} USDC of payouts is not covered by any recorded deposit.</p> : null}
        <Link href={`/c/${view.club.id}/proof#sponsors-heading`} className="block text-xs text-muted hover:text-fg">
          How this is computed &rarr;
        </Link>
      </CardBody>
    </Card>
  );
}

/** "Print / Save as PDF" for the printable sponsor report (the browser's print dialog offers PDF). */
export function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      <Printer className="size-4" aria-hidden /> Print / Save as PDF
    </Button>
  );
}
