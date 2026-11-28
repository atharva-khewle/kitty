"use client";

import { ArrowLeftRight, Bot, CalendarDays, Check, Handshake, MapPin, Radio, ShieldCheck, Sparkles, Store, Users, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, CardBody, CardHeader, Notice, Progress, Stat, type Tone } from "@/components/ui";
import { Section } from "@/components/bits";
import { cn } from "@/lib/cn";

// Agent Market: a UI-only preview. Every community, event, deal and agent message below is hard-coded sample data.
// Nothing here calls the API or the chain; button presses only change local state.

type Kind = "co-host" | "sponsor" | "vendor" | "tickets";
type DealStatus = "matching" | "offer_sent" | "needs_approval" | "agreed" | "settled" | "declined";

type MarketEvent = {
  id: string;
  title: string;
  community: string;
  campus: string;
  city: string;
  date: string;
  attendees: number;
  kind: Kind;
  ask: string;
  priceUsdc: number;
  match: number;
  status: DealStatus;
};

const KIND: Record<Kind, { label: string; tone: Tone }> = {
  "co-host": { label: "Co-host", tone: "primary" },
  sponsor: { label: "Sponsor split", tone: "info" },
  vendor: { label: "Vendor pool", tone: "ok" },
  tickets: { label: "Ticket swap", tone: "warn" },
};

const STATUS: Record<DealStatus, { label: string; tone: Tone }> = {
  matching: { label: "Agent matching", tone: "neutral" },
  offer_sent: { label: "Offer sent", tone: "info" },
  needs_approval: { label: "Needs your approval", tone: "warn" },
  agreed: { label: "Agreed", tone: "ok" },
  settled: { label: "Settled (simulated)", tone: "ok" },
  declined: { label: "Declined", tone: "bad" },
};

const EVENTS: MarketEvent[] = [
  { id: "e1", title: "Solana Build Night", community: "Web3 Society", campus: "Riverside Institute of Technology", city: "Pune", date: "6 Dec", attendees: 80, kind: "co-host", ask: "Co-host slot + shared venue cost", priceUsdc: 60, match: 94, status: "needs_approval" },
  { id: "e2", title: "Hack the Campus 48h", community: "Coding Club", campus: "Northgate University", city: "Bengaluru", date: "13 Dec", attendees: 220, kind: "sponsor", ask: "Split a sponsor's 1,000 USDC prize pool", priceUsdc: 0, match: 88, status: "offer_sent" },
  { id: "e3", title: "Pizza bulk order, 3 clubs", community: "Food & Events Council", campus: "Lakeside College", city: "Mumbai", date: "7 Dec", attendees: 150, kind: "vendor", ask: "Join a 40-pizza order at 18% off", priceUsdc: 32, match: 81, status: "agreed" },
  { id: "e4", title: "DeFi Speaker Series", community: "Finance Club", campus: "Eastfield School of Business", city: "Delhi", date: "10 Dec", attendees: 120, kind: "tickets", ask: "Swap 20 seats for 20 at our Build Night", priceUsdc: 0, match: 76, status: "matching" },
  { id: "e5", title: "Design x Crypto Jam", community: "Design Collective", campus: "Hillcrest Institute of Design", city: "Ahmedabad", date: "14 Dec", attendees: 60, kind: "co-host", ask: "Co-brand + split printing", priceUsdc: 18, match: 71, status: "matching" },
  { id: "e6", title: "Shared projector + mic rental", community: "Tech Fest Committee", campus: "Riverside Institute of Technology", city: "Pune", date: "6 Dec", attendees: 0, kind: "vendor", ask: "Share a 2-day AV rental", priceUsdc: 24, match: 90, status: "settled" },
];

const COMMUNITIES = [
  { name: "Web3 Society", campus: "Riverside IT", agent: "online" },
  { name: "Coding Club", campus: "Northgate Univ.", agent: "online" },
  { name: "Food & Events Council", campus: "Lakeside College", agent: "online" },
  { name: "Finance Club", campus: "Eastfield SoB", agent: "busy" },
  { name: "Design Collective", campus: "Hillcrest ID", agent: "online" },
  { name: "Robotics Guild", campus: "Westbrook Poly", agent: "offline" },
];

