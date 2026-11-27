"use client";

import { isAddress } from "@solana/kit";
import { CheckCircle2, KeyRound, Wallet } from "lucide-react";
import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { PollarGate, type PollarIdentity } from "@/components/pollar-gate";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Skeleton } from "@/components/ui";
import { WalletMenu } from "@/components/wallet-menu";
import { useApi } from "@/lib/api";
import { formatUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

interface ClubInfo {
  id: string;
  name: string;
  autoPayLimitMinor: number;
  categories: string[];
  approvers: number;
  threshold: number;
}

export default function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const wallet = useKittyWallet();
  const api = useApi();

  const [club, setClub] = useState<ClubInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [payout, setPayout] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<null | { status: string; clubId: string }>(null);
  const [pollar, setPollar] = useState<PollarIdentity | null>(null);
  const onPollar = useCallback((v: PollarIdentity | null) => setPollar(v), []);
  const pendingPollarJoin = useRef(false);

  useEffect(() => {
    api
      .get<{ club: ClubInfo }>(`/api/join?code=${encodeURIComponent(code)}`)
      .then((r) => setClub(r.club))
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Invalid invite"));
  }, [api, code]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.post<{ status: string; clubId: string }>("/api/join", { code, ...body }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send your request");
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (!wallet.address) return setError("Connect a wallet first.");
    const p = payout.trim() || wallet.address;
    if (!isAddress(p)) return setError("Payout address must be a valid Solana address.");
    await send({ wallet: wallet.address, payout: p, displayName: name.trim() || undefined, email: email.trim() || undefined });
  }

  // Pollar members: identity = a browser device key (signs in to Kitty, holds nothing), payout = their Pollar wallet.
  const joinWithPollar = useCallback(() => {
    if (!pollar) return;
    void send({
      wallet: wallet.address,
      payout: pollar.address,
      payoutKind: "pollar",
      displayName: name.trim() || undefined,
      email: pollar.email ?? undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollar, wallet.address, name, api]);

  async function startPollarJoin() {
    setError(null);
    if (wallet.address) return joinWithPollar();
    pendingPollarJoin.current = true;
    try {
      await wallet.connectDevice();
    } catch (e) {
      pendingPollarJoin.current = false;
      setError(e instanceof Error ? e.message : "Could not create the device key");
    }
  }

  // runs once the device identity is connected (state has updated, so `api` carries the new identity)
  useEffect(() => {
    if (pendingPollarJoin.current && wallet.address && wallet.kind === "device") {
      pendingPollarJoin.current = false;
      joinWithPollar();
    }
  }, [wallet.address, wallet.kind, joinWithPollar]);

  if (loadError) return <Notice tone="bad">{loadError}</Notice>;
  if (!club) return <Skeleton className="mx-auto h-80 max-w-lg" />;

  const showPollar = !wallet.address || wallet.kind === "device";

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <div>
        <p className="text-sm text-muted">You&apos;re invited to join</p>
        <h1 className="text-3xl font-semibold tracking-tight">{club.name}</h1>
        <p className="mt-2 text-muted">
          Members file receipts for club expenses and get reimbursed in USDC. Claims up to {formatUsdc(club.autoPayLimitMinor)} USDC that pass every check are paid instantly;
          bigger ones need {club.threshold} of {club.approvers} approvers.
        </p>
        {club.categories.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {club.categories.map((c) => (
              <Badge key={c}>{c}</Badge>
            ))}
          </div>
        ) : null}
      </div>

      {status ? (
        <Card>
          <CardBody className="space-y-3 pt-6 text-center">
            <CheckCircle2 className="mx-auto size-10 text-ok" aria-hidden />
            {status.status === "active" ? (
              <>
                <h2 className="text-xl font-semibold">You&apos;re already a member</h2>
                <Link href={`/c/${status.clubId}/claim`}>
                  <Button>File a claim</Button>
                </Link>
              </>
            ) : (
              <>
                <h2 className="text-xl font-semibold">Request sent</h2>
                <p className="text-sm text-muted">The club admin needs to approve you (one on-chain step). Once they do, you can file claims. No SOL needed on your side.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Link href={`/c/${status.clubId}`}>
                    <Button variant="secondary">View the club</Button>
                  </Link>
                  <Link href="/me">
                    <Button variant="ghost">My payouts</Button>
                  </Link>
                </div>
              </>
            )}
          </CardBody>
        </Card>
      ) : (
        <>
          {wallet.address && wallet.kind !== "device" ? (
            <Card>
              <CardHeader title="Join this club" subtitle="Your wallet is how the club pays you." />
              <CardBody className="space-y-4">
                <div className="rounded-lg bg-card2 px-3 py-2 text-sm">
                  <span className="text-muted">Connected: </span>
                  <span className="break-all font-mono text-xs">{wallet.address}</span>
                </div>
                <Field label="Your name" hint="Shown to the admin and approvers.">
                  <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Asha Rao" />
                </Field>
                <Field label="Email (optional)" hint="Private. Only the admin can see it.">
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} placeholder="asha@example.com" />
                </Field>
                <Field label="Payout address" hint="Where reimbursements are sent. Defaults to your wallet. Once the admin approves you, this is fixed on-chain.">
                  <Input className="font-mono text-xs" value={payout} onChange={(e) => setPayout(e.target.value)} placeholder={wallet.address} />
                </Field>
                {!wallet.signedIn && wallet.kind !== "demo" ? <Notice tone="warn">You&apos;ll be asked to sign a free message to prove this wallet is yours (no transaction, no fee).</Notice> : null}
                {error ? <Notice tone="bad">{error}</Notice> : null}
                <Button className="w-full" size="lg" onClick={join} loading={busy}>
                  Request to join
                </Button>
              </CardBody>
            </Card>
          ) : (
            <Card>
              <CardHeader title="Join this club" subtitle="Connect a Solana wallet, or sign in with email." />
              <CardBody className="space-y-5">
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-5 text-center">
                  <Wallet className="size-7 text-muted" aria-hidden />
                  <p className="text-sm text-muted">I have a Solana wallet</p>
                  <WalletMenu />
                </div>

                {showPollar ? (
                  <div className="space-y-3 rounded-xl border border-border p-4">
                    <p className="text-sm font-medium">I don&apos;t have a wallet</p>
                    <p className="text-sm text-muted">
                      Sign in with email and Pollar creates a wallet to <strong className="text-fg">receive</strong> your reimbursements. Kitty also makes a key on this device to sign you in to Kitty. It never
                      holds money.
                    </p>
                    <PollarGate onChange={onPollar} />
                    {pollar ? (
                      <div className="space-y-3 border-t border-border pt-3">
                        <Field label="Your name" hint="Shown to the admin and approvers.">
                          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Asha Rao" />
                        </Field>
                        <p className="flex items-start gap-2 text-xs text-muted">
                          <KeyRound className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                          Payouts go to your Pollar wallet above. Once the admin approves you, that address is fixed on-chain.
                        </p>
                        {error ? <Notice tone="bad">{error}</Notice> : null}
                        <Button className="w-full" size="lg" onClick={startPollarJoin} loading={busy}>
                          Request to join with my Pollar wallet
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </CardBody>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
