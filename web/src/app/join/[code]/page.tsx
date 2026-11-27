"use client";

import { isAddress } from "@solana/kit";
import { CheckCircle2, Mail, Wallet } from "lucide-react";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Skeleton } from "@/components/ui";
import { WalletMenu } from "@/components/wallet-menu";
import { useApi } from "@/lib/api";
import { POLLAR_AVAILABLE, usePollarAddress } from "@/lib/pollar";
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
  const pollar = usePollarAddress();

  const [club, setClub] = useState<ClubInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [payout, setPayout] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<null | { status: string; clubId: string }>(null);

  useEffect(() => {
    api
      .get<{ club: ClubInfo }>(`/api/join?code=${encodeURIComponent(code)}`)
      .then((r) => setClub(r.club))
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Invalid invite"));
  }, [api, code]);

  const address = wallet.address ?? pollar.address;

  async function join() {
    setError(null);
    if (!address) return setError("Connect a wallet first.");
    const p = payout.trim() || address;
    if (!isAddress(p)) return setError("Payout address must be a valid Solana address.");
    setBusy(true);
    try {
      const r = await api.post<{ status: string; clubId: string }>("/api/join", {
        code,
        wallet: address,
        payout: p,
        displayName: name.trim() || undefined,
        email: email.trim() || undefined,
      });
      setStatus(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send your request");
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <Notice tone="bad">{loadError}</Notice>;
  if (!club) return <Skeleton className="mx-auto h-80 max-w-lg" />;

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
                <Link href={`/c/${status.clubId}`}>
                  <Button variant="secondary">View the club</Button>
                </Link>
              </>
            )}
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader title="Join this club" subtitle="Your wallet is how the club pays you." />
          <CardBody className="space-y-4">
            {address ? (
              <>
                <div className="rounded-lg bg-card2 px-3 py-2 text-sm">
                  <span className="text-muted">Connected: </span>
                  <span className="break-all font-mono text-xs">{address}</span>
                </div>
                <Field label="Your name" hint="Shown to the admin and approvers.">
                  <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Asha Rao" />
                </Field>
                <Field label="Email (optional)" hint="Private. Only the admin can see it.">
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} placeholder="asha@example.com" />
                </Field>
                <Field label="Payout address" hint="Where reimbursements are sent. Defaults to your wallet. Once the admin approves you, this is fixed on-chain.">
                  <Input className="font-mono text-xs" value={payout} onChange={(e) => setPayout(e.target.value)} placeholder={address} />
                </Field>
                {wallet.address && !wallet.signedIn && wallet.kind !== "demo" ? (
                  <Notice tone="warn">
                    You&apos;ll be asked to sign a free message to prove this wallet is yours (no transaction, no fee).
                  </Notice>
                ) : null}
                {error ? <Notice tone="bad">{error}</Notice> : null}
                <Button className="w-full" size="lg" onClick={join} loading={busy}>
                  Request to join
                </Button>
              </>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-6 text-center">
                  <Wallet className="size-8 text-muted" aria-hidden />
                  <p className="text-sm text-muted">Connect a Solana wallet to continue.</p>
                  <WalletMenu />
                </div>
                <div className="rounded-xl border border-border p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <Mail className="size-4" aria-hidden /> I don&apos;t have a wallet
                    </p>
                    {POLLAR_AVAILABLE ? null : <Badge tone="warn">coming in this build</Badge>}
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    Sign in with email or Google and get a managed Solana wallet, powered by Pollar, so you can be reimbursed without knowing anything about crypto.
                  </p>
                  <Button className="mt-3" variant="secondary" size="sm" disabled={!POLLAR_AVAILABLE} onClick={() => pollar.login?.()}>
                    Continue with email or Google
                  </Button>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