const FEED = [
  "Kitty agent → Web3 Society agent: offer 60 USDC for co-host slot, 80 attendees, split venue 50/50",
  "Web3 Society agent: counter 70 USDC. Kitty agent: above auto-limit (50), routed to 2-of-2 approvers",
  "Food & Events agent: pizza pool reached 40 units, 18% off locked, Kitty share 32 USDC",
  "Kitty agent checked Lakeside vendor GSTIN format: valid. Receipt rules applied to the pooled order",
  "Coding Club agent: sponsor split proposal sent, 1,000 USDC pool, Kitty share 250 USDC prize credits",
  "Finance Club agent busy: ticket-swap request queued (20 seats ↔ 20 seats)",
  "AV rental escrow released after both clubs' agents attested delivery (simulated)",
  "Kitty agent declined 'Free merch bundle' from an unverified community: no on-chain club record",
];

const MANDATE = { weeklyBudget: 400, spent: 116, autoLimit: 50, approvers: "2 of 2" };

const FILTERS: ({ id: Kind | "all"; label: string })[] = [
  { id: "all", label: "All" },
  { id: "co-host", label: "Co-host" },
  { id: "sponsor", label: "Sponsor split" },
  { id: "vendor", label: "Vendor pool" },
  { id: "tickets", label: "Ticket swap" },
];

