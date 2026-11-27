"use client";

import { Bot, CalendarDays, Camera, FileWarning, Info, Link2, ScanEye, ShieldAlert, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import { provenanceInfo } from "@/lib/provenance";
import type { BudgetView, ClubDetail, Verdict } from "@/lib/types";
import { formatUsdc } from "@/lib/usdc";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice, Progress } from "./ui";

// ───────────────────────── AI-forged receipt shield ─────────────────────────

/** "AI-generated image (C2PA: ...)" / "Edited with ..." / "Camera photo ✓", with a short explainer. */
export function ProvenanceBadge({ verdict, withExplainer = false }: { verdict: Verdict | null | undefined; withExplainer?: boolean }) {
  const [open, setOpen] = useState(false);
  const info = provenanceInfo(verdict);
  if (!info) return null;
  const Icon = info.kind === "ai" ? ShieldAlert : info.kind === "edited" ? FileWarning : info.kind === "camera" ? Camera : ScanEye;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-1">
        <Badge tone={info.tone} title={info.explain}>
          <Icon className="size-3" aria-hidden /> {info.label}
        </Badge>
        {withExplainer ? (
          <button type="button" onClick={() => setOpen((o) => !o)} aria-label="What is this?" aria-expanded={open} className="rounded-full p-0.5 text-muted hover:text-fg">
            <Info className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </span>
      {withExplainer && open ? <span className="max-w-md text-xs text-muted">{info.explain}</span> : null}
    </span>
  );
}

// ───────────────────────── budget burn-down ─────────────────────────

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export function BurnDown({ budget }: { budget: BudgetView }) {
  const usdPerDay = formatUsdc(budget.spendPerDayMinor);
  let tone: "ok" | "warn" | "bad" | "neutral";
  let chip: string;
  let text: string;
  switch (budget.pace) {
    case "no_spend":
      tone = "neutral";
      chip = "no spend yet";
      text = "Nothing paid from this budget in the current period.";
      break;
    case "exhausted":
      tone = "bad";
      chip = "used up";
      text = "The budget is fully used. Further claims in this category can't be paid until it resets or is raised.";
      break;
    case "on_track":
      tone = "ok";
      chip = "on track";
      text = budget.periodEndMs
        ? `About ${usdPerDay} USDC/day this period. At that pace it lasts past the period end (${fmtDate(budget.periodEndMs)}).`
        : `About ${usdPerDay} USDC/day. At that pace it lasts more than 90 days.`;
      break;
    default: {
      tone = "warn";
      chip = "at risk";
      const early = budget.periodEndMs && budget.projectedExhaustionMs ? Math.max(1, Math.round((budget.periodEndMs - budget.projectedExhaustionMs) / 86_400_000)) : null;
      text = `About ${usdPerDay} USDC/day. At that pace it runs out around ${fmtDate(budget.projectedExhaustionMs!)}${early ? `, ${early} day${early === 1 ? "" : "s"} before the period resets` : ""}.`;
    }
  }
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
      <Badge tone={tone}>{chip}</Badge>
      <span>{text}</span>
    </p>
  );
}

// ───────────────────────── agent trust score ─────────────────────────

const REASON_HUMAN: Record<string, string> = {
  BLOCKED_KEYWORD: "blocked item",
  DATE_TOO_OLD: "receipt too old",
  ARITHMETIC_MISMATCH: "arithmetic mismatch",
  AMOUNT_EXCEEDS_RECEIPT: "amount above receipt",
  AI_GENERATED_IMAGE: "AI-generated image",
  EDITING_SOFTWARE: "edited image",
  DUPLICATE_RECEIPT_HASH: "duplicate receipt",
  DUPLICATE_FINGERPRINT: "duplicate receipt",
  ABOVE_AUTO_PAY_LIMIT: "above auto-pay limit",
};

