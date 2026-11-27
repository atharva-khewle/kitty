"use client";

import { Camera, CheckCircle2, CircleDashed, Clock, FileUp, Link2, Loader2, ShieldAlert, XCircle } from "lucide-react";
import Link from "next/link";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { HashChip, StatusChip, TxLink } from "@/components/bits";
import { ReasonList } from "@/components/claim-card";
import { ProvenanceBadge } from "@/components/extras";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Select, Skeleton, Textarea } from "@/components/ui";
import { getBrowserSupabase, useApi, useAppConfig, useClubLive } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { PublicClaim, Verdict } from "@/lib/types";
import { formatUsdc, parseUsdc } from "@/lib/usdc";
import { useKittyWallet } from "@/lib/wallet/context";

type StepState = "pending" | "running" | "done" | "failed";
type Mode = "file" | "url";

interface Result {
  claimId: string;
  claim: PublicClaim;
  outcome: "paid" | "awaiting_approvals" | "rejected_duplicate";
  decision: "approve" | "flag";
  riskScore: number;
  reasons: Verdict["reasons"];
  summary: string;
  verdictHash: string;
  receiptHash: string;
  txSignature: string | null;
  simulated: boolean;
  approvals: number;
  threshold: number;
  extractorMock: boolean;
}

const MAX_BYTES = 10 * 1024 * 1024;

const UI_STEPS = [
  { id: "upload", label: "Upload" },
  { id: "ingest", label: "Ingest" },
  { id: "extract", label: "Extract" },
  { id: "checks", label: "Checks" },
  { id: "decide", label: "Decide" },
  { id: "chain", label: "On-chain" },
] as const;

