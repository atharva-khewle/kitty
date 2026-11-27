"use client";

import { isAddress } from "@solana/kit";
import { CheckCircle2, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CopyButton, TxLink } from "@/components/bits";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { useApi, useAppConfig } from "@/lib/api";
import { createClubOnchain, type TxStep } from "@/lib/club-actions";
import { describeTxError } from "@/lib/kitty-errors";
import type { CompiledPolicyDTO } from "@/lib/types";
import { formatUsdc, parseUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

interface CatRow {
  name: string;
  cap: string;
  days: string;
}

const EXAMPLE =
  "Auto-pay anything under 50 USDC if the receipt checks out. Two approvers must sign anything bigger. Food and drinks capped at 300 USDC a month, software 200, travel 250, marketing 250. No alcohol. Reject receipts older than 45 days.";

const DAY = 86400;

export default function NewClubPage() {
  const wallet = useKittyWallet();
  const api = useApi();
  const cfg = useAppConfig();

  const [name, setName] = useState("");
  const [approvers, setApprovers] = useState<string[]>([""]);
  const [thresholdRaw, setThreshold] = useState(1);
  const [autoPay, setAutoPay] = useState("50");
  const [cats, setCats] = useState<CatRow[]>([
    { name: "Food & drinks", cap: "300", days: "30" },
    { name: "Software", cap: "200", days: "0" },
    { name: "Travel", cap: "250", days: "0" },
  ]);
  const [blocked, setBlocked] = useState("alcohol, beer, wine");
  const [dateWindow, setDateWindow] = useState("45");
  const [deposit, setDeposit] = useState("");
  const [policyText, setPolicyText] = useState("");
  const [compiled, setCompiled] = useState<CompiledPolicyDTO | null>(null);
  const [compiling, setCompiling] = useState(false);

  const [creating, setCreating] = useState(false);
  const [txs, setTxs] = useState<TxStep[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; invite_code: string; simulated: boolean } | null>(null);

  // the connected wallet is the natural first approver (intentional one-way sync from the external wallet state)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wallet.address) setApprovers((a) => (a.length === 1 && a[0] === "" ? [wallet.address!] : a));
  }, [wallet.address]);

  const validApprovers = approvers.map((a) => a.trim()).filter(Boolean);
  const maxThreshold = Math.max(1, validApprovers.length);
  const threshold = Math.min(Math.max(1, thresholdRaw), maxThreshold);

  async function compile() {
    setCompiling(true);
    setError(null);
    try {
      const { policy } = await api.post<{ policy: CompiledPolicyDTO }>("/api/policy/compile", { text: policyText }, { auth: false });
      setCompiled(policy);
      setAutoPay(String(policy.autoPayLimitMinor / 1_000_000));
      setThreshold(Math.min(policy.threshold, maxThreshold));
      if (policy.categories.length) {
        setCats(
          policy.categories.slice(0, 12).map((c) => ({
            name: c.name,
            cap: String(c.capMinor / 1_000_000),
            days: String(Math.round(c.periodSecs / DAY)),
          })),
        );
      }
      setBlocked(policy.blockedKeywords.join(", "));
      setDateWindow(String(policy.dateWindowDays));
      toast.success("Form filled from your description. Review it before creating the club.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not compile the policy");
    } finally {
      setCompiling(false);
    }
  }

  async function create() {
    setError(null);
    if (!wallet.address) return setError("Connect a wallet first: it becomes the club admin.");
    const n = name.trim();
    if (!n || new TextEncoder().encode(n).length > 32) return setError("Club name must be 1 to 32 characters.");
    if (!validApprovers.length) return setError("Add at least one approver address.");
    for (const a of validApprovers) if (!isAddress(a)) return setError(`"${a.slice(0, 12)}…" is not a valid Solana address.`);
    if (new Set(validApprovers).size !== validApprovers.length) return setError("Approvers must be unique.");
    const autoPayMinor = autoPay.trim() === "0" ? 0 : parseUsdc(autoPay);
    if (autoPayMinor === null) return setError("Auto-pay limit must be a USDC amount like 50 or 12.5 (0 disables auto-pay).");
    const categories = [] as { id: number; name: string; capMinor: number; periodSecs: number }[];
    for (const [i, c] of cats.entries()) {
      const cn = c.name.trim();
      const cap = parseUsdc(c.cap);
      const d = Number(c.days);
      if (!cn || new TextEncoder().encode(cn).length > 24) return setError(`Category ${i + 1}: name must be 1 to 24 characters.`);
      if (cap === null) return setError(`Category "${cn}": enter a cap in USDC.`);
      if (!Number.isInteger(d) || d < 0) return setError(`Category "${cn}": period must be whole days (0 = never resets).`);
      categories.push({ id: i, name: cn, capMinor: cap, periodSecs: d * DAY });
    }
    if (!categories.length) return setError("Add at least one spending category.");
    const depositMinor = deposit.trim() ? parseUsdc(deposit) : 0;
    if (depositMinor === null) return setError("Deposit must be a USDC amount.");
    const win = Number(dateWindow);
    if (!Number.isInteger(win) || win < 1 || win > 365) return setError("Date window must be 1 to 365 days.");

    const live = cfg?.chain === "live";
    if (live && (!wallet.canSign || !wallet.signer)) return setError("This wallet cannot sign transactions. Use a real wallet or a local dev wallet.");
    if (live && (!cfg?.usdcMint || !cfg.agentWallet)) return setError("Server is missing the USDC mint or agent key.");

    setCreating(true);
    setTxs([]);
    try {
      let onchainId: number | undefined;
      let steps: TxStep[] = [];
      let initSig: string | undefined;
      let budgetSig: string | undefined;
      let depositSig: string | undefined;
      if (live) {
        const r = await createClubOnchain({
          signer: wallet.signer!,
          mint: cfg!.usdcMint!,
          agent: cfg!.agentWallet!,
          name: n,
          approvers: validApprovers,
          threshold,
          autoPayLimitMinor: autoPayMinor,
          categories,
          depositMinor: depositMinor || 0,
          onStep: (s, p, ph) => {
            setTxs(s);
            setPending(p);
            setPhase(ph);
          },
        });
        onchainId = r.clubId;
        steps = r.steps;
        initSig = r.initSig;
        budgetSig = r.budgetSig;
        depositSig = r.depositSig;
      } else {
        steps = [
          { label: "init_club: create the club and its USDC vault", sig: null, simulated: true },
          { label: `set_budget: ${categories.length} spending categor${categories.length === 1 ? "y" : "ies"}`, sig: null, simulated: true },
          ...(depositMinor ? [{ label: "deposit: fund the vault with USDC", sig: null, simulated: true }] : []),
        ];
        setTxs(steps);
      }
      setPending("Saving the club");
      const res = await api.post<{ club: { id: string; invite_code: string; simulated: boolean } }>("/api/clubs", {
        name: n,
        adminWallet: wallet.address,
        agentWallet: cfg?.agentWallet ?? undefined,
        mint: cfg?.usdcMint ?? undefined,
        onchainId,
        policyText: policyText || undefined,
        policy: {
          approvers: validApprovers,
          threshold,
          autoPayLimitMinor: autoPayMinor,
          categories,
          blockedKeywords: blocked.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean),
          dateWindowDays: win,
        },
        txs: { init: initSig, budgets: budgetSig ? categories.map(() => budgetSig!) : undefined, deposit: depositSig },
        depositMinor: depositMinor || undefined,
      });
      setCreated(res.club);
      toast.success("Club created");
    } catch (e) {
      setError(describeTxError(e));
    } finally {
      setCreating(false);
      setPending(null);
      setPhase(undefined);
    }
  }

  if (created) {
    const inviteUrl = typeof window !== "undefined" ? `${window.location.origin}/join/${created.invite_code}` : `/join/${created.invite_code}`;
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <Card>
          <CardBody className="space-y-4 pt-6 text-center">
            <CheckCircle2 className="mx-auto size-10 text-ok" aria-hidden />
            <h1 className="text-2xl font-semibold tracking-tight">{name} is live</h1>
            {created.simulated ? <Notice tone="warn">Chain steps below were simulated: no program id, USDC mint or agent key is configured. Nothing is on-chain.</Notice> : null}
            <div className="flex flex-wrap justify-center gap-3">
              <Link href={`/c/${created.id}`}>
                <Button>Open dashboard</Button>
              </Link>
              <Link href={`/c/${created.id}/proof`}>
                <Button variant="secondary">Proof-of-spend page</Button>
              </Link>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Invite members" subtitle="Share this link or QR. Members connect a wallet and appear as pending until you approve them on the dashboard." />
          <CardBody className="flex flex-col items-center gap-4 sm:flex-row">
            <div className="rounded-xl bg-white p-3">
              <QRCodeSVG value={inviteUrl} size={132} />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="break-all rounded-lg bg-card2 px-3 py-2 font-mono text-xs">{inviteUrl}</p>
              <CopyButton text={inviteUrl} label="Copy invite link" />
            </div>
          </CardBody>
        </Card>
        <TxList txs={txs} pending={null} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Create a club</h1>
        <p className="mt-1 text-muted">Describe how your club spends money. The AI writes the rules, Solana enforces them.</p>
      </div>

      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Sparkles className="size-4 text-primary" aria-hidden /> Describe your policy in plain English
            </span>
          }
          subtitle="Optional: we turn it into the form below. You review everything before anything is signed."
        />
        <CardBody className="space-y-3">
          <Textarea value={policyText} onChange={(e) => setPolicyText(e.target.value)} placeholder={EXAMPLE} maxLength={4000} />
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={compile} loading={compiling} disabled={policyText.trim().length < 8}>
              Fill the form from this
            </Button>
            <Button variant="ghost" onClick={() => setPolicyText(EXAMPLE)}>
              Use an example
            </Button>
          </div>
          {compiled ? (
            <div className="space-y-2 rounded-xl border border-border bg-card2 p-3 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-medium">What will be enforced</span>
                {compiled.source === "mock-heuristic" ? (
                  <Badge tone="warn" title="No ANTHROPIC_API_KEY on the server: a simple keyword parser produced this, not the AI.">
                    simulated: heuristic parser
                  </Badge>
                ) : (
                  <Badge tone="ok">AI: {compiled.model}</Badge>
                )}
              </div>
              <p className="text-muted">{compiled.explanation}</p>
              {compiled.warnings.length ? (
                <ul className="list-disc pl-5 text-warn">
                  {compiled.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="1. The basics" />
        <CardBody className="space-y-4">
          <Field label="Club name" hint="Up to 32 characters. Stored on-chain.">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="Superteam Pune Build Station" />
          </Field>
          <div className="space-y-2">
            <span className="text-sm font-medium">Approvers</span>
            <p className="text-xs text-muted">Wallet addresses that can approve or reject claims. Up to 5. The first one is your connected wallet.</p>
            {approvers.map((a, i) => (
              <div key={i} className="flex gap-2">
                <Input value={a} onChange={(e) => setApprovers((l) => l.map((x, j) => (j === i ? e.target.value : x)))} placeholder="Solana wallet address" className="font-mono text-xs" />
                {approvers.length > 1 ? (
                  <Button variant="ghost" size="sm" aria-label="Remove approver" onClick={() => setApprovers((l) => l.filter((_, j) => j !== i))}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
            {approvers.length < 5 ? (
              <Button variant="secondary" size="sm" onClick={() => setApprovers((l) => [...l, ""])}>
                <Plus className="size-4" aria-hidden /> Add approver
              </Button>
            ) : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Approvals needed" hint={`${threshold} of ${maxThreshold} approver${maxThreshold === 1 ? "" : "s"} must sign bigger or flagged claims.`}>
              <Select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
                {Array.from({ length: maxThreshold }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Auto-pay limit (USDC)" hint="Claims at or below this, that pass every check, pay instantly. 0 turns auto-pay off.">
              <Input inputMode="decimal" value={autoPay} onChange={(e) => setAutoPay(e.target.value)} />
            </Field>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="2. Budgets" subtitle="A cap per category. The program refuses to pay beyond it." />
        <CardBody className="space-y-3">
          {cats.map((c, i) => (
            <div key={i} className="grid grid-cols-[1fr_6.5rem_5.5rem_auto] items-end gap-2">
              <Field label={i === 0 ? "Category" : ""}>
                <Input value={c.name} onChange={(e) => setCats((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} maxLength={24} aria-label="Category name" />
              </Field>
              <Field label={i === 0 ? "Cap (USDC)" : ""}>
                <Input inputMode="decimal" value={c.cap} onChange={(e) => setCats((l) => l.map((x, j) => (j === i ? { ...x, cap: e.target.value } : x)))} aria-label="Cap in USDC" />
              </Field>
              <Field label={i === 0 ? "Resets (days)" : ""}>
                <Input inputMode="numeric" value={c.days} onChange={(e) => setCats((l) => l.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} aria-label="Reset period in days" />
              </Field>
              <Button variant="ghost" size="sm" aria-label="Remove category" onClick={() => setCats((l) => l.filter((_, j) => j !== i))} disabled={cats.length === 1}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
          ))}
          {cats.length < 12 ? (
            <Button variant="secondary" size="sm" onClick={() => setCats((l) => [...l, { name: "", cap: "100", days: "0" }])}>
              <Plus className="size-4" aria-hidden /> Add category
            </Button>
          ) : null}
          <p className="text-xs text-muted">0 days means the budget never resets.</p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="3. Receipt rules" subtitle="Checked by the agent on every claim." />
        <CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Blocked items" hint="Comma separated. 'alcohol' covers beer, wine and more.">
            <Input value={blocked} onChange={(e) => setBlocked(e.target.value)} />
          </Field>
          <Field label="Receipt age limit (days)" hint="Older receipts are flagged for a human.">
            <Input inputMode="numeric" value={dateWindow} onChange={(e) => setDateWindow(e.target.value)} />
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="4. Fund the vault (optional)" subtitle={cfg?.chain === "live" ? "Needs USDC in your wallet. Sponsors can also deposit later." : "Simulated in this build: no chain is configured."} />
        <CardBody>
          <Field label="Initial deposit (USDC)">
            <Input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="e.g. 500" />
          </Field>
        </CardBody>
      </Card>

      {error ? <Notice tone="bad">{error}</Notice> : null}
      {cfg && cfg.chain === "simulated" ? (
        <Notice tone="warn">
          No program id, USDC mint or agent key is configured, so creating a club will <strong>simulate</strong> the on-chain steps and label them. The club and its rules are still saved.
        </Notice>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={create} loading={creating} disabled={creating || !cfg}>
          {wallet.address ? "Create club" : "Connect a wallet to create"}
        </Button>
        {!wallet.address ? <span className="text-sm text-muted">Use the Connect wallet button at the top right.</span> : null}
        {wallet.address && cfg?.chain === "live" ? (
          <span className="text-sm text-muted">
            Your wallet will be asked to sign {deposit.trim() ? 3 : 2} transactions. Total cost is a few cents of test SOL.
          </span>
        ) : null}
      </div>

      {txs.length || pending ? <TxList txs={txs} pending={pending} phase={phase} /> : null}
      {cats.length ? (
        <p className="text-xs text-muted">
          Total budgets: {formatUsdc(cats.reduce((a, c) => a + (parseUsdc(c.cap) ?? 0), 0))} USDC across {cats.length} categor{cats.length === 1 ? "y" : "ies"}.
        </p>
      ) : null}
    </div>
  );
}

function TxList({ txs, pending, phase }: { txs: TxStep[]; pending: string | null; phase?: string }) {
  return (
    <Card>
      <CardHeader title="Transactions" subtitle="Each step your wallet signs, with an explorer link." />
      <CardBody className="space-y-2">
        {txs.map((t) => (
          <div key={t.label} className="flex items-center justify-between gap-3 rounded-lg bg-card2 px-3 py-2 text-sm">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="size-4 text-ok" aria-hidden /> {t.label}
            </span>
            <TxLink sig={t.sig} />
          </div>
        ))}
        {pending ? (
          <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden /> {pending}
            {phase ? <span className="text-xs">({phase === "signing" ? "waiting for your wallet to sign" : phase})</span> : null}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
