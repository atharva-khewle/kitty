"use client";

import { Bot, Send, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { ApiError, useApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { AskResponse, PublicClaim } from "@/lib/types";
import { formatUsdc } from "@/lib/usdc";
import { Badge, Button, Card, CardBody, CardHeader, Input } from "./ui";

interface Turn {
  q: string;
  a?: AskResponse;
  error?: string;
}

const SUGGESTIONS = ["What did we spend on food this week?", "What was the biggest claim?", "How much is left for venue?", "How many claims are waiting for approval?"];

/** Jump to a claim row (dashboard / proof page rows have id="claim-<id>") and flash it. */
function jumpToClaim(id: string) {
  const el = document.getElementById(`claim-${id}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("ring-2", "ring-primary");
  setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 2200);
}

/**
 * Ask the treasury: read-only chat over the club's PUBLIC data (budgets, claim vendor/amount/status, deposits).
 * Answers cite the claims they used as chips that scroll to the row. Mock answers (no Anthropic key) are labelled.
 */
export function AskTreasury({ clubId, claims, compact = false }: { clubId: string; claims: PublicClaim[]; compact?: boolean }) {
  const api = useApi();
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const byId = new Map(claims.map((c) => [c.id, c]));

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setQ("");
    setTurns((t) => [...t, { q: text }]);
    try {
      const a = await api.post<AskResponse>(`/api/clubs/${clubId}/ask`, { question: text }, { auth: false });
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a } : x)));
    } catch (e) {
      const msg = e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong";
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: msg } : x)));
    } finally {
      setBusy(false);
      setTimeout(() => endRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden /> Ask the treasury
          </span>
        }
        subtitle={compact ? "Questions about the spend, answered from the public data." : "Read-only. Answers come from budgets, claims and deposits, never from notes or member details."}
      />
      <CardBody className="space-y-3">
        {turns.length === 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTIONS.slice(0, compact ? 3 : 4).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => ask(s)}
                className="rounded-full border border-border bg-card2 px-3 py-1 text-xs text-muted hover:border-primary hover:text-fg"
              >
                {s}
              </button>
            ))}
          </div>
        ) : (
          <div className={cn("space-y-3 overflow-y-auto pr-1", compact ? "max-h-72" : "max-h-96")}>
            {turns.map((t, i) => (
              <div key={i} className="space-y-2">
                <p className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-sm text-primary-fg">{t.q}</p>
                {t.a ? (
                  <div className="flex items-start gap-2">
                    <Bot className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0 space-y-2 rounded-2xl rounded-bl-sm bg-card2 px-3 py-2 text-sm">
                      {t.a.mock ? (
                        <Badge tone="warn" title="No ANTHROPIC_API_KEY on the server: this answer was computed by simple local rules, not by Claude.">
                          simulated answer (no AI key)
                        </Badge>
                      ) : null}
                      <p className="whitespace-pre-wrap">{t.a.answer.replace(/^\[MOCK ANSWER[^\]]*\]\s*/, "")}</p>
                      {t.a.citedClaimIds.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted">Based on</span>
                          {t.a.citedClaimIds.map((id) => {
                            const c = byId.get(id);
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => jumpToClaim(id)}
                                className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-xs hover:border-primary"
                                title="Scroll to this claim"
                              >
                                {c ? `${c.vendor ?? "claim"} · ${formatUsdc(c.amount_minor)}` : id.slice(0, 8)}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : t.error ? (
                  <p className="rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-sm">{t.error}</p>
                ) : (
                  <p className="pulse-soft text-sm text-muted">Reading the ledger…</p>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(q);
          }}
        >
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about spend, budgets, claims…" maxLength={500} aria-label="Question" />
          <Button type="submit" loading={busy} disabled={!q.trim()} aria-label="Ask">
            <Send className="size-4" aria-hidden />
          </Button>
        </form>
        {turns.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {SUGGESTIONS.slice(0, 3).map((s) => (
              <button key={s} type="button" onClick={() => ask(s)} disabled={busy} className="rounded-full border border-border px-2.5 py-0.5 text-[11px] text-muted hover:border-primary hover:text-fg disabled:opacity-50">
                {s}
              </button>
            ))}
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