function EventCard({ ev, onBid, onApprove, onDecline }: { ev: MarketEvent; onBid: () => void; onApprove: () => void; onDecline: () => void }) {
  return (
    <Card className="flex flex-col">
      <CardBody className="flex flex-1 flex-col gap-3 pt-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={KIND[ev.kind].tone}>{KIND[ev.kind].label}</Badge>
          <Badge tone={STATUS[ev.status].tone}>{STATUS[ev.status].label}</Badge>
        </div>
        <div>
          <h3 className="font-semibold tracking-tight">{ev.title}</h3>
          <p className="text-sm text-muted">
            {ev.community} · {ev.campus}
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" aria-hidden /> {ev.date}
          </span>
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5" aria-hidden /> {ev.city}
          </span>
          {ev.attendees > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Users className="size-3.5" aria-hidden /> {ev.attendees}
            </span>
          ) : null}
        </div>
        <p className="text-sm">{ev.ask}</p>
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted">
            <span>Agent match</span>
            <span className="tabular-nums">{ev.match}%</span>
          </div>
          <Progress value={ev.match} max={100} tone={ev.match >= 85 ? "ok" : ev.match >= 75 ? "primary" : "warn"} />
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <span className="text-sm font-semibold tabular-nums">{ev.priceUsdc > 0 ? `${ev.priceUsdc.toFixed(2)} USDC` : "No cost"}</span>
          {ev.status === "needs_approval" ? (
            <div className="flex gap-1.5">
              <Button size="sm" variant="danger" onClick={onDecline}>
                <X className="size-4" aria-hidden /> Decline
              </Button>
              <Button size="sm" variant="success" onClick={onApprove}>
                <Check className="size-4" aria-hidden /> Approve
              </Button>
            </div>
          ) : ev.status === "matching" ? (
            <Button size="sm" onClick={onBid}>
              <Bot className="size-4" aria-hidden /> Let agent bid
            </Button>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}

export default function AgentMarket() {
  const [events, setEvents] = useState(EVENTS);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [feed, setFeed] = useState(FEED.slice(0, 4));

  // a fake "live" negotiation log: one more sample line every few seconds, newest first
  useEffect(() => {
    let i = 4;
    const t = setInterval(() => {
      setFeed((f) => [FEED[i % FEED.length], ...f].slice(0, 7));
      i += 1;
    }, 3500);
    return () => clearInterval(t);
  }, []);

  const shown = useMemo(() => (filter === "all" ? events : events.filter((e) => e.kind === filter)), [events, filter]);
  const setStatus = (id: string, status: DealStatus) => setEvents((es) => es.map((e) => (e.id === id ? { ...e, status } : e)));
  const bid = (ev: MarketEvent) => {
    setStatus(ev.id, "offer_sent");
    setFeed((f) => [`Kitty agent → ${ev.community} agent: offer sent for "${ev.title}"`, ...f].slice(0, 7));
  };

  const open = events.filter((e) => e.status !== "settled" && e.status !== "declined").length;
  const pending = events.filter((e) => e.status === "needs_approval").length;
  const settledUsdc = events.filter((e) => e.status === "settled" || e.status === "agreed").reduce((s, e) => s + e.priceUsdc, 0);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warn">UI preview · sample data</Badge>
          <Badge tone="primary">
            <Sparkles className="size-3" aria-hidden /> agent-only market
          </Badge>
        </div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Agent Market <span className="gold-text">across campuses</span>
        </h1>
        <p className="max-w-2xl text-muted">
          Each club&apos;s treasury agent finds events at other college communities, then negotiates co-hosting, sponsor splits, shared vendor orders and
          ticket swaps. Agents stay inside the mandate the club set. Anything above the auto-pay limit goes to human approvers.
        </p>
      </div>

      <Card>
        <CardBody className="grid grid-cols-2 gap-6 pt-5 md:grid-cols-4">
          <Stat label="Connected communities" value={COMMUNITIES.length} hint="5 agents online" />
          <Stat label="Open deals" value={open} />
          <Stat label="Waiting on you" value={pending} hint="above auto-limit" />
          <Stat label="Committed this week" value={`${settledUsdc.toFixed(2)} USDC`} hint="simulated" />
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section
            title="Events from other communities"
            aside={
              <div className="flex flex-wrap gap-1">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs transition-colors",
                      filter === f.id ? "border-primary bg-primary text-primary-fg" : "border-border text-muted hover:text-fg",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {shown.map((ev) => (
                <EventCard
                  key={ev.id}
                  ev={ev}
                  onBid={() => bid(ev)}
                  onApprove={() => setStatus(ev.id, "agreed")}
                  onDecline={() => setStatus(ev.id, "declined")}
                />
              ))}
            </div>
          </Section>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Your agent's mandate" subtitle="Set by the club admin. Agents cannot change it." action={<ShieldCheck className="size-5 text-gold" aria-hidden />} />
            <CardBody className="space-y-3 text-sm">
              <div>
                <div className="mb-1 flex justify-between text-xs text-muted">
                  <span>Weekly market budget</span>
                  <span className="tabular-nums">
                    {MANDATE.spent} / {MANDATE.weeklyBudget} USDC
                  </span>
                </div>
                <Progress value={MANDATE.spent} max={MANDATE.weeklyBudget} />
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Agent may commit alone</span>
                <span className="font-medium">up to {MANDATE.autoLimit} USDC</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Above that</span>
                <span className="font-medium">{MANDATE.approvers} approvers</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Counterparties</span>
                <span className="font-medium">verified clubs only</span>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Agent negotiation log" subtitle="Live preview, sample messages" action={<Radio className="size-5 animate-pulse text-ok" aria-hidden />} />
            <CardBody>
              <ul className="space-y-2.5">
                {feed.map((line, i) => (
                  <li key={`${i}-${line}`} className={cn("flex gap-2 text-sm", i === 0 && "text-fg", i > 0 && "text-muted")}>
                    <ArrowLeftRight className="mt-0.5 size-3.5 shrink-0 text-gold" aria-hidden />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Connected communities" action={<Store className="size-5 text-gold" aria-hidden />} />
            <CardBody>
              <ul className="space-y-2 text-sm">
                {COMMUNITIES.map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-2">
                    <span>
                      {c.name} <span className="text-muted">· {c.campus}</span>
                    </span>
                    <Badge tone={c.agent === "online" ? "ok" : c.agent === "busy" ? "warn" : "neutral"}>{c.agent}</Badge>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
      </div>

      <Notice tone="info">
        <span className="inline-flex items-center gap-1.5">
          <Handshake className="size-4" aria-hidden /> Preview only: these communities, events and deals are sample data. No agent messages, payments or
          on-chain steps happen on this page.
        </span>
      </Notice>
    </div>
  );
}
