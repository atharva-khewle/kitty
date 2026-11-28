"use client";

import { Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice } from "@/components/ui";
import { useApi, useAppConfig } from "@/lib/api";
import { describeTxError } from "@/lib/kitty-errors";
import { checkPeriod, encodeCloseMemo, monthRange } from "@/lib/ledger-close";
import { memoInstruction } from "@/lib/sponsor-memo";
import { createRpc, sendInstructions } from "@/lib/tx";
import { formatUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

interface Preview {
  from: string;
  to: string;
  root: string;
  claims: number;
  deposits: number;
  paid: string;
  deposited: string;
  openAtClose: { id: string; status: string; amount_minor: number }[];
  overlapping: { id: number; from: string; to: string; root: string; identical: boolean }[];
}

const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);

/**
 * Admin card: close a period. The preview shows what would be anchored; the admin's wallet then signs ONE transaction
 * holding just an SPL Memo `kitty:close:v1:{...root...}`; the server re-reads it from the chain and recomputes the root.
 */
export function ClosePeriodCard({ clubId, clubPda, chainLive, onClosed }: { clubId: string; clubPda: string | null; chainLive: boolean; onClosed?: () => void }) {
  const wallet = useKittyWallet();
  const api = useApi();
  const cfg = useAppConfig();
  const [mode, setMode] = useState<"month" | "range">("month");
  const [month, setMonth] = useState(thisMonth());
  const [custom, setCustom] = useState({ from: `${thisMonth()}-01`, to: today() });
  const [loaded, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"preview" | "close" | null>(null);

  const range = mode === "month" ? monthRange(month) : custom;
  // a month that is not over yet is closed up to today
  const effective = range && mode === "month" && range.to > today() ? { from: range.from, to: today() } : range;
  const rangeError = effective ? checkPeriod(effective.from, effective.to) : "Pick a month.";

  // a preview only counts while the picked dates are still the ones it was made for
  const preview = loaded && effective && loaded.from === effective.from && loaded.to === effective.to ? loaded : null;

  async function loadPreview() {
    if (!effective || rangeError) return;
    setBusy("preview");
    setError(null);
    try {
      const r = await fetch(`/api/clubs/${clubId}/close?from=${effective.from}&to=${effective.to}`, { cache: "no-store" });
      const j = (await r.json()) as Preview & { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
      setPreview(j);
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function close() {
    if (!preview || !clubPda) return;
    setBusy("close");
    setError(null);
    try {
      if (!wallet.address || !wallet.signer) throw new Error("Connect the admin wallet first. It signs the close.");
      const memo = encodeCloseMemo({ club: clubPda, from: preview.from, to: preview.to, root: preview.root, claims: preview.claims, deposits: preview.deposits, paid: preview.paid, deposited: preview.deposited });
      const { signature } = await sendInstructions({ rpc: createRpc(cfg?.rpcUrl), payer: wallet.signer, instructions: [memoInstruction(memo, wallet.signer)] });
      await api.post(`/api/clubs/${clubId}/close`, { txSig: signature, from: preview.from, to: preview.to });
      toast.success(`Closed ${preview.from} to ${preview.to}: the root is anchored on chain`);
      setPreview(null);
      onClosed?.();
    } catch (e) {
      const msg = describeTxError(e);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  const already = preview?.overlapping.find((o) => o.identical);
  const conflict = preview?.overlapping.find((o) => !o.identical);

  return (
    <Card>
      <CardHeader title="Close a period" subtitle="Anchor a fingerprint of the books on Solana. Anyone can later check that nothing in the period changed." />
      <CardBody className="space-y-3">
        {!chainLive ? (
          <Notice tone="warn">Closing a period writes to the chain, so it needs a live on-chain club.</Notice>
        ) : (
          <>
            <div className="flex gap-2">
              <Button size="sm" variant={mode === "month" ? "primary" : "secondary"} onClick={() => setMode("month")}>
                A month
              </Button>
              <Button size="sm" variant={mode === "range" ? "primary" : "secondary"} onClick={() => setMode("range")}>
                Custom dates
              </Button>
            </div>
            {mode === "month" ? (
              <Field label="Month" hint="UTC days. A month that has not ended is closed up to today.">
                <Input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} />
              </Field>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Field label="From">
                  <Input type="date" value={custom.from} max={today()} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
                </Field>
                <Field label="To (inclusive)">
                  <Input type="date" value={custom.to} max={today()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
                </Field>
              </div>
            )}
            {rangeError ? <p className="text-xs text-bad">{rangeError}</p> : null}
            <Button variant="secondary" className="w-full" onClick={loadPreview} loading={busy === "preview"} disabled={Boolean(rangeError)}>
              Preview
            </Button>

            {preview ? (
              <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
                <p className="font-medium">
                  {preview.from} to {preview.to}
                </p>
                <p className="text-muted">
                  {preview.claims} claim{preview.claims === 1 ? "" : "s"} decided, paid {formatUsdc(Number(preview.paid))} USDC · {preview.deposits} deposit{preview.deposits === 1 ? "" : "s"}, {formatUsdc(Number(preview.deposited))} USDC
                </p>
                <p className="break-all font-mono text-[11px] text-muted">root {preview.root}</p>
                {preview.openAtClose.length ? (
                  <p className="text-xs text-muted">
                    <Badge tone="warn">open at close</Badge> {preview.openAtClose.length} claim{preview.openAtClose.length === 1 ? " is" : "s are"} still pending and not part of this ledger.
                  </p>
                ) : null}
                {already ? <Notice tone="ok">This exact period is already closed with this root.</Notice> : null}
                {conflict ? (
                  <Notice tone="warn">
                    This overlaps the closed period {conflict.from} to {conflict.to}. Closed periods cannot overlap.
                  </Notice>
                ) : null}
                <Button className="w-full" onClick={close} loading={busy === "close"} disabled={!wallet.address || Boolean(already) || Boolean(conflict) || !clubPda}>
                  <Lock className="size-4" aria-hidden /> Close and sign
                </Button>
                <p className="text-xs text-muted">Your wallet signs one transaction containing only the memo. If a claim is decided before you finish, the server refuses the stale root and you preview again.</p>
              </div>
            ) : null}
            {error ? <Notice tone="bad">{error}</Notice> : null}
          </>
        )}
      </CardBody>
    </Card>
  );
}
