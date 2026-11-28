"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { explorerAddress, explorerTx, shortAddr } from "@/lib/explorer";
import type { ClaimStatus, PublicClaim } from "@/lib/types";
import { Badge, type Tone } from "./ui";

/** Explorer link for a tx signature; with no signature it says the step was simulated (never a fake link). */
export function TxLink({ sig, label, className }: { sig?: string | null; label?: string; className?: string }) {
  if (!sig) {
    return (
      <Badge tone="warn" className={className} title="No on-chain transaction backs this step: it was simulated.">
        simulated
      </Badge>
    );
  }
  return (
    <a
      href={explorerTx(sig)}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("inline-flex items-center gap-1 font-mono text-xs text-primary underline-offset-2 hover:underline", className)}
    >
      {label ?? shortAddr(sig, 6)}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

export function AddrLink({ addr, className, label }: { addr?: string | null; className?: string; label?: string }) {
  if (!addr) return <span className="text-muted">-</span>;
  return (
    <a
      href={explorerAddress(addr)}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("inline-flex items-center gap-1 font-mono text-xs text-primary underline-offset-2 hover:underline", className)}
      title={addr}
    >
      {label ?? shortAddr(addr, 4)}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  );
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked */
        }
      }}
      className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-card2 hover:text-fg", className)}
    >
      {done ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {done ? "Copied" : label}
    </button>
  );
}

export function HashChip({ hash, label }: { hash?: string | null; label?: string }) {
  if (!hash) return <span className="text-muted">-</span>;
  return (
    <span className="inline-flex items-center gap-1">
      {label ? <span className="text-xs text-muted">{label}</span> : null}
      <code className="rounded bg-card2 px-1.5 py-0.5 font-mono text-xs" title={hash}>
        {hash.slice(0, 8)}…{hash.slice(-6)}
      </code>
      <CopyButton text={hash} label="" />
    </span>
  );
}

const STATUS: Record<ClaimStatus, { label: string; tone: Tone }> = {
  processing: { label: "Checking", tone: "info" },
  agent_approved: { label: "Awaiting approvals", tone: "warn" },
  agent_flagged: { label: "Flagged: needs review", tone: "bad" },
  paid: { label: "Paid", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
  failed: { label: "Failed", tone: "neutral" },
};

export function statusLabel(c: Pick<PublicClaim, "status" | "approved_by"> & { failure?: PublicClaim["failure"] }, threshold?: number): string {
  if (c.status === "failed" && c.failure?.stage === "chain") return "Failed on-chain";
  if ((c.status === "agent_approved" || c.status === "agent_flagged") && threshold) {
    return `${STATUS[c.status].label} (${c.approved_by.length}/${threshold})`;
  }
  return STATUS[c.status].label;
}

export function StatusChip({ claim, threshold }: { claim: Pick<PublicClaim, "status" | "approved_by" | "simulated" | "cap_blocked"> & { failure?: PublicClaim["failure"] }; threshold?: number }) {
  // a transaction that failed on a live chain is an error, not "neutral"
  const s = claim.status === "failed" && claim.failure?.stage === "chain" ? { label: "Failed on-chain", tone: "bad" as Tone } : STATUS[claim.status];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={s.tone}>{statusLabel(claim, threshold)}</Badge>
      {claim.cap_blocked && claim.status === "agent_approved" ? (
        <Badge tone="warn" title="The agent approved it, but the club-wide daily auto-pay cap was already used up today.">
          Waiting: daily auto-pay cap reached
        </Badge>
      ) : null}
      {claim.simulated && claim.status !== "failed" ? (
        <Badge tone="warn" title="No on-chain transaction backs this claim: chain steps were simulated.">
          simulated
        </Badge>
      ) : null}
    </span>
  );
}

export function RiskChip({ score }: { score: number | null | undefined }) {
  if (score === null || score === undefined) return null;
  const tone: Tone = score >= 60 ? "bad" : score >= 30 ? "warn" : "ok";
  return <Badge tone={tone} title="Risk score from the deterministic checks (0 = clean, 100 = high risk)">risk {score}</Badge>;
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}
