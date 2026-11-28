import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TxLink } from "@/components/bits";
import { PrintButton } from "@/components/sponsors";
import { Badge } from "@/components/ui";
import { ACCOUNTING_NOTE, ATTRIBUTION_RULE, UNATTRIBUTED_SLUG } from "@/lib/sponsors";
import { formatUsdc } from "@/lib/usdc";
import { loadSponsorView } from "@/server/sponsor-view";
import { getStore } from "@/server/store";

/**
 * Printable sponsor report. PUBLIC: the same data the proof page shows (deposits, the claims their money paid for,
 * transaction links, verdict hashes), never notes, member identity or receipt files. A server component so the whole
 * report is in the HTML and prints exactly as it reads on screen.
 */

const PRINT_CSS = `
.print-only { display: none; }
@media print {
  @page { margin: 14mm; }
  :root { color-scheme: light; --bg: #fff; --fg: #111; --muted: #444; --card: #fff; --card2: #f3f3f3; --border: #bbb; --primary: #2b1fa0; --ok: #0a6b48; --warn: #8a5a00; --bad: #a11; --info: #1f4fa0; }
  html, body { background: #fff !important; color: #111 !important; }
  /* the app chrome (site header and footer); the report itself uses no header or footer elements */
  header, footer { display: none !important; }
  main { max-width: none !important; padding: 0 !important; }
  .no-print { display: none !important; }
  .print-only { display: inline !important; }
  .report { font-size: 11px; line-height: 1.4; }
  .report h1 { font-size: 20px; }
  .report table { width: 100%; border-collapse: collapse; }
  .report th, .report td { border-bottom: 1px solid #ccc; padding: 4px 6px; vertical-align: top; }
  .report tr, .report .keep { break-inside: avoid; }
  .report a { color: inherit; text-decoration: none; }
}
`;

const day = (iso: string) => iso.slice(0, 10);

function Sig({ sig }: { sig: string | null }) {
  if (!sig) return <TxLink sig={null} />;
  return (
    <>
      <span className="no-print">
        <TxLink sig={sig} />
      </span>
      <code className="print-only break-all font-mono text-[10px]">{sig}</code>
    </>
  );
}

