"use client";

import { BadgeCheck, Download, Loader2, Lock, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { HashChip, TxLink } from "@/components/bits";
import { Badge, Button, Card, Notice } from "@/components/ui";
import { checkLeaves, diffLeaves, isDiffEmpty, parseCloseMemo, readCloseTx, type Leaf, type LeafDiff, type LooseTx } from "@/lib/ledger-close";
import { createRpc } from "@/lib/tx";
import { formatUsdc } from "@/lib/usdc";

interface CloseSummary {
  id: number;
  from: string;
  to: string;
  root: string;
  claims: number;
  deposits: number;
  paid: string;
  deposited: string;
  txSig: string;
  closedAt: string;
  admin: string;
  clubPda: string;
  openAtClose: { id: string; status: string; amount_minor: number }[];
  leafCount: number;
}

interface CloseDetail {
  club: { admin: string; pda: string | null };
  close: CloseSummary & { leaves: Leaf[] };
  current: { leaves: Leaf[] };
}

type Outcome =
  | { state: "ok"; lines: string[] }
  | { state: "changed"; lines: string[]; diff: LeafDiff }
  | { state: "bad"; lines: string[] };

/**
 * Everything is re-derived in the browser: (1) the stored leaves hash to the stored root, (2) the memo transaction on
 * chain (read from the RPC, not from our server) carries that root, was signed by the club admin and names this club
 * and period, (3) the ledger of the period as it is now has the same root; if not, which records differ.
 */
async function verifyClose(clubId: string, closeId: number, rpcUrl: string): Promise<Outcome> {
  const r = await fetch(`/api/clubs/${clubId}/closes/${closeId}`, { cache: "no-store" });
  const d = (await r.json()) as CloseDetail & { error?: string };
  if (!r.ok) throw new Error(d.error ?? `Request failed (${r.status})`);
  const { close, current } = d;
  const lines: string[] = [];

  const stored = await checkLeaves(close.leaves);
  if (!stored.ok || stored.root !== close.root) {
    return { state: "bad", lines: [`The leaves stored at close time do not hash to the stored root (${stored.bad.length ? `${stored.bad.length} altered record(s)` : "root mismatch"}).`] };
  }
  lines.push(`Recomputed the root of the ${close.leaves.length} records stored at close time: it equals the recorded root.`);

  const rpc = createRpc(rpcUrl);
  const tx = (await rpc.getTransaction(close.txSig as never, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send()) as unknown as LooseTx | null;
  if (!tx) return { state: "bad", lines: [...lines, "The memo transaction was not found on chain."] };
  const info = readCloseTx(tx);
  if (info.failed) return { state: "bad", lines: [...lines, "The memo transaction failed on chain."] };
  if (!info.signers.includes(d.club.admin)) return { state: "bad", lines: [...lines, "The memo transaction was not signed by the club admin."] };
  if (info.closeMemos.length !== 1) return { state: "bad", lines: [...lines, "The transaction does not carry exactly one close memo."] };
  const memo = parseCloseMemo(info.closeMemos[0]);
  if (memo.kind !== "ok") return { state: "bad", lines: [...lines, "The on-chain memo is not a valid close memo."] };
  if (memo.memo.club !== d.club.pda || memo.memo.from !== close.from || memo.memo.to !== close.to) {
    return { state: "bad", lines: [...lines, "The on-chain memo is for a different club or period."] };
  }
  if (memo.memo.root !== close.root) return { state: "bad", lines: [...lines, `The on-chain memo carries a different root (${memo.memo.root.slice(0, 12)}...).`] };
  lines.push("Read the memo transaction from the chain: signed by the club admin, same club and period, same root.");

  const now = await checkLeaves(current.leaves);
  if (now.ok && now.root === memo.memo.root) {
    lines.push(`Recomputed the root of the period as it stands today (${current.leaves.length} records): it equals the root anchored on chain.`);
    return { state: "ok", lines };
  }
  return { state: "changed", lines, diff: diffLeaves(close.leaves, current.leaves) };
}

const name = (key: string) => {
  const [type, ...rest] = key.split(":");
  const id = rest.join(":");
  return `${type} ${id.length > 14 ? `${id.slice(0, 8)}...${id.slice(-4)}` : id}`;
};

export function ClosedPeriods({ clubId, rpcUrl, refreshKey }: { clubId: string; rpcUrl: string; refreshKey?: string | number }) {
  const [closes, setCloses] = useState<CloseSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Record<number, Outcome | "running" | { state: "error"; message: string }>>({});

  useEffect(() => {
    let off = false;
    fetch(`/api/clubs/${clubId}/closes`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as { closes?: CloseSummary[]; error?: string };
        if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
        return j.closes ?? [];
      })
      .then((c) => !off && (setCloses(c), setError(null)))
      .catch((e) => !off && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      off = true;
    };
  }, [clubId, refreshKey]);

  const verify = useCallback(
    async (id: number) => {
      setResults((r) => ({ ...r, [id]: "running" }));
      try {
        const res = await verifyClose(clubId, id, rpcUrl);
        setResults((r) => ({ ...r, [id]: res }));
      } catch (e) {
        setResults((r) => ({ ...r, [id]: { state: "error", message: e instanceof Error ? e.message : String(e) } }));
      }
    },
    [clubId, rpcUrl],
  );

  if (error) return <Notice tone="bad">Could not load the closed periods: {error}</Notice>;
  if (!closes || closes.length === 0) return null;

  return (
    <section className="space-y-3" aria-labelledby="closed-periods">
      <div>
        <h2 id="closed-periods" className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Lock className="size-4" aria-hidden /> Closed periods
        </h2>
        <p className="text-sm text-muted">
          When a period is closed, a fingerprint (Merkle root) of every claim decided and every deposit in it is written to Solana. Verify recomputes it in your browser and compares it with the chain.
        </p>
      </div>
      {closes.map((c) => {
        const v = results[c.id];
        return (
          <Card key={c.id} id={`close-${c.id}`} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">
                  {c.from} to {c.to}
                </h3>
                <p className="text-sm text-muted">
                  {c.claims} claim{c.claims === 1 ? "" : "s"} decided (paid {formatUsdc(Number(c.paid))} USDC) · {c.deposits} deposit{c.deposits === 1 ? "" : "s"} ({formatUsdc(Number(c.deposited))} USDC) · closed {c.closedAt.slice(0, 10)}
                </p>
              </div>
              <a href={`/api/clubs/${clubId}/closes/${c.id}/bundle`} download>
                <Button size="sm" variant="secondary">
                  <Download className="size-3.5" aria-hidden /> Download audit bundle
                </Button>
              </a>
            </div>
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <span className="text-muted">Root</span> <HashChip hash={c.root} />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-muted">Memo transaction</span> <TxLink sig={c.txSig} />
              </div>
              {c.openAtClose.length ? (
                <div className="sm:col-span-2">
                  <Badge tone="warn">open at close</Badge>{" "}
                  <span className="text-muted">
                    {c.openAtClose.length} claim{c.openAtClose.length === 1 ? "" : "s"} still pending then, not part of this ledger.
                  </span>
                </div>
              ) : null}
            </div>
            <div className="mt-3 space-y-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" onClick={() => verify(c.id)} disabled={v === "running"}>
                  {v === "running" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BadgeCheck className="size-3.5" aria-hidden />}
                  Verify
                </Button>
                {v && v !== "running" && v.state === "ok" ? <Badge tone="ok">Matches the root anchored on chain</Badge> : null}
                {v && v !== "running" && v.state === "changed" ? (
                  <Badge tone="bad">
                    <ShieldAlert className="size-3" aria-hidden /> Changed since close
                  </Badge>
                ) : null}
                {v && v !== "running" && v.state === "bad" ? (
                  <Badge tone="bad">
                    <ShieldAlert className="size-3" aria-hidden /> Does not verify
                  </Badge>
                ) : null}
                {!v ? <span className="text-xs text-muted">Re-derives the root in your browser and reads the memo from the chain.</span> : null}
              </div>
              {v && v !== "running" && v.state === "error" ? <p className="text-sm text-bad">Could not verify: {v.message}</p> : null}
              {v && v !== "running" && v.state !== "error" ? (
                <div className="space-y-1 text-xs text-muted">
                  {v.lines.map((l) => (
                    <p key={l}>{l}</p>
                  ))}
                  {v.state === "changed" ? (
                    <div className="space-y-1 text-fg">
                      <p className="text-sm font-medium text-bad">The records in this period no longer produce the anchored root{isDiffEmpty(v.diff) ? "." : ". Records that differ from the closed ledger:"}</p>
                      <ul className="list-disc pl-5 text-sm">
                        {v.diff.changed.map((x) => (
                          <li key={x.key}>
                            <code>{name(x.key)}</code> changed ({x.fields.join(", ")})
                          </li>
                        ))}
                        {v.diff.added.map((k) => (
                          <li key={k}>
                            <code>{name(k)}</code> was added after the close
                          </li>
                        ))}
                        {v.diff.removed.map((k) => (
                          <li key={k}>
                            <code>{name(k)}</code> was removed after the close
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>
        );
      })}
    </section>
  );
}

