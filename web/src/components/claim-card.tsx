"use client";

import { Bot, ChevronDown, ChevronUp, Check, FileText, MessageSquareText, QrCode, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useApi } from "@/lib/api";
import { APPEAL_NOTE_MAX, appealNoteProblem, cleanAppealNote } from "@/lib/appeal";
import type { ClaimRow, PublicClaim, VerdictReason } from "@/lib/types";
import { formatUsdc } from "@/lib/usdc";
import { AddrLink, CopyButton, HashChip, RiskChip, StatusChip, TxLink } from "./bits";
import { ProvenanceBadge } from "./extras";
import { Badge, Button, Card, Notice, Textarea } from "./ui";

const SEV_TONE = { info: "neutral", warn: "warn", block: "bad" } as const;

const SEV_ORDER = { block: 0, warn: 1, info: 2 } as const;

/** Most serious first, so the important reasons are visible when the list is truncated. */
export function sortReasons(reasons: VerdictReason[]): VerdictReason[] {
  return [...(reasons ?? [])].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
}

export function ReasonList({ reasons }: { reasons: VerdictReason[] }) {
  if (!reasons?.length) return null;
  return (
    <ul className="space-y-1.5">
      {sortReasons(reasons).map((r, i) => (
        <li key={`${r.code}-${i}`} className="flex items-start gap-2 text-sm">
          <Badge tone={SEV_TONE[r.severity]} className="mt-0.5 shrink-0">
            {r.severity}
          </Badge>
          <span>
            <code className="mr-1 font-mono text-xs text-muted">{r.code}</code>
            {r.detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

const noopSubscribe = () => () => {};

/**
 * "Approval blink": the Solana Action for this claim as a URL, a `solana-action:` link and a QR code, so an approver can
 * act from any Actions-aware wallet without opening the dashboard. The origin is read in the browser (nothing to guess).
 */
function ApprovalBlink({ claimId }: { claimId: string }) {
  const [shown, setShown] = useState(false);
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => "");
  const actionUrl = `${origin}/api/actions/approve/${claimId}`;
  const uri = `solana-action:${encodeURIComponent(actionUrl)}`;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-expanded={shown}
        className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"
      >
        <QrCode className="size-3.5" aria-hidden /> Approval blink {shown ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
      </button>
      {shown && origin ? (
        <div className="mt-2 space-y-3 rounded-xl bg-card2 px-3 py-3">
          <p className="text-xs text-muted">Approve or reject this claim from any Solana wallet: open the link, or scan the QR code with a wallet.</p>
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="shrink-0 self-start rounded-xl bg-white p-3">
              <QRCodeSVG value={uri} size={132} />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div className="space-y-1">
                <div className="text-xs font-medium text-muted">Action URL</div>
                <p className="break-all rounded-lg bg-card px-3 py-2 font-mono text-xs">{actionUrl}</p>
                <CopyButton text={actionUrl} label="Copy URL" />
              </div>
              <div className="space-y-1">
                <div className="text-xs font-medium text-muted">Wallet link</div>
                <p className="break-all rounded-lg bg-card px-3 py-2 font-mono text-xs">{uri}</p>
                <CopyButton text={uri} label="Copy link" />
              </div>
            </div>
          </div>
          <p className="text-xs text-muted">
            Works with any Actions-aware wallet that can reach this server. Unfurling on X/Telegram needs a public HTTPS URL; this build is local only.
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** "Appeal this flag": the member's one short note to the approvers (the API allows it once, while the claim is pending). */
export function AppealForm({ claimId, onDone }: { claimId: string; onDone?: (appeal: { note: string; at: string }) => void }) {
  const api = useApi();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = note ? appealNoteProblem(note) : null;
  async function send() {
    const bad = appealNoteProblem(note);
    if (bad) return toast.error(bad);
    setBusy(true);
    try {
      await api.post(`/api/claims/${claimId}/appeal`, { note: cleanAppealNote(note) });
      toast.success("Appeal sent to the approvers");
      onDone?.({ note: cleanAppealNote(note), at: new Date().toISOString() });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send the appeal");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-border px-3 py-3">
      <div className="text-sm font-medium">Appeal this flag</div>
      <p className="text-xs text-muted">Tell the approvers why this receipt is fine. You can appeal once; they still decide.</p>
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={APPEAL_NOTE_MAX + 40} rows={3} placeholder="For example: it was the team dinner after the workshop, the organiser approved it." aria-label="Appeal note" />
      <div className="flex items-center justify-between gap-2">
        <span className={`text-xs ${problem ? "text-bad" : "text-muted"}`}>{problem ?? `${cleanAppealNote(note).length}/${APPEAL_NOTE_MAX}`}</span>
        <Button size="sm" onClick={send} loading={busy} disabled={!note.trim() || Boolean(problem)}>
          Send appeal
        </Button>
      </div>
    </div>
  );
}

export interface ClaimCardProps {
  claim: PublicClaim;
  categoryName: string;
  threshold: number;
  viewer: { address: string | null; isApprover: boolean; isAdmin: boolean };
  busy: boolean;
  onDecide: (claim: PublicClaim, action: "approve" | "reject") => void;
  /** after the member's appeal went through (the page refreshes its data) */
  onAppealed?: () => void;
}

export function ClaimCard({ claim, categoryName, threshold, viewer, busy, onDecide, onAppealed }: ClaimCardProps) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<{ claim: ClaimRow; receiptUrl: string | null } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sentAppeal, setSentAppeal] = useState<{ note: string; at: string } | null>(null);

  const open_ = claim.status === "agent_approved" || claim.status === "agent_flagged";
  const mine = viewer.address && claim.staff?.member_wallet === viewer.address;
  const alreadyApproved = viewer.address ? claim.approved_by.includes(viewer.address) : false;
  const canApprove = open_ && viewer.isApprover && !alreadyApproved && !mine;
  const canReject = open_ && (viewer.isApprover || viewer.isAdmin);
  const reasons = claim.verdict?.reasons ?? [];
  const appeal = claim.appeal ?? sentAppeal;
  const canAppeal = claim.status === "agent_flagged" && Boolean(mine) && !appeal;
  const mock = claim.verdict?.extractor === "mock" || /mock/i.test(String(claim.verdict?.model ?? ""));

  async function toggle() {
    setOpen((o) => !o);
    if (!open && !detail && claim.staff) {
      setLoadingDetail(true);
      try {
        setDetail(await api.get(`/api/claims/${claim.id}`, { auth: true }));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not load details");
      } finally {
        setLoadingDetail(false);
      }
    }
  }

  return (
    <Card id={`claim-${claim.id}`} className="scroll-mt-24 p-4 transition">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{claim.vendor ?? (claim.status === "processing" ? "Reading receipt…" : "Unknown vendor")}</h3>
            <StatusChip claim={claim} threshold={threshold} />
            <RiskChip score={claim.risk_score} />
            <ProvenanceBadge verdict={claim.verdict} />
          </div>
          <p className="mt-0.5 text-sm text-muted">
            {categoryName} · {claim.receipt_date ?? "date unknown"} · filed {new Date(claim.created_at).toLocaleDateString()}
            {claim.staff ? ` · ${claim.staff.member_name ?? claim.staff.member_wallet.slice(0, 4) + "…" + claim.staff.member_wallet.slice(-4)}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className="text-xl font-semibold tabular-nums">{formatUsdc(claim.amount_minor)} USDC</div>
          {open_ ? (
            <div className="text-xs text-muted">
              {claim.approved_by.length} of {threshold} approvals
            </div>
          ) : null}
        </div>
      </div>

      {claim.status === "failed" && claim.failure ? (
        <Notice tone="bad" className="mt-3">
          <strong>{claim.failure.stage === "chain" ? "The on-chain transaction failed." : "This claim could not be processed."}</strong>
          {claim.failure.message ? <span className="mt-0.5 block break-words text-xs text-muted">{claim.failure.message}</span> : null}
          <span className="mt-0.5 block text-xs text-muted">Nothing was paid. The receipt can be filed again.</span>
        </Notice>
      ) : null}

      {reasons.length ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-card2 px-3 py-2">
          <Bot className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex items-center gap-2 text-xs font-medium text-muted">
              Agent reasons {mock ? <Badge tone="warn">simulated extraction</Badge> : null}
            </div>
            <ReasonList reasons={sortReasons(reasons).slice(0, open ? 20 : 2)} />
            {!open && reasons.length > 2 ? <p className="mt-1 text-xs text-muted">+{reasons.length - 2} more</p> : null}
          </div>
        </div>
      ) : null}

      {appeal ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-card2 px-3 py-2">
          <MessageSquareText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="mb-1 text-xs font-medium text-muted">{mine ? "Your appeal" : "Member's appeal"}</div>
            <p className="break-words text-sm">{appeal.note}</p>
          </div>
        </div>
      ) : null}
      {canAppeal ? (
        <AppealForm
          claimId={claim.id}
          onDone={(a) => {
            setSentAppeal(a);
            onAppealed?.();
          }}
        />
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {canApprove ? (
          <Button size="sm" variant="success" onClick={() => onDecide(claim, "approve")} loading={busy}>
            <Check className="size-4" aria-hidden /> Approve
          </Button>
        ) : null}
        {canReject ? (
          <Button size="sm" variant="danger" onClick={() => onDecide(claim, "reject")} disabled={busy}>
            <X className="size-4" aria-hidden /> Reject
          </Button>
        ) : null}
        {open_ && viewer.isApprover && alreadyApproved ? <Badge tone="ok">You approved</Badge> : null}
        {open_ && mine ? <Badge tone="neutral">Your claim: someone else must approve</Badge> : null}
        <div className="ml-auto flex items-center gap-3">
          {claim.tx_pay ? <TxLink sig={claim.tx_pay} label="payout tx" /> : null}
          <button type="button" onClick={toggle} className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
            Details {open ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
          </button>
        </div>
      </div>

      {open_ && claim.claim_pda ? <ApprovalBlink claimId={claim.id} /> : null}

      {open ? (
        <div className="mt-3 space-y-3 border-t border-border pt-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-2">
              <span className="text-muted">Receipt hash</span> <HashChip hash={claim.receipt_hash} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-muted">Verdict hash</span> <HashChip hash={claim.verdict_hash} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-muted">Submit / attest tx</span> <TxLink sig={claim.tx_attest ?? claim.tx_submit} />
            </div>
            {claim.claim_pda ? (
              <div className="flex items-center gap-2">
                <span className="text-muted">Claim account</span> <AddrLink addr={claim.claim_pda} />
              </div>
            ) : null}
          </div>
          {claim.approved_by.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted">Approved by</span>
              {claim.approved_by.map((a) => (
                <AddrLink key={a} addr={a} />
              ))}
            </div>
          ) : null}
          {claim.staff ? (
            loadingDetail ? (
              <p className="text-muted">Loading private details…</p>
            ) : detail ? (
              <div className="space-y-2">
                {detail.claim.note ? (
                  <p>
                    <span className="text-muted">Member note: </span>
                    {detail.claim.note}
                  </p>
                ) : null}
                {detail.receiptUrl ? (
                  <a href={detail.receiptUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline">
                    <FileText className="size-4" aria-hidden /> Open receipt file (link expires in 5 minutes)
                  </a>
                ) : claim.staff.source_url ? (
                  <a href={claim.staff.source_url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                    Open receipt link
                  </a>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted">Sign in as an approver to see the member&apos;s note and receipt file.</p>
            )
          ) : (
            <Notice tone="info" className="text-xs">
              Notes and receipt files are private to the member, approvers and admin.
            </Notice>
          )}
        </div>
      ) : null}
    </Card>
  );
}