export default async function SponsorReportPage({ params }: { params: Promise<{ clubId: string; slug: string }> }) {
  await connection();
  const { clubId, slug } = await params;
  const view = await loadSponsorView(getStore(), clubId);
  if (!view) notFound();
  const s = view.attribution.sponsors.find((x) => x.slug === slug);
  if (!s) notFound();

  const names = new Map(view.categories.map((c) => [c.id, c.name]));
  const catName = (id: number) => names.get(id) ?? `Category ${id}`;
  const deposits = view.deposits.filter((d) => d.slug === s.slug);
  const untagged = s.slug === UNATTRIBUTED_SLUG;
  const anySimulated = deposits.some((d) => d.simulated) || s.claims.some((c) => view.claims[c.claimId]?.simulated);
  const explorerNote = view.club.pda ? `Club account ${view.club.pda}` : "This club has no on-chain account (simulated).";

  return (
    <article className="report mx-auto max-w-4xl space-y-6">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={`/c/${view.club.id}/proof#sponsor-${s.slug}`} className="text-sm text-muted hover:text-fg">
          &larr; Proof of spend
        </Link>
        <PrintButton />
      </div>

      <div className="space-y-1 border-b border-border pb-4">
        <p className="text-sm font-medium text-muted">Sponsor report · {view.club.name}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{untagged ? "Deposits without a sponsor tag" : s.name}</h1>
        <p className="text-sm text-muted">
          Generated {view.generatedAt.slice(0, 10)} from the club&apos;s public record. {explorerNote}
        </p>
        {anySimulated ? <p className="text-sm text-warn">Some figures are simulated (no on-chain transaction behind them); those rows are labelled.</p> : null}
      </div>

      <section className="keep grid gap-4 sm:grid-cols-3" aria-label="Totals">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Deposited</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{formatUsdc(s.depositedMinor)} USDC</div>
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Spent on their behalf</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{formatUsdc(s.attributedMinor)} USDC</div>
          <div className="text-xs text-muted">{s.claims.length} claim{s.claims.length === 1 ? "" : "s"}</div>
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Remaining</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{formatUsdc(s.remainingMinor)} USDC</div>
        </div>
      </section>

      <section className="keep rounded-xl border border-border p-4 text-sm">
        <p className="font-medium">{ACCOUNTING_NOTE}</p>
        <p className="mt-1 text-muted">Rule: {ATTRIBUTION_RULE}</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold tracking-tight">Deposits</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3 text-right">Amount (USDC)</th>
                <th className="py-2 pr-3">Earmark</th>
                <th className="py-2 pr-3">Transaction</th>
                <th className="py-2">Memo as recorded on chain</th>
              </tr>
            </thead>
            <tbody>
              {deposits.map((d) => (
                <tr key={d.id} className="border-t border-border align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{day(d.at)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatUsdc(d.amountMinor)}</td>
                  <td className="py-2 pr-3">{d.earmark.length ? d.earmark.map(catName).join(", ") : "Any category"}</td>
                  <td className="py-2 pr-3">
                    <Sig sig={d.txSig} />
                  </td>
                  <td className="py-2">
                    {d.memo ? <code className="break-all font-mono text-[11px]">{d.memo}</code> : <span className="text-muted">{d.simulated ? "simulated: no transaction" : "none"}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold tracking-tight">What this money paid for</h2>
        {s.claims.length === 0 ? (
          <p className="text-sm text-muted">Nothing has been paid out of this sponsor&apos;s money yet.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="py-2 pr-3">Paid</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Vendor</th>
                    <th className="py-2 pr-3 text-right">Attributed (USDC)</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Payout transaction</th>
                    <th className="py-2">Verdict hash</th>
                  </tr>
                </thead>
                <tbody>
                  {s.claims.map((share) => {
                    const c = view.claims[share.claimId];
                    return (
                      <tr key={share.claimId} className="border-t border-border align-top">
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {c ? day(c.paidAt) : day(new Date(share.at).toISOString())}
                          {c?.receiptDate ? <div className="text-xs text-muted">receipt {c.receiptDate}</div> : null}
                        </td>
                        <td className="py-2 pr-3">{catName(share.categoryId)}</td>
                        <td className="py-2 pr-3">{c?.vendor ?? "Unknown vendor"}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {formatUsdc(share.amountMinor)}
                          {c && c.amountMinor !== share.amountMinor ? <div className="text-xs text-muted">of {formatUsdc(c.amountMinor)} claim</div> : null}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone="ok">Paid</Badge>
                          {c?.simulated ? (
                            <Badge tone="warn" className="ml-1">
                              simulated
                            </Badge>
                          ) : null}
                        </td>
                        <td className="py-2 pr-3">{c?.txPay ? <Sig sig={c.txPay} /> : <TxLink sig={null} />}</td>
                        <td className="py-2">{c?.verdictHash ? <code className="break-all font-mono text-[10px]">{c.verdictHash}</code> : <span className="text-muted">-</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border font-semibold">
                    <td className="py-2 pr-3" colSpan={3}>
                      Total attributed
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatUsdc(s.attributedMinor)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="keep pt-2">
              <h3 className="text-sm font-semibold">By category</h3>
              <ul className="mt-1 text-sm">
                {s.spendByCategory.map((c) => (
                  <li key={c.categoryId} className="flex justify-between gap-4 border-b border-border py-1 tabular-nums">
                    <span>{catName(c.categoryId)}</span>
                    <span>{formatUsdc(c.amountMinor)} USDC</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>

      <div className="keep space-y-1 border-t border-border pt-4 text-xs text-muted">
        <p>Every payout above can be checked on the club&apos;s public proof page: the receipt and verdict hashes match what the agent attested on chain.</p>
        <p className="no-print">
          <Link href={`/c/${view.club.id}/proof`} className="underline">
            Open the proof page
          </Link>
        </p>
      </div>
    </article>
  );
}