function jump(id: string) {
  const el = document.getElementById(`claim-${id}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("ring-2", "ring-primary");
  setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 2200);
}

export function TrustCard({ trust }: { trust: ClubDetail["trust"] }) {
  const pct = trust.agreementPct;
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Bot className="size-4 text-primary" aria-hidden /> Agent trust score
          </span>
        }
        subtitle="How often your approvers end up agreeing with the AI agent."
      />
      <CardBody className="space-y-4">
        {pct === null ? (
          <p className="text-sm text-muted">No claim has been decided by a person yet. Once approvers pay or reject claims, agreement shows here.</p>
        ) : (
          <>
            <div className="flex items-end gap-4">
              <div>
                <div className="text-4xl font-semibold tabular-nums tracking-tight">{pct}%</div>
                <div className="text-xs text-muted">agreement</div>
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <Progress value={pct} max={100} tone={pct >= 80 ? "ok" : pct >= 60 ? "primary" : "warn"} />
                <p className="text-xs text-muted">
                  {trust.agreed} of {trust.decided} human-decided claims matched the agent (agent approve then Paid, or agent flag then Rejected).
                </p>
              </div>
            </div>
          </>
        )}
        <p className="text-xs text-muted">{trust.autoPaid} claim{trust.autoPaid === 1 ? " was" : "s were"} paid automatically with no human involved; they are not counted.</p>
        {trust.overrides.length ? (
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Where humans overruled the agent</p>
            <ul className="space-y-1.5">
              {trust.overrides.map((o) => (
                <li key={o.claimId}>
                  <button type="button" onClick={() => jump(o.claimId)} className="flex w-full items-start justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left text-sm hover:border-primary">
                    <span className="min-w-0">
                      <span className="font-medium">{o.vendor ?? "Unknown vendor"}</span>
                      <span className="ml-2 tabular-nums text-muted">{formatUsdc(o.amountMinor)} USDC</span>
                      <span className="block text-xs text-muted">
                        {o.agent === "flag" ? "Agent flagged" : "Agent approved"}
                        {o.topReason ? ` (${REASON_HUMAN[o.topReason] ?? o.topReason.toLowerCase().replace(/_/g, " ")})` : ""}, humans {o.human === "paid" ? "paid it" : "rejected it"}
                      </span>
                    </span>
                    <Badge tone={o.human === "paid" ? "warn" : "info"}>{o.human === "paid" ? "agent too strict" : "agent too lenient"}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}

// ───────────────────────── cost per attendee ─────────────────────────

export function CostPerAttendee({ detail }: { detail: ClubDetail }) {
  const ev = detail.club.event;
  if (!ev?.stats) return null;
  const s = ev.stats;
  const paid = detail.claims.filter((c) => c.status === "paid");
  const totalPaid = paid.reduce((a, c) => a + c.amount_minor, 0);
  const cats = new Map(detail.club.policy.categories.map((c) => [c.id, c.name]));
  const byCat = new Map<number, number>();
  for (const c of paid) byCat.set(c.category_id, (byCat.get(c.category_id) ?? 0) + c.amount_minor);
  const per = (minor: number) => (s.attendees > 0 ? formatUsdc(minor / s.attendees) : "n/a");
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Users className="size-4 text-primary" aria-hidden /> Cost per attendee
          </span>
        }
        subtitle={s.eventName}
        action={
          s.source === "mock" ? (
            <Badge tone="warn" title="No Firecrawl key: these numbers are simulated by the agent's mock, not read from the page.">
              mock: simulated numbers
            </Badge>
          ) : (
            <Badge tone="ok">source: Firecrawl</Badge>
          )
        }
      />
      <CardBody className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">Attendees</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{s.attendees}</div>
            {s.registered ? <div className="text-xs text-muted">{s.registered} registered</div> : null}
          </div>
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-muted">Spend per attendee</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{per(totalPaid)}</div>
            <div className="text-xs text-muted">USDC, all paid claims ({formatUsdc(totalPaid)} total)</div>
          </div>
        </div>
        {byCat.size ? (
          <ul className="space-y-1 text-sm">
            {[...byCat.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([id, minor]) => (
                <li key={id} className="flex justify-between gap-3">
                  <span>{cats.get(id) ?? `Category ${id}`}</span>
                  <span className="tabular-nums text-muted">
                    {per(minor)} <span className="text-xs">/ attendee</span>
                  </span>
                </li>
              ))}
          </ul>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
          {s.date ? (
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3" aria-hidden /> {s.date}
            </span>
          ) : null}
          {s.city ? <span>{s.city}</span> : null}
          {s.host ? <span>hosted by {s.host}</span> : null}
          <a href={ev.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <Link2 className="size-3" aria-hidden /> event page
          </a>
          {ev.fetchedAt ? <span>read {new Date(ev.fetchedAt).toLocaleDateString()}</span> : null}
        </p>
      </CardBody>
    </Card>
  );
}

/** Admin: link the club to an event page (Luma / Eventbrite / Devfolio). Re-saving re-reads the numbers. */
export function EventLinkForm({ clubId, currentUrl, onSaved }: { clubId: string; currentUrl: string | null; onSaved: () => void }) {
  const api = useApi();
  const [url, setUrl] = useState(currentUrl ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/clubs/${clubId}/event`, { url: next });
      toast.success(next ? "Event linked: numbers updated" : "Event unlinked");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that page");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Event page" subtitle="Link a Luma, Eventbrite or Devfolio page to show spend per attendee." />
      <CardBody className="space-y-3">
        <Field label="Event page URL">
          <Input type="url" inputMode="url" placeholder="https://lu.ma/your-event" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        {error ? <Notice tone="bad">{error}</Notice> : null}
        <div className={cn("flex gap-2")}>
          <Button className="flex-1" onClick={() => save(url.trim())} loading={busy} disabled={!url.trim()}>
            {currentUrl ? "Re-read page" : "Link event"}
          </Button>
          {currentUrl ? (
            <Button variant="ghost" onClick={() => save("")} disabled={busy}>
              Unlink
            </Button>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}


