"use client";

import { ArrowRight, Bot, FileCheck2, Landmark, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { Button, Card, CardBody, Skeleton } from "@/components/ui";
import { useAppConfig, useStats } from "@/lib/api";
import { formatUsdc } from "@/lib/usdc";

function Counter({ label, value, sub }: { label: string; value: string | null; sub?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-5 py-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{value ?? <Skeleton className="mt-1 h-8 w-20" />}</div>
      {sub ? <div className="mt-0.5 text-xs text-muted">{sub}</div> : null}
    </div>
  );
}

const steps = [
  { icon: Users, title: "Members file a receipt", body: "Snap a photo, drop a PDF or paste a link. Under 30 seconds, no crypto knowledge needed." },
  { icon: Bot, title: "An AI agent checks it", body: "It reads the receipt and runs deterministic checks: arithmetic, dates, duplicates, budgets, blocked items. The AI never decides alone." },
  { icon: Landmark, title: "Solana enforces the rules", body: "Small clean claims are paid in USDC instantly. Bigger or flagged ones need M-of-N approver signatures on-chain." },
  { icon: FileCheck2, title: "Sponsors audit everything", body: "A public proof-of-spend page shows every payout, with a receipt hash and a verdict hash you can verify yourself." },
];

export default function Landing() {
  const stats = useStats();
  const cfg = useAppConfig();
  const demoId = stats?.featuredClubId ?? cfg?.demoClubId ?? null;

  return (
    <div className="space-y-16">
      <section className="hero-glow -mx-4 rounded-3xl px-4 py-14 text-center sm:py-20">
        <p className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted">
          <ShieldCheck className="size-3.5 text-ok" aria-hidden /> For student clubs, Superteam chapters, build stations and small DAOs
        </p>
        <h1 className="mx-auto max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
          Club money, checked by AI, <span className="text-primary">enforced by Solana</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-muted">
          Sponsors fund a vault. Members file receipts. An agent checks each one and small claims pay out instantly in USDC. Everything else needs real approvers, and every
          payout is publicly auditable.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/clubs/new">
            <Button size="lg">
              Create a club <ArrowRight className="size-4" aria-hidden />
            </Button>
          </Link>
          {demoId ? (
            <Link href={`/c/${demoId}/proof`}>
              <Button size="lg" variant="secondary">
                See a live proof-of-spend page
              </Button>
            </Link>
          ) : (
            <Button size="lg" variant="secondary" disabled>
              See a live proof-of-spend page
            </Button>
          )}
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Counter label="Clubs" value={stats ? String(stats.clubs) : null} />
        <Counter label="Claims filed" value={stats ? String(stats.claims) : null} />
        <Counter label="USDC paid out" value={stats ? formatUsdc(stats.paidMinor) : null} sub={stats ? `${stats.paidCount} payouts` : undefined} />
        <Counter label="Risky claims caught" value={stats ? String(stats.flaggedCount) : null} sub="flagged for a human" />
      </section>

      <section className="grid gap-8 lg:grid-cols-2 lg:items-center">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">The problem every club treasurer knows</h2>
          <div className="mt-4 space-y-3 text-muted">
            <p>
              Asha buys snacks for the Saturday workshop and pays out of pocket. She sends a blurry photo to the club WhatsApp group. The treasurer is in exams. Three weeks later
              someone asks &quot;did Asha get paid?&quot; and nobody knows.
            </p>
            <p>
              Meanwhile the sponsor who funded the chapter asks where the money went. The answer is a spreadsheet nobody trusts, and a receipt folder with duplicates, edited
              totals and the occasional beer.
            </p>
            <p className="font-medium text-fg">
              Kitty replaces that with a vault the rules can&apos;t be talked out of, an agent that reads every receipt, and a public page that proves where each dollar went.
            </p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {steps.map((s, i) => (
            <Card key={s.title}>
              <CardBody className="pt-5">
                <div className="mb-3 flex items-center gap-2">
                  <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary">
                    <s.icon className="size-4" aria-hidden />
                  </span>
                  <span className="text-xs font-medium text-muted">Step {i + 1}</span>
                </div>
                <h3 className="font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted">{s.body}</p>
              </CardBody>
            </Card>
          ))}
        </div>
      </section>

      <section className="rounded-3xl border border-border bg-card px-6 py-8">
        <h2 className="text-xl font-semibold tracking-tight">What the AI can and can&apos;t do</h2>
        <ul className="mt-3 grid gap-2 text-sm text-muted sm:grid-cols-2">
          <li>The AI only reads the receipt. The decision comes from deterministic code over the extracted fields.</li>
          <li>The agent key can attest and relay. It can never send money anywhere except the payout address the admin fixed for that member.</li>
          <li>Auto-pay needs: agent approve, amount under the limit, budget room, club not paused. All enforced by the on-chain program.</li>
          <li>The same receipt can&apos;t be filed twice, even in another club: a keyed fingerprint is recorded on-chain.</li>
        </ul>
      </section>
    </div>
  );
}