export default function ClaimPage({ params }: { params: Promise<{ clubId: string }> }) {
  const { clubId } = use(params);
  const wallet = useKittyWallet();
  const api = useApi();
  const cfg = useAppConfig();
  const { data, loading } = useClubLive(clubId, { auth: true, pollMs: 8000 });

  const [mode, setMode] = useState<Mode>("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [amount, setAmount] = useState("");
  const [pickedCategory, setCategory] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [drag, setDrag] = useState(false);

  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<Record<string, { status: StepState; detail?: string }>>({});
  const [chain, setChain] = useState<{ status: StepState; simulated: boolean; phase?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const camInput = useRef<HTMLInputElement>(null);

  const club = data?.club;
  const cats = club?.policy.categories ?? [];
  const category = pickedCategory ?? cats[0]?.id ?? null;

  const preview = useMemo(() => (file && file.type.startsWith("image/") ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 100) / 10), 200);
    return () => clearInterval(t);
  }, [running]);

  const amountMinor = parseUsdc(amount);
  const isMember = Boolean(data?.viewer.member);
  const canSubmit = Boolean(wallet.address && isMember && amountMinor && category !== null && (mode === "file" ? file : url.trim()) && !running && !club?.paused);

  function pick(f: File | undefined | null) {
    if (!f) return;
    if (!(f.type.startsWith("image/") || f.type === "application/pdf")) return setError("Use a photo (JPG, PNG, WebP, HEIC) or a PDF.");
    if (f.size > MAX_BYTES) return setError("That file is over 10 MB.");
    setError(null);
    setFile(f);
  }

  const uiState = useMemo(() => {
    const s = steps;
    const agg = (keys: string[]): StepState => {
      const vals = keys.map((k) => s[k]?.status).filter(Boolean) as StepState[];
      if (vals.includes("failed")) return "failed";
      if (vals.includes("running")) return "running";
      if (vals.length && vals.every((v) => v === "done") && vals.length === keys.length) return "done";
      return vals.length ? "running" : "pending";
    };
    const out: Record<string, StepState> = {
      ingest: agg(["ingest"]),
      extract: agg(["extract"]),
      checks: s.checks?.status === "done" ? "done" : agg(["validate", "fx", "checks"]),
      decide: s.hash?.status === "done" ? "done" : s.decide ? agg(["decide"]) : "pending",
      chain: chain ? chain.status : "pending",
    };
    return out;
  }, [steps, chain]);

  async function submit() {
    if (!club || amountMinor === null || category === null) return;
    setError(null);
    setResult(null);
    setSteps({});
    setChain(null);
    setRunning(true);
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      let source: Record<string, unknown>;
      if (mode === "url") {
        source = { type: "url", url: url.trim() };
      } else {
        const f = file!;
        setSteps({ upload: { status: "running" } });
        const target = await api.post<{ mode: "signed" | "memory"; path: string; url: string; token?: string }>("/api/upload-url", { clubId: club.id, contentType: f.type });
        if (target.mode === "signed") {
          const sb = getBrowserSupabase(cfg);
          if (!sb || !target.token) throw new Error("Storage is not reachable from the browser");
          const up = await sb.storage.from("receipts").uploadToSignedUrl(target.path, target.token, f, { contentType: f.type });
          if (up.error) throw new Error(up.error.message);
        } else {
          const r = await fetch(target.url, { method: "PUT", headers: { "content-type": f.type }, body: f });
          if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Upload failed");
        }
        setSteps({ upload: { status: "done" } });
        source = { type: f.type === "application/pdf" ? "pdf" : "photo", path: target.path, filename: f.name, mimeType: f.type };
      }

      await api.stream("/api/claims", { clubId: club.id, amountMinor, categoryId: category, note: note.trim() || undefined, source }, (line) => {
        switch (line.type) {
          case "step":
            setSteps((s) => ({ ...s, [String(line.key)]: { status: line.status as StepState, detail: line.detail as string | undefined } }));
            break;
          case "chain":
            setChain({ status: line.status as StepState, simulated: Boolean(line.simulated), phase: line.phase as string | undefined });
            break;
          case "result":
            setResult(line.result as Result);
            break;
          case "error":
            setError(String(line.message));
            break;
        }
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  function reset() {
    setResult(null);
    setSteps({});
    setChain(null);
    setFile(null);
    setUrl("");
    setAmount("");
    setNote("");
    setError(null);
  }

  if (loading && !data) return <Skeleton className="mx-auto h-96 max-w-xl" />;
  if (!club) return <Notice tone="bad">Club not found.</Notice>;

  const showProgress = running || result || Object.keys(steps).length > 0 || chain;

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <Link href={`/c/${club.id}`} className="text-sm text-muted hover:text-fg">
          &larr; {club.name}
        </Link>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">File a claim</h1>
        <p className="text-muted">Snap the receipt, say how much. Takes about 30 seconds and you don&apos;t need any SOL.</p>
      </div>

      {!wallet.address ? <Notice tone="info">Connect your wallet (top right) so we know who to pay.</Notice> : null}
      {wallet.address && !wallet.signedIn ? (
        <Notice tone="warn">
          Sign in to prove this wallet is yours: <button className="font-medium underline" onClick={() => wallet.authHeaders().catch(() => undefined)}>Sign in (free)</button>
        </Notice>
      ) : null}
      {wallet.address && wallet.signedIn && data && !isMember ? (
        <Notice tone="warn">
          This wallet is not an active member of {club.name} yet. Ask the club admin for an invite link, then wait for them to approve you.{data.viewer.role === "admin" ? " As the admin you can also add yourself as a member from the dashboard." : ""}
        </Notice>
      ) : null}
      {club.paused ? <Notice tone="bad">This club is paused: claims can&apos;t be filed right now.</Notice> : null}

      {!result ? (
        <Card>
          <CardBody className="space-y-5 pt-5">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-card2 p-1 text-sm font-medium">
              {(
                [
                  ["file", "Photo or PDF", FileUp],
                  ["url", "Paste a link", Link2],
                ] as const
              ).map(([m, label, Icon]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={cn("flex items-center justify-center gap-2 rounded-md py-2", mode === m ? "bg-card shadow-sm" : "text-muted hover:text-fg")}
                >
                  <Icon className="size-4" aria-hidden /> {label}
                </button>
              ))}
            </div>

            {mode === "file" ? (
              <div>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDrag(false);
                    pick(e.dataTransfer.files[0]);
                  }}
                  className={cn("flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-6 text-center transition", drag ? "border-primary bg-primary/5" : "border-border")}
                >
                  {file ? (
                    <div className="flex w-full items-center gap-4 text-left">
                      {preview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={preview} alt="Receipt preview" className="size-24 rounded-lg object-cover" />
                      ) : (
                        <div className="grid size-24 place-items-center rounded-lg bg-card2">
                          <FileUp className="size-8 text-muted" aria-hidden />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{file.name}</p>
                        <p className="text-xs text-muted">{(file.size / 1024).toFixed(0)} KB</p>
                        <button className="mt-1 text-xs text-primary hover:underline" onClick={() => setFile(null)} disabled={running}>
                          Choose another
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <FileUp className="size-8 text-muted" aria-hidden />
                      <p className="text-sm text-muted">Drag a receipt here, or</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <Button variant="secondary" size="sm" onClick={() => camInput.current?.click()}>
                          <Camera className="size-4" aria-hidden /> Take a photo
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => fileInput.current?.click()}>
                          Browse files
                        </Button>
                      </div>
                      <p className="text-xs text-muted">JPG, PNG, WebP, HEIC or PDF, up to 10 MB</p>
                    </>
                  )}
                </div>
                <input ref={camInput} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
                <input ref={fileInput} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
              </div>
            ) : (
              <Field label="Receipt or invoice link" hint="An online receipt or invoice page. We read the page and never follow instructions found on it.">
                <Input type="url" inputMode="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
              </Field>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount to reimburse (USDC)">
                <Input inputMode="decimal" placeholder="12.50" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <Field label="Category">
                <Select value={category ?? ""} onChange={(e) => setCategory(Number(e.target.value))}>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Note (optional)" hint="Private: only you, the admin and approvers can see it.">
              <Textarea className="min-h-16" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was it for?" />
            </Field>

            {error ? <Notice tone="bad">{error}</Notice> : null}
            <Button size="lg" className="w-full" onClick={submit} disabled={!canSubmit} loading={running}>
              {running ? "Checking your receipt…" : "Submit claim"}
            </Button>
            {amountMinor ? <p className="text-center text-xs text-muted">You&apos;ll be reimbursed {formatUsdc(amountMinor)} USDC if it&apos;s approved.</p> : null}
          </CardBody>
        </Card>
      ) : null}

      {showProgress ? (
        <Card>
          <CardHeader
            title="Live pipeline"
            subtitle={running ? `Working… ${elapsed.toFixed(1)}s` : result ? `Done in ${elapsed.toFixed(1)}s` : undefined}
            action={chain?.simulated ? <Badge tone="warn">chain steps simulated</Badge> : undefined}
          />
          <CardBody>
            <ol className="space-y-3">
              {UI_STEPS.map((s) => {
                const st: StepState = s.id === "upload" ? (steps.upload?.status ?? (mode === "url" ? "done" : "pending")) : uiState[s.id];
                const detail = s.id === "chain" ? (chain?.phase ? chain.phase : undefined) : steps[s.id]?.detail;
                return (
                  <li key={s.id} className="flex items-start gap-3">
                    <StepIcon state={st} />
                    <div className="min-w-0">
                      <p className={cn("text-sm font-medium", st === "pending" && "text-muted")}>
                        {s.label}
                        {s.id === "chain" && chain?.simulated ? <span className="ml-2 text-xs font-normal text-warn">simulated</span> : null}
                      </p>
                      {detail ? <p className="truncate text-xs text-muted">{detail}</p> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
            {!running && error && !result ? (
              <div className="mt-4 space-y-3">
                <Notice tone="bad">{error}</Notice>
                <Button variant="secondary" onClick={reset}>
                  Start over
                </Button>
              </div>
            ) : null}
          </CardBody>
        </Card>
      ) : null}

      {result ? <ResultCard r={result} threshold={club.policy.threshold} clubId={club.id} onAgain={reset} /> : null}
    </div>
  );
}

function StepIcon({ state }: { state: StepState }) {
  if (state === "done") return <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-ok" aria-label="done" />;
  if (state === "running") return <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-primary" aria-label="running" />;
  if (state === "failed") return <XCircle className="mt-0.5 size-5 shrink-0 text-bad" aria-label="failed" />;
  return <CircleDashed className="mt-0.5 size-5 shrink-0 text-muted" aria-label="pending" />;
}

function ResultCard({ r, threshold, clubId, onAgain }: { r: Result; threshold: number; clubId: string; onAgain: () => void }) {
  const paid = r.outcome === "paid";
  const dup = r.outcome === "rejected_duplicate";
  return (
    <Card className={cn("border-2", paid ? "border-ok/50" : dup ? "border-bad/50" : "border-warn/50")}>
      <CardBody className="space-y-4 pt-6">
        <div className="flex items-start gap-3">
          {paid ? <CheckCircle2 className="size-8 shrink-0 text-ok" aria-hidden /> : dup ? <XCircle className="size-8 shrink-0 text-bad" aria-hidden /> : r.decision === "flag" ? <ShieldAlert className="size-8 shrink-0 text-warn" aria-hidden /> : <Clock className="size-8 shrink-0 text-warn" aria-hidden />}
          <div>
            <h2 className="text-xl font-semibold">
              {paid ? `Paid ✓  ${formatUsdc(r.claim.amount_minor)} USDC` : dup ? "Rejected: duplicate receipt" : `Awaiting approvals (${r.claim.approved_by.length}/${threshold})`}
            </h2>
            <p className="text-sm text-muted">
              {paid
                ? r.simulated
                  ? "The agent approved it and the auto-pay rule applied. The payout was simulated: no chain is configured."
                  : "The agent approved it and the program paid you instantly."
                : dup
                  ? "This receipt was already filed. The same receipt can't be claimed twice."
                  : r.decision === "flag"
                    ? "The agent flagged this claim, so a human approver will review it."
                    : "The agent approved it, but it's above the auto-pay limit (or the budget is tight), so approvers need to sign."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusChip claim={r.claim} threshold={threshold} />
          <Badge tone={r.decision === "approve" ? "ok" : "warn"}>agent: {r.decision}</Badge>
          <Badge tone={r.riskScore >= 60 ? "bad" : r.riskScore >= 30 ? "warn" : "ok"}>risk {r.riskScore}</Badge>
          {r.extractorMock ? (
            <Badge tone="warn" title="No Anthropic/Firecrawl keys on the server: the receipt reading was simulated.">
              simulated extraction
            </Badge>
          ) : null}
        </div>

        <ProvenanceBadge verdict={r.claim.verdict} withExplainer />

        {r.summary ? <p className="rounded-xl bg-card2 px-3 py-2 text-sm">{r.summary}</p> : null}
        <ReasonList reasons={r.reasons} />

        <div className="grid gap-2 border-t border-border pt-3 text-sm">
          <div className="flex items-center gap-2">
            <span className="text-muted">Transaction</span> <TxLink sig={r.txSignature} />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted">Receipt hash</span> <HashChip hash={r.receiptHash} />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted">Verdict hash</span> <HashChip hash={r.verdictHash} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={onAgain}>File another</Button>
          <Link href={`/c/${clubId}`}>
            <Button variant="secondary">Back to dashboard</Button>
          </Link>
          <Link href={`/c/${clubId}/proof`}>
            <Button variant="ghost">See it on the proof page</Button>
          </Link>
        </div>
      </CardBody>
    </Card>
  );
}
