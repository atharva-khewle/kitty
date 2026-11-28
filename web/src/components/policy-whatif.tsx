"use client";

import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { ApiError, useApi } from "@/lib/api";
import type { PolicyJson } from "@/lib/types";
import { formatUsdc, parseUsdc } from "@/lib/usdc";
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, Notice } from "./ui";

interface SimOutcome {
  decision: "approve" | "flag";
  riskScore: number;
  route: "auto_pay" | "needs_approval" | "flagged" | "rejected";
  reasonCodes: string[];
}
interface SimClaim {
  id: string;
  vendor: string;
  amountMinor: number;
  categoryId: number;
  before: SimOutcome;
  after: SimOutcome;
  changed: boolean;
  transition: string;
  reasonsAdded: string[];
  reasonsRemoved: string[];
}
interface Bucket {
  count: number;
  minor: number;
}
interface SimResponse {
  claims: SimClaim[];
  totals: {
    claims: number;
    skipped: number;
    changed: Bucket;
    autoPaidBefore: Bucket;
    autoPaidAfter: Bucket;
    autoPaidDeltaMinor: number;
    flaggedBefore: Bucket;
    flaggedAfter: Bucket;
  };
  approximations: string[];
  note: string;
}

const ROUTE: Record<SimOutcome["route"], string> = { auto_pay: "auto-pay", needs_approval: "needs approval", flagged: "flagged", rejected: "rejected" };

/** "What if?": replay the deterministic rules over past claims under a proposed policy. Nothing is saved or signed. */
export function PolicyWhatIf({ clubId, policy }: { clubId: string; policy: PolicyJson }) {
  const api = useApi();
  const [limit, setLimit] = useState("");
  const [keywords, setKeywords] = useState("");
  const [days, setDays] = useState("");
  const [caps, setCaps] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<SimResponse | null>(null);

  async function run() {
    setError(null);
    const body: Record<string, unknown> = {};
    if (limit.trim()) {
      const m = limit.trim() === "0" ? 0 : parseUsdc(limit);
      if (m === null) return setError("Auto-pay limit must be an amount like 10 or 12.50.");
      body.autoPayLimitMinor = m;
    }
    if (keywords.trim()) body.blockedKeywords = [...(policy.blockedKeywords ?? []), ...keywords.split(",")].map((k) => k.trim()).filter(Boolean);
    if (days.trim()) body.dateWindowDays = Number(days);
    const cats = Object.entries(caps)
      .filter(([, v]) => v.trim())
      .map(([id, v]) => ({ id: Number(id), capMinor: parseUsdc(v) }));
    if (cats.some((c) => c.capMinor === null)) return setError("Category caps must be amounts like 200.");
    if (cats.length) body.categories = cats;
    if (!Object.keys(body).length) return setError("Change at least one field to see what would happen.");
    setBusy(true);
    try {
      setRes(await api.post<SimResponse>(`/api/clubs/${clubId}/policy/simulate`, body));
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Simulation failed");
    } finally {
      setBusy(false);
    }
  }

  const changed = res?.claims.filter((c) => c.changed) ?? [];
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <FlaskConical className="size-4 text-primary" aria-hidden /> What if?
          </span>
        }
        subtitle="Replays the deterministic rules over past claims; the AI extraction is not re-run."
      />
      <CardBody className="space-y-3">
        <p className="text-xs text-muted">Leave a field empty to keep it as it is. Nothing is saved or signed.</p>
        <Field label="Auto-pay limit (USDC)" hint={`Today ${formatUsdc(policy.autoPayLimitMinor)}`}>
          <Input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={formatUsdc(policy.autoPayLimitMinor)} />
        </Field>
        <Field label="Add blocked keywords" hint={`Today: ${(policy.blockedKeywords ?? []).join(", ") || "none"}`}>
          <Input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="e.g. taxi, cigarettes" />
        </Field>
        <Field label="Receipt age window (days)" hint={`Today ${policy.dateWindowDays ?? 60}`}>
          <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {policy.categories.map((c) => (
            <Field key={c.id} label={`${c.name} cap (USDC)`} hint={`Today ${formatUsdc(c.capMinor)}`}>
              <Input inputMode="decimal" value={caps[c.id] ?? ""} onChange={(e) => setCaps((cur) => ({ ...cur, [c.id]: e.target.value }))} />
            </Field>
          ))}
        </div>
        <Button className="w-full" onClick={run} loading={busy}>
          Simulate
        </Button>
        {error ? <Notice tone="bad">{error}</Notice> : null}
        {res ? (
          <div className="space-y-2 text-sm">
            <p>
              <strong>{res.totals.changed.count}</strong> of {res.totals.claims} past claims ({formatUsdc(res.totals.changed.minor)} USDC) would have gone differently. Auto-paid:{" "}
              {formatUsdc(res.totals.autoPaidBefore.minor)} to {formatUsdc(res.totals.autoPaidAfter.minor)} USDC (
              {res.totals.autoPaidDeltaMinor >= 0 ? "+" : "-"}
              {formatUsdc(Math.abs(res.totals.autoPaidDeltaMinor))}).
            </p>
            {changed.length ? (
              <ul className="space-y-1">
                {changed.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-card2 px-3 py-2">
                    <span className="font-medium">{c.vendor || "Unknown vendor"}</span>
                    <span className="text-muted">{formatUsdc(c.amountMinor)} USDC</span>
                    <Badge tone="neutral">{ROUTE[c.before.route]}</Badge>
                    <span aria-hidden>→</span>
                    <Badge tone={c.after.route === "auto_pay" ? "ok" : "warn"}>{ROUTE[c.after.route]}</Badge>
                    {c.reasonsAdded.length ? <span className="text-xs text-muted">+ {c.reasonsAdded.join(", ")}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">No past claim would change.</p>
            )}
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">How exact is this?</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {res.approximations.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </details>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
