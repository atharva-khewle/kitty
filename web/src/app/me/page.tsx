"use client";

import { address } from "@solana/kit";
import { Banknote, Info, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AddrLink, StatusChip, TxLink } from "@/components/bits";
import { AppealForm } from "@/components/claim-card";
import { WalletMenu } from "@/components/wallet-menu";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, Notice, Select, Skeleton } from "@/components/ui";
import { useApi, useAppConfig } from "@/lib/api";
import { findAta } from "@/lib/kitty-program";
import { createRpc } from "@/lib/tx";
import type { AppConfig, MeMembership } from "@/lib/types";
import { formatUsdc, parseUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

/** USDC held by `owner` on OUR cluster (the one Kitty pays on), read from our RPC. Missing token account = 0. */
async function readBalance(cfg: AppConfig, owner: string, mint: string): Promise<number | null> {
  try {
    const ata = await findAta(address(owner), address(mint));
    const { value } = await createRpc(cfg.rpcUrl).getTokenAccountBalance(ata).send();
    return Number(value.amount);
  } catch (e) {
    const msg = e instanceof Error ? `${e.message} ${(e.cause as Error | undefined)?.message ?? ""}` : "";
    return /could not find account|invalid param/i.test(msg) ? 0 : null;
  }
}

// static, clearly fake rates for the simulated cash-out screen
const FAKE_RATES: Record<string, { rate: number; fee: number }> = { USD: { rate: 1, fee: 0.01 }, INR: { rate: 83, fee: 0.012 }, EUR: { rate: 0.92, fee: 0.01 } };

export default function MePage() {
  const wallet = useKittyWallet();
  const api = useApi();
  const cfg = useAppConfig();
  const [data, setData] = useState<MeMembership[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [balances, setBalances] = useState<Record<string, number | null>>({});

  useEffect(() => {
    if (!wallet.address) return;
    let off = false;
    api
      .get<{ memberships: MeMembership[] }>("/api/me", { auth: true })
      .then((r) => !off && (setData(r.memberships), setError(null)))
      .catch((e) => !off && setError(e instanceof Error ? e.message : "Could not load"));
    return () => {
      off = true;
    };
  }, [api, wallet.address]);

  useEffect(() => {
    if (!cfg || !data) return;
    let off = false;
    for (const m of data) {
      if (!m.club.onchainChain || !m.club.mint || !m.member.payout) continue;
      void readBalance(cfg, m.member.payout, m.club.mint).then((b) => !off && setBalances((s) => ({ ...s, [m.club.id]: b })));
    }
    return () => {
      off = true;
    };
  }, [cfg, data]);

  if (!wallet.address) {
    return (
      <div className="mx-auto max-w-lg space-y-4 text-center">
        <Wallet className="mx-auto size-8 text-muted" aria-hidden />
        <h1 className="text-2xl font-semibold tracking-tight">My payouts</h1>
        <p className="text-muted">Connect the wallet (or device key) you joined with to see your claims, payouts and balance.</p>
        <div className="flex justify-center">
          <WalletMenu />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">My payouts</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          Signed in as <AddrLink addr={wallet.address} />
          {wallet.kind === "device" ? <Badge tone="info">device key, holds no funds</Badge> : null}
          {wallet.kind === "demo" ? <Badge tone="warn">simulated identity</Badge> : null}
        </p>
      </div>

      <Notice tone="info" className="flex gap-2">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          Kitty pays on <strong>{cfg?.cluster ?? "its own cluster"}</strong> ({cfg?.rpcUrl ?? "local RPC"}). Pollar&apos;s test mode runs on Solana devnet, so Pollar&apos;s own balance and history screens cannot show these payouts.
          Payout history and balance below come from Kitty&apos;s records and our RPC, not from Pollar.
        </span>
      </Notice>

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {!data && !error ? <Skeleton className="h-48" /> : null}
      {data && data.length === 0 ? (
        <EmptyState title="You are not in any club yet">Ask a club admin for an invite link.</EmptyState>
      ) : null}

      {data?.map((m) => {
        const paid = m.claims.filter((c) => c.status === "paid");
        const balance = balances[m.club.id];
        return (
          <div key={m.club.id} className="space-y-4">
            <Card>
              <CardHeader
                title={<Link href={`/c/${m.club.id}`} className="hover:underline">{m.club.name}</Link>}
                subtitle={`Membership: ${m.member.status}`}
                action={
                  <Link href={`/c/${m.club.id}/claim`}>
                    <Button size="sm" disabled={m.member.status !== "active"}>
                      File a claim
                    </Button>
                  </Link>
                }
              />
              <CardBody className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-muted">Payout address</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {m.member.payout ? <AddrLink addr={m.member.payout} /> : <span className="text-muted">-</span>}
                      <Badge tone={m.member.payoutKind === "pollar" ? "primary" : "neutral"}>{m.member.payoutKind === "pollar" ? "Pollar wallet" : "Wallet"}</Badge>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wide text-muted">USDC balance</div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">
                      {m.club.onchainChain ? (balance === undefined ? "…" : balance === null ? "unavailable" : formatUsdc(balance)) : formatUsdc(m.simulatedReceivedMinor)}
                    </div>
                    <div className="text-xs text-muted">
                      {m.club.onchainChain ? `read from our RPC (${cfg?.cluster})` : "simulated: sum of simulated payouts, no chain is configured"}
                    </div>
                  </div>
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Payout history" subtitle={`${paid.length} paid claim${paid.length === 1 ? "" : "s"}, from Kitty's records`} />
              <CardBody className="space-y-2">
                {m.claims.length === 0 ? (
                  <p className="text-sm text-muted">No claims yet.</p>
                ) : (
                  m.claims.map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.vendor ?? "Receipt"}</p>
                        <p className="text-xs text-muted">{new Date(c.createdAt).toLocaleDateString()}</p>
                        {c.status === "failed" && c.failure?.message ? <p className="max-w-md break-words text-xs text-bad">{c.failure.message}</p> : null}
                        {c.appeal ? <p className="max-w-md break-words text-xs text-muted">Your appeal: {c.appeal.note}</p> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <StatusChip claim={{ status: c.status, approved_by: [], simulated: c.simulated, failure: c.failure }} />
                        <span className="tabular-nums">{formatUsdc(c.amountMinor)} USDC</span>
                        {c.status === "paid" ? <TxLink sig={c.txPay} /> : null}
                      </div>
                      {c.status === "agent_flagged" && !c.appeal ? (
                        <div className="w-full">
                          <AppealForm
                            claimId={c.id}
                            onDone={(appeal) =>
                              setData((d) => d && d.map((x) => ({ ...x, claims: x.claims.map((y) => (y.id === c.id ? { ...y, appeal } : y)) })))
                            }
                          />
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </CardBody>
            </Card>

            <CashOut maxMinor={m.club.onchainChain ? (balance ?? 0) : m.simulatedReceivedMinor} payoutKind={m.member.payoutKind} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Cash-out screen. SIMULATED: Pollar's ramps reach Solana only through a Circle CCTP bridge leg that is not
 * available in test mode, so no real off-ramp exists in this build. This screen moves nothing and says so.
 */
function CashOut({ maxMinor, payoutKind }: { maxMinor: number; payoutKind: "pollar" | "wallet" }) {
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [done, setDone] = useState<null | { usd: number; out: number; currency: string }>(null);
  const minor = parseUsdc(amount);
  const q = FAKE_RATES[currency];
  const quote = minor ? { gross: (minor / 1e6) * q.rate, fee: (minor / 1e6) * q.rate * q.fee } : null;
  return (
    <Card className="border-dashed">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Banknote className="size-4 text-muted" aria-hidden /> Cash-out
          </span>
        }
        subtitle="Cash-out (simulated: Pollar off-ramps to Solana are not available in test mode)"
        action={<Badge tone="warn">simulated</Badge>}
      />
      <CardBody className="space-y-3">
        <p className="text-sm text-muted">
          In production a member could turn USDC into local currency. Pollar&apos;s ramps settle on Stellar and bridge to Solana through Circle CCTP, and that leg is not available in test mode, so this screen only previews the
          flow with made-up rates. {payoutKind === "pollar" ? "Your Pollar wallet is the payout address." : ""} Nothing is sent anywhere.
        </p>
        {done ? (
          <Notice tone="warn">
            <strong>SIMULATED.</strong> Pretended to cash out {formatUsdc(done.usd)} USDC to about {done.out.toFixed(2)} {done.currency}. No funds moved and nothing was submitted to any provider.
            <button className="ml-2 underline" onClick={() => setDone(null)}>
              Reset
            </button>
          </Notice>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <Field label="Amount (USDC)" hint={`Available: ${formatUsdc(maxMinor)}`}>
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="10" />
              </Field>
              <Field label="Receive in">
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {Object.keys(FAKE_RATES).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
            </div>
            {quote ? (
              <p className="text-xs text-muted">
                Made-up quote: {quote.gross.toFixed(2)} {currency} minus {quote.fee.toFixed(2)} fee = {(quote.gross - quote.fee).toFixed(2)} {currency}
              </p>
            ) : null}
            <Button
              variant="secondary"
              disabled={!minor || !quote || minor > maxMinor}
              onClick={() => minor && quote && setDone({ usd: minor, out: quote.gross - quote.fee, currency })}
            >
              Simulate cash-out
            </Button>
          </>
        )}
      </CardBody>
    </Card>
  );
}
