"use client";

import { isAddress } from "@solana/kit";
import { Download, PauseCircle, PlayCircle, Radio, ScanLine, UserPlus } from "lucide-react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { use, useMemo, useState } from "react";
import { toast } from "sonner";
import { AskTreasury } from "@/components/ask-treasury";
import { AddrLink, CopyButton, Section } from "@/components/bits";
import { ChainSync } from "@/components/chain-sync";
import { ClaimCard } from "@/components/claim-card";
import { BurnDown, CostPerAttendee, EventLinkForm, TrustCard } from "@/components/extras";
import { ClosePeriodCard } from "@/components/close-period";
import { PolicyWhatIf } from "@/components/policy-whatif";
import { SponsorTotalsCard, useSponsorView } from "@/components/sponsors";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, Notice, Progress, Skeleton, Stat } from "@/components/ui";
import { useApi, useAppConfig, useClubLive } from "@/lib/api";
import { addMemberOnchain, approveClaimOnchain, depositOnchain, rejectClaimOnchain, setDailyAutoCapOnchain, setPausedOnchain } from "@/lib/club-actions";
import { describeTxError } from "@/lib/kitty-errors";
import { checkSponsorName, SPONSOR_NAME_MAX } from "@/lib/sponsors";
import type { EventRow, PublicClaim } from "@/lib/types";
import { formatUsdc, parseUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

const EVENT_LABEL: Record<string, string> = {
  club_created: "Club created",
  budget_set: "Budget set",
  deposit: "Deposit",
  member_added: "Member added",
  member_requested: "Join request",
  claim_created: "Claim filed",
  verdict: "Agent verdict",
  claim_submitted: "Submitted on-chain",
  attested: "Agent attested",
  approved: "Approval",
  paid: "Paid",
  rejected: "Rejected",
  appealed: "Member appealed the flag",
  policy_updated: "Approvers changed",
  paused: "Club paused",
  unpaused: "Club resumed",
  daily_cap_set: "Daily auto-pay cap changed",
  error: "Error",
};

function eventLine(e: EventRow): string {
  const d = e.data as Record<string, unknown>;
  switch (e.kind) {
    case "deposit":
      return `${formatUsdc(Number(d.amount_minor ?? 0))} USDC deposited${typeof d.sponsor === "string" ? ` by ${d.sponsor}` : ""}`;
    case "paid":
      return `${formatUsdc(Number(d.amount_minor ?? 0))} USDC paid${d.via === "auto" ? " automatically" : " after approvals"}`;
    case "attested":
      return `${String(d.decision)} · risk ${String(d.risk_score ?? "?")}`;
    case "approved":
      return `${String(d.approvals ?? "?")} of ${String(d.threshold ?? "?")} approvals`;
    case "step":
      return `${String(d.key)} ${String(d.status)}`;
    case "daily_cap_set":
      return Number(d.cap_minor ?? 0) > 0 ? `Agent can auto-pay at most ${formatUsdc(Number(d.cap_minor))} USDC per day` : "Daily auto-pay cap turned off";
    case "budget_set":
      return `${String(d.name)}: cap ${formatUsdc(Number(d.cap_minor ?? 0))} USDC`;
    default:
      return EVENT_LABEL[e.kind] ?? e.kind;
  }
}

export default function DashboardPage({ params }: { params: Promise<{ clubId: string }> }) {
  const { clubId } = use(params);
  const wallet = useKittyWallet();
  const api = useApi();
  const cfg = useAppConfig();
  const live = useClubLive(clubId, { auth: true });
  const { data, error, loading, refresh } = live;
  const sponsors = useSponsorView(clubId, { refreshKey: `${data?.totals.depositedMinor}:${data?.totals.paidMinor}:${data?.claims.length}` });

  const [busyClaim, setBusyClaim] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [deposit, setDeposit] = useState("");
  const [capInput, setCapInput] = useState("");
  const [sponsorName, setSponsorName] = useState("");
  const [earmark, setEarmark] = useState<number[]>([]);
  const [newMember, setNewMember] = useState({ wallet: "", payout: "", name: "" });

  const club = data?.club;
  const me = wallet.address;
  const isAdmin = Boolean(club && me && club.admin_wallet === me);
  const isApprover = Boolean(club && me && club.policy.approvers.includes(me));
  const chainLive = cfg?.chain === "live" && club?.onchain_id !== null && Boolean(club?.pda);
  const cats = useMemo(() => new Map((club?.policy.categories ?? []).map((c) => [c.id, c.name])), [club]);
  const inviteUrl = club?.invite_code && typeof window !== "undefined" ? `${window.location.origin}/join/${club.invite_code}` : null;

  async function requireSigner() {
    if (!wallet.address) throw new Error("Connect a wallet first.");
    if (chainLive && !wallet.signer) throw new Error("This wallet cannot sign transactions. Use a real wallet or a local dev wallet.");
    return wallet.signer;
  }

  async function decide(claim: PublicClaim, action: "approve" | "reject") {
    setBusyClaim(claim.id);
    try {
      let txSig: string | undefined;
      if (chainLive && claim.claim_pda) {
        const signer = await requireSigner();
        const args = { signer: signer!, club: club!.pda!, claimPda: claim.claim_pda };
        txSig = action === "approve" ? await approveClaimOnchain(args) : await rejectClaimOnchain(args);
      }
      const r = await api.post<{ claim: PublicClaim }>(`/api/claims/${claim.id}/decision`, { action, txSig });
      await refresh();
      toast.success(
        action === "reject" ? "Claim rejected" : r.claim.status === "paid" ? "Approved: threshold reached, claim paid" : `Approved (${r.claim.approved_by.length}/${club!.policy.threshold})`,
      );
    } catch (e) {
      toast.error(describeTxError(e));
    } finally {
      setBusyClaim(null);
    }
  }

  async function togglePause() {
    if (!club) return;
    const pausing = !club.paused;
    setBusyAction("pause");
    try {
      let txSig: string | undefined;
      if (chainLive) {
        const signer = await requireSigner();
        txSig = await setPausedOnchain({ signer: signer!, club: club.pda!, paused: pausing });
      }
      await api.post(`/api/clubs/${club.id}/action`, { action: pausing ? "pause" : "unpause", txSig });
      await refresh();
      toast.success(pausing ? "Club paused: no payouts until resumed" : "Club resumed");
    } catch (e) {
      toast.error(describeTxError(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function saveDailyCap() {
    if (!club) return;
    const raw = capInput.trim();
    const capMinor = raw === "0" ? 0 : parseUsdc(raw);
    if (capMinor === null) return toast.error("Enter a USDC amount like 100, or 0 to turn the cap off");
    setBusyAction("cap");
    try {
      let txSig: string | undefined;
      if (chainLive) {
        const signer = await requireSigner();
        txSig = await setDailyAutoCapOnchain({ signer: signer!, club: club.pda!, capMinor });
      }
      await api.post(`/api/clubs/${club.id}/action`, { action: "set_daily_cap", capMinor, txSig });
      await refresh();
      setCapInput("");
      toast.success(capMinor > 0 ? `Daily auto-pay cap set to ${formatUsdc(capMinor)} USDC` : "Daily auto-pay cap turned off");
    } catch (e) {
      toast.error(describeTxError(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function doDeposit() {
    if (!club) return;
    const amount = parseUsdc(deposit);
    if (amount === null) return toast.error("Enter a USDC amount like 25 or 12.5");
    const name = checkSponsorName(sponsorName);
    if (!name.ok) return toast.error(name.error);
    // the tag the sponsor commits to: it goes into the deposit transaction as a memo, and the server re-reads it from the chain
    const sponsor = { name: name.value, earmark: [...earmark].sort((a, b) => a - b) };
    setBusyAction("deposit");
    try {
      let txSig: string | undefined;
      if (chainLive) {
        const signer = await requireSigner();
        if (!cfg?.usdcMint) throw new Error("USDC mint is not configured");
        txSig = await depositOnchain({ signer: signer!, club: club.pda!, mint: cfg.usdcMint, amountMinor: amount, sponsor });
      } else if (!wallet.address) {
        throw new Error("Connect a wallet first.");
      }
      await api.post(`/api/clubs/${club.id}/action`, { action: "deposit", amountMinor: amount, txSig, sponsor });
      setDeposit("");
      setSponsorName("");
      setEarmark([]);
      await refresh();
      toast.success(chainLive ? `Deposit confirmed for ${name.value}` : "Simulated deposit recorded");
    } catch (e) {
      toast.error(describeTxError(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function activateMember(walletAddr: string, payout: string, name?: string) {
    if (!club) return;
    if (!isAddress(walletAddr) || !isAddress(payout)) return toast.error("Wallet and payout must be valid Solana addresses");
    setBusyAction(`member:${walletAddr}`);
    try {
      let txSig: string | undefined;
      if (chainLive) {
        const signer = await requireSigner();
        txSig = await addMemberOnchain({ signer: signer!, club: club.pda!, wallet: walletAddr, payout });
      }
      await api.post("/api/members", { clubId: club.id, wallet: walletAddr, payout, displayName: name || undefined, txSig });
      setNewMember({ wallet: "", payout: "", name: "" });
      await refresh();
      toast.success("Member activated");
    } catch (e) {
      toast.error(describeTxError(e));
    } finally {
      setBusyAction(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-32" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (error && !data) return <Notice tone="bad">Could not load this club: {error}</Notice>;
  if (!data || !club) return null;

  const { totals, budgets, claims, events, members } = data;
  const pending = claims.filter((c) => c.status === "agent_approved" || c.status === "agent_flagged");
  const roleLabel = isAdmin ? "You are the admin" : isApprover ? "You are an approver" : data.viewer.role === "member" ? "You are a member" : null;
  const pendingMembers = data.staffMembers?.filter((m) => m.status === "pending") ?? [];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">{club.name}</h1>
            {club.paused ? <Badge tone="bad">Paused</Badge> : <Badge tone="ok">Active</Badge>}
            {roleLabel ? <Badge tone="primary">{roleLabel}</Badge> : null}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted">
            <span>
              Auto-pay up to {formatUsdc(club.policy.autoPayLimitMinor)} USDC · {club.policy.threshold} of {club.policy.approvers.length} approvers for the rest
            </span>
            {(club.policy.dailyAutoCapMinor ?? 0) > 0 ? (
              <span data-testid="auto-today">
                Auto-paid today {formatUsdc(club.policy.autoSpentTodayMinor ?? 0)} of {formatUsdc(club.policy.dailyAutoCapMinor ?? 0)} USDC
              </span>
            ) : null}
            {club.pda ? <AddrLink addr={club.pda} label="club account" /> : <Badge tone="warn">no on-chain account (simulated)</Badge>}
            <span className="inline-flex items-center gap-1 text-xs">
              <Radio className={`size-3 ${live.mode === "realtime" ? "text-ok" : "text-muted"}`} aria-hidden />
              {live.mode === "realtime" ? "live (realtime)" : "live (polling)"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/c/${club.id}/claim`}>
            <Button>
              <ScanLine className="size-4" aria-hidden /> File a claim
            </Button>
          </Link>
          <Link href={`/c/${club.id}/proof`}>
            <Button variant="secondary">Proof of spend</Button>
          </Link>
          <a href={`/api/clubs/${club.id}/report`}>
            <Button variant="ghost">
              <Download className="size-4" aria-hidden /> CSV
            </Button>
          </a>
        </div>
      </div>

      {club.paused ? (
        <Notice tone="bad">This club is paused. New claims can&apos;t be filed and nothing is paid out until an admin resumes it.</Notice>
      ) : null}
      {!wallet.address ? <Notice tone="info">Connect a wallet to approve claims, fund the vault or manage members.</Notice> : null}
      {wallet.address && wallet.kind !== "demo" && !wallet.signedIn ? (
        <Notice tone="warn">
          Sign in to see private details (notes, receipt files) and use your role.{" "}
          <button className="font-medium underline" onClick={() => wallet.authHeaders().then(refresh).catch((e) => toast.error(e instanceof Error ? e.message : "Cancelled"))}>
            Sign in
          </button>
        </Notice>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardBody className="pt-5">
            <Stat label="Vault balance" value={`${formatUsdc(totals.vaultMinor)}`} hint={`USDC · ${totals.source === "onchain" ? "read from chain" : "derived (simulated)"}`} />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Deposited" value={formatUsdc(totals.depositedMinor)} hint="USDC from sponsors" />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Paid out" value={formatUsdc(totals.paidMinor)} hint={`${claims.filter((c) => c.status === "paid").length} payouts`} />
          </CardBody>
        </Card>
        <Card>
          <CardBody className="pt-5">
            <Stat label="Waiting for approvers" value={String(totals.pendingCount)} hint={`${members.active} active member${members.active === 1 ? "" : "s"}`} />
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-8">
          <Section title="Budgets">
            <Card>
              <CardBody className="space-y-4 pt-5">
                {budgets.map((b) => {
                  const ratio = b.capMinor ? b.spentMinor / b.capMinor : 0;
                  return (
                    <div key={b.categoryId}>
                      <div className="mb-1 flex items-baseline justify-between text-sm">
                        <span className="font-medium">
                          {b.name} {b.periodSecs ? <span className="text-xs text-muted">resets every {Math.round(b.periodSecs / 86400)}d</span> : null}
                        </span>
                        <span className="tabular-nums text-muted">
                          {formatUsdc(b.spentMinor)} / {formatUsdc(b.capMinor)} USDC
                        </span>
                      </div>
                      <Progress value={b.spentMinor} max={b.capMinor} tone={ratio >= 1 ? "bad" : ratio >= 0.8 ? "warn" : "primary"} />
                      <BurnDown budget={b} />
                    </div>
                  );
                })}
                {budgets[0]?.source === "derived" ? <p className="text-xs text-muted">Spent amounts are derived from recorded payouts (no on-chain budget account read).</p> : null}
              </CardBody>
            </Card>
          </Section>

          <TrustCard trust={data.trust} />

          <Section
            title="Claims"
            aside={<span className="text-sm text-muted">{pending.length ? `${pending.length} need${pending.length === 1 ? "s" : ""} approval` : "nothing waiting"}</span>}
          >
            {claims.length === 0 ? (
              <EmptyState title="No claims yet">Members file receipts from the claim page; they show up here live.</EmptyState>
            ) : (
              <div className="space-y-3">
                {claims.map((c) => (
                  <ClaimCard
                    key={c.id}
                    claim={c}
                    categoryName={cats.get(c.category_id) ?? `Category ${c.category_id}`}
                    threshold={club.policy.threshold}
                    viewer={{ address: me, isApprover, isAdmin }}
                    busy={busyClaim === c.id}
                    onDecide={decide}
                    onAppealed={refresh}
                  />
                ))}
              </div>
            )}
          </Section>
        </div>

        <aside className="space-y-6">
          <AskTreasury clubId={club.id} claims={claims} />
          <ChainSync clubId={club.id} staff={isAdmin || isApprover} refreshKey={`${totals.paidMinor}:${claims.length}:${totals.pendingCount}`} onSynced={refresh} />
          <CostPerAttendee detail={data} />
          {isAdmin ? <EventLinkForm key={club.event?.url ?? "none"} clubId={club.id} currentUrl={club.event?.url ?? null} onSaved={refresh} /> : null}
          <Card>
            <CardHeader title="Fund the vault" subtitle={chainLive ? "Deposits USDC from your wallet, tagged with the sponsor." : "Simulated: no chain configured."} />
            <CardBody className="space-y-3">
              <Field label="Sponsor name" hint={chainLive ? "Written into the deposit transaction as a memo, so the sponsor can point at it." : undefined}>
                <Input value={sponsorName} onChange={(e) => setSponsorName(e.target.value)} maxLength={SPONSOR_NAME_MAX} placeholder="e.g. Campus Tech Fund" />
              </Field>
              <Field label="Amount (USDC)">
                <Input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="25" />
              </Field>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Earmark (optional)</legend>
                <p className="text-xs text-muted">{earmark.length ? "This money pays only for the ticked categories (and is used first for them)." : "Nothing ticked: this money can pay for any category."}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {club.policy.categories.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1.5 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={earmark.includes(c.id)}
                        onChange={(e) => setEarmark((cur) => (e.target.checked ? [...cur, c.id] : cur.filter((x) => x !== c.id)))}
                      />
                      {c.name}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Button className="w-full" onClick={doDeposit} loading={busyAction === "deposit"} disabled={!wallet.address || !deposit || !sponsorName.trim()}>
                {chainLive ? "Deposit" : "Record simulated deposit"}
              </Button>
            </CardBody>
          </Card>
          <SponsorTotalsCard view={sponsors.view} />
          {isAdmin ? <ClosePeriodCard clubId={club.id} clubPda={club.pda} chainLive={chainLive} onClosed={refresh} /> : null}

          {isAdmin ? (
            <Card>
              <CardHeader
                title="Daily auto-pay cap"
                subtitle={`Most the agent can pay out without a human per day (UTC). ${(club.policy.dailyAutoCapMinor ?? 0) > 0 ? `Now ${formatUsdc(club.policy.dailyAutoCapMinor ?? 0)} USDC.` : "Now off."}`}
              />
              <CardBody className="space-y-3">
                <Field label="Cap (USDC, 0 = off)">
                  <Input inputMode="decimal" value={capInput} onChange={(e) => setCapInput(e.target.value)} placeholder="100" />
                </Field>
                <Button className="w-full" onClick={saveDailyCap} loading={busyAction === "cap"} disabled={!wallet.address || !capInput.trim()}>
                  Set daily cap
                </Button>
              </CardBody>
            </Card>
          ) : null}
          {isAdmin || isApprover ? <PolicyWhatIf clubId={club.id} policy={club.policy} /> : null}
          {isAdmin || isApprover ? (
            <Card>
              <CardHeader title="Emergency stop" subtitle={isAdmin ? "Pausing blocks new claims and all payouts." : "Approvers can pause; only the admin can resume."} />
              <CardBody>
                {club.paused && !isAdmin ? (
                  <p className="text-sm text-muted">Paused. Waiting for the admin to resume.</p>
                ) : (
                  <Button variant={club.paused ? "success" : "danger"} className="w-full" onClick={togglePause} loading={busyAction === "pause"}>
                    {club.paused ? <PlayCircle className="size-4" aria-hidden /> : <PauseCircle className="size-4" aria-hidden />}
                    {club.paused ? "Resume club" : "Pause club"}
                  </Button>
                )}
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Members" subtitle={`${members.active} active, ${members.pending} pending`} />
            <CardBody className="space-y-3">
              {isAdmin && inviteUrl ? (
                <div className="space-y-2 rounded-xl bg-card2 p-3">
                  <div className="flex items-center gap-3">
                    <div className="rounded-lg bg-white p-2">
                      <QRCodeSVG value={inviteUrl} size={84} />
                    </div>
                    <div className="min-w-0 text-xs">
                      <p className="font-medium">Invite link</p>
                      <p className="break-all text-muted">{inviteUrl}</p>
                      <CopyButton text={inviteUrl} label="Copy link" />
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">Only the admin sees the invite link.</p>
              )}
              {isAdmin && pendingMembers.length ? (
                <div className="space-y-2">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted">Join requests</p>
                  {pendingMembers.map((m) => (
                    <div key={m.wallet} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2">
                      <div className="min-w-0 text-sm">
                        <p className="truncate font-medium">{m.display_name ?? "New member"}</p>
                        <AddrLink addr={m.wallet} />
                        {m.payoutKind === "pollar" && m.payout ? (
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            payout <Badge tone="primary">Pollar wallet</Badge> <AddrLink addr={m.payout} />
                          </p>
                        ) : null}
                      </div>
                      <Button size="sm" onClick={() => activateMember(m.wallet, m.payout ?? m.wallet, m.display_name ?? undefined)} loading={busyAction === `member:${m.wallet}`}>
                        Approve
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}
              {isAdmin ? (
                <details className="rounded-lg border border-border p-3">
                  <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <UserPlus className="size-4" aria-hidden /> Add a member directly
                  </summary>
                  <div className="mt-3 space-y-2">
                    <Input placeholder="Member wallet" className="font-mono text-xs" value={newMember.wallet} onChange={(e) => setNewMember((m) => ({ ...m, wallet: e.target.value }))} />
                    <Input placeholder="Payout wallet (defaults to member)" className="font-mono text-xs" value={newMember.payout} onChange={(e) => setNewMember((m) => ({ ...m, payout: e.target.value }))} />
                    <Input placeholder="Display name (optional)" value={newMember.name} onChange={(e) => setNewMember((m) => ({ ...m, name: e.target.value }))} />
                    <Button className="w-full" size="sm" onClick={() => activateMember(newMember.wallet.trim(), (newMember.payout || newMember.wallet).trim(), newMember.name)} loading={busyAction?.startsWith("member:") ?? false} disabled={!newMember.wallet}>
                      Add member
                    </Button>
                    <p className="text-xs text-muted">The payout address is fixed on-chain by you. Neither the member nor the agent can change where their claims are paid.</p>
                  </div>
                </details>
              ) : null}
              {data.staffMembers?.filter((m) => m.status === "active").length ? (
                <ul className="space-y-1 text-sm">
                  {data.staffMembers
                    .filter((m) => m.status === "active")
                    .map((m) => (
                      <li key={m.wallet} className="flex items-center justify-between gap-2">
                        <span className="truncate">{m.display_name ?? "Member"}</span>
                        <AddrLink addr={m.wallet} />
                      </li>
                    ))}
                </ul>
              ) : null}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Approvers" subtitle={`${club.policy.threshold} of ${club.policy.approvers.length} must sign`} />
            <CardBody className="space-y-1.5">
              {club.policy.approvers.map((a) => (
                <div key={a} className="flex items-center justify-between text-sm">
                  <AddrLink addr={a} />
                  {a === me ? <Badge tone="primary">you</Badge> : a === club.admin_wallet ? <Badge>admin</Badge> : null}
                </div>
              ))}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Live activity" />
            <CardBody className="max-h-80 space-y-2 overflow-y-auto">
              {events
                .filter((e) => e.kind !== "step")
                .slice(0, 25)
                .map((e) => (
                  <div key={e.id} className="text-sm">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{EVENT_LABEL[e.kind] ?? e.kind}</span>
                      <span className="shrink-0 text-xs text-muted">{new Date(e.created_at).toLocaleTimeString()}</span>
                    </div>
                    <p className="text-xs text-muted">
                      {eventLine(e)}
                      {e.data.simulated ? " · simulated" : ""}
                    </p>
                  </div>
                ))}
            </CardBody>
          </Card>
        </aside>
      </div>
    </div>
  );
}
