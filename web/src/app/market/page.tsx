"use client";

import { Bot, CalendarDays, Check, ExternalLink, MapPin, Plus, ShieldCheck, Store, Users, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Section } from "@/components/bits";
import { Badge, Button, Card, CardBody, CardHeader, Notice, Stat, type Tone } from "@/components/ui";
import { useApi } from "@/lib/api";
import { explorerTx } from "@/lib/explorer";
import { settleDealOnchain } from "@/lib/market-settle";
import { useKittyWallet } from "@/lib/wallet/context";

// Agent Market: real listings from the database. When an event is listed, every other club's treasury agent scores it
// (Gemini), code enforces that club's mandate, and each bid is recorded on-chain as an SPL Memo signed by the agent key.

type Scope = "normal" | "multi_college" | "national";
type SlotKind = "co_host" | "sponsor" | "vendor" | "tickets";
type BidStatus = "auto_committed" | "needs_approval" | "approved" | "declined";

interface Slot {
  kind: SlotKind;
  price_minor: number;
  note: string;
}
interface MarketEvent {
  id: string;
  club_id: string;
  title: string;
  description: string;
  starts_on: string;
  city: string;
  scope: Scope;
  tags: string[];
  slots: Slot[];
  attendees: number | null;
  created_at: string;
}
interface Bid {
  id: string;
  event_id: string;
  bidder_club_id: string;
  slot_kind: SlotKind;
  amount_minor: number;
  score: number;
  reasoning: string;
  status: BidStatus;
  memo_tx: string | null;
  settle_tx: string | null;
  created_at: string;
}
interface Mandate {
  club_id: string;
  weekly_budget_minor: number;
  auto_limit_minor: number;
  interest_tags: string[];
  cities: string[];
  scopes: Scope[];
  active: boolean;
}
interface ClubLite {
  id: string;
  name: string;
  admin_wallet: string;
  approvers: string[];
  pda: string | null;
  mint: string | null;
}
interface MarketData {
  events: MarketEvent[];
  bids: Bid[];
  mandates: Mandate[];
  clubs: ClubLite[];
}

const SCOPE: Record<Scope, { label: string; tone: Tone }> = {
  normal: { label: "Normal", tone: "neutral" },
  multi_college: { label: "Multi-college", tone: "primary" },
  national: { label: "National", tone: "info" },
};
const SLOT: Record<SlotKind, string> = { co_host: "Co-host", sponsor: "Sponsor slot", vendor: "Vendor pool", tickets: "Ticket swap" };
const BID: Record<BidStatus, { label: string; tone: Tone }> = {
  auto_committed: { label: "Committed by agent", tone: "ok" },
  needs_approval: { label: "Needs approval", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  declined: { label: "Declined", tone: "bad" },
};

const usd = (minor: number) => (minor / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const splitList = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

function EventCard({ ev, host, bids, clubs, myClubIds, onDecide, onSettle }: { ev: MarketEvent; host?: ClubLite; bids: Bid[]; clubs: Map<string, ClubLite>; myClubIds: Set<string>; onDecide: (b: Bid, approve: boolean) => void; onSettle: (b: Bid) => void }) {
  return (
    <Card className="flex flex-col">
      <CardBody className="flex flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={SCOPE[ev.scope].tone}>{SCOPE[ev.scope].label}</Badge>
          {ev.tags.map((t) => (
            <Badge key={t}>#{t}</Badge>
          ))}
        </div>
        <div>
          <h3 className="text-base font-semibold leading-snug">{ev.title}</h3>
          <p className="text-sm text-muted">{host?.name ?? "Unknown club"}</p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" aria-hidden />
            {ev.starts_on}
          </span>
          {ev.city ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {ev.city}
            </span>
          ) : null}
          {ev.attendees ? (
            <span className="inline-flex items-center gap-1">
              <Users className="size-3.5" aria-hidden />
              {ev.attendees}
            </span>
          ) : null}
        </div>
        {ev.description ? <p className="text-sm">{ev.description}</p> : null}
        <div className="space-y-1">
          {ev.slots.map((s) => (
            <div key={s.kind} className="flex items-center justify-between rounded-lg bg-card2 px-3 py-1.5 text-sm">
              <span>
                {SLOT[s.kind]}
                {s.note ? <span className="text-muted"> · {s.note}</span> : null}
              </span>
              <span className="font-medium">{usd(s.price_minor)} USDC</span>
            </div>
          ))}
        </div>
        <div className="mt-auto space-y-2 border-t border-border pt-3">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Agent bids ({bids.length})</div>
          {bids.length === 0 ? <p className="text-xs text-muted">No agent has bid yet. Agents only bid when the event fits their club&apos;s mandate.</p> : null}
          {bids.map((b) => (
            <div key={b.id} className="space-y-1 rounded-lg border border-border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Bot className="size-3.5 text-primary" aria-hidden />
                  {clubs.get(b.bidder_club_id)?.name ?? "Club"} · {SLOT[b.slot_kind]}
                </span>
                <span className="font-medium">{usd(b.amount_minor)} USDC</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={BID[b.status].tone}>{BID[b.status].label}</Badge>
                <Badge>fit {b.score}/100</Badge>
                {b.memo_tx ? (
                  <a href={explorerTx(b.memo_tx)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    on-chain memo <ExternalLink className="size-3" aria-hidden />
                  </a>
                ) : null}
                {b.settle_tx ? (
                  <a href={explorerTx(b.settle_tx)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-ok hover:underline">
                    USDC settled on-chain <ExternalLink className="size-3" aria-hidden />
                  </a>
                ) : null}
              </div>
              {b.reasoning ? <p className="text-xs text-muted">{b.reasoning}</p> : null}
              {b.status === "needs_approval" && myClubIds.has(b.bidder_club_id) ? (
                <div className="flex gap-2 pt-1">
                  <Button size="sm" variant="danger" onClick={() => onDecide(b, false)}>
                    <X className="size-3.5" aria-hidden /> Decline
                  </Button>
                  <Button size="sm" variant="success" onClick={() => onDecide(b, true)}>
                    <Check className="size-3.5" aria-hidden /> Approve
                  </Button>
                </div>
              ) : null}
              {b.status === "approved" && !b.settle_tx && myClubIds.has(b.bidder_club_id) ? (
                <div className="pt-1">
                  <Button size="sm" onClick={() => onSettle(b)}>
                    Settle {usd(b.amount_minor)} USDC on-chain
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

function ListEventForm({ myClubs, onCreated }: { myClubs: ClubLite[]; onCreated: () => void }) {
  const api = useApi();
  const [clubId, setClubId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [city, setCity] = useState("");
  const [scope, setScope] = useState<Scope>("multi_college");
  const [tags, setTags] = useState("");
  const [attendees, setAttendees] = useState("");
  const [slots, setSlots] = useState<{ kind: SlotKind; price: string; note: string }[]>([{ kind: "co_host", price: "60", note: "" }]);
  const [busy, setBusy] = useState(false);
  const club = clubId || myClubs[0]?.id || "";

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ bids: Bid[] }>("/api/market/events", {
        clubId: club,
        title,
        description,
        startsOn,
        city,
        scope,
        tags: splitList(tags),
        attendees: attendees ? Number(attendees) : null,
        slots: slots.map((s) => ({ kind: s.kind, price_usd: Number(s.price || 0), note: s.note })),
      });
      toast.success(`Event listed. ${r.bids.length} agent bid${r.bids.length === 1 ? "" : "s"} so far.`);
      setTitle("");
      setDescription("");
      setTags("");
      onCreated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not list the event");
    } finally {
      setBusy(false);
    }
  };

  const input = "w-full rounded-lg border border-border bg-transparent px-3 py-1.5 text-sm";
  return (
    <div className="space-y-2 text-sm">
      <select className={input} value={club} onChange={(e) => setClubId(e.target.value)}>
        {myClubs.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <input className={input} placeholder="Event title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea className={input} placeholder="What is it, who is it for?" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <input className={input} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        <input className={input} placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(SCOPE) as Scope[]).map((s) => (
          <button key={s} type="button" onClick={() => setScope(s)} className={`rounded-full border px-3 py-1 text-xs ${scope === s ? "border-primary text-primary" : "border-border text-muted"}`}>
            {SCOPE[s].label}
          </button>
        ))}
      </div>
      <input className={input} placeholder="Tags, comma separated (hackathon, solana, food)" value={tags} onChange={(e) => setTags(e.target.value)} />
      <input className={input} placeholder="Expected attendees" inputMode="numeric" value={attendees} onChange={(e) => setAttendees(e.target.value.replace(/\D/g, ""))} />
      <div className="space-y-1.5">
        <div className="text-xs font-medium text-muted">Open slots</div>
        {slots.map((s, i) => (
          <div key={i} className="grid grid-cols-[1fr_5rem] gap-2">
            <select className={input} value={s.kind} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, kind: e.target.value as SlotKind } : x)))}>
              {(Object.keys(SLOT) as SlotKind[]).map((k) => (
                <option key={k} value={k}>
                  {SLOT[k]}
                </option>
              ))}
            </select>
            <input className={input} placeholder="USDC" inputMode="decimal" value={s.price} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
          </div>
        ))}
        {slots.length < 4 ? (
          <button type="button" className="inline-flex items-center gap-1 text-xs text-primary" onClick={() => setSlots([...slots, { kind: "sponsor", price: "100", note: "" }])}>
            <Plus className="size-3" aria-hidden /> Add slot
          </button>
        ) : null}
      </div>
      <Button className="w-full" loading={busy} disabled={!club || title.length < 3 || !startsOn} onClick={submit}>
        List event and wake the agents
      </Button>
    </div>
  );
}

function MandateForm({ club, mandate, onSaved }: { club: ClubLite; mandate?: Mandate; onSaved: () => void }) {
  const api = useApi();
  const [weekly, setWeekly] = useState(String((mandate?.weekly_budget_minor ?? 400e6) / 1e6));
  const [solo, setSolo] = useState(String((mandate?.auto_limit_minor ?? 50e6) / 1e6));
  const [tags, setTags] = useState((mandate?.interest_tags ?? []).join(", "));
  const [cities, setCities] = useState((mandate?.cities ?? []).join(", "));
  const [scopes, setScopes] = useState<Scope[]>(mandate?.scopes ?? ["multi_college", "national"]);
  const [busy, setBusy] = useState(false);
  const input = "w-full rounded-lg border border-border bg-transparent px-3 py-1.5 text-sm";
  const save = async () => {
    setBusy(true);
    try {
      await api.post("/api/market/mandate", { clubId: club.id, weeklyBudgetUsd: Number(weekly), autoLimitUsd: Number(solo), interestTags: splitList(tags), cities: splitList(cities), scopes, active: true });
      toast.success("Mandate saved");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the mandate");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted">
          Weekly budget (USDC)
          <input className={input} value={weekly} onChange={(e) => setWeekly(e.target.value)} />
        </label>
        <label className="space-y-1 text-xs text-muted">
          Agent may commit alone up to
          <input className={input} value={solo} onChange={(e) => setSolo(e.target.value)} />
        </label>
      </div>
      <input className={input} placeholder="Interest tags (solana, hackathon)" value={tags} onChange={(e) => setTags(e.target.value)} />
      <input className={input} placeholder="Cities (Pune, Mumbai)" value={cities} onChange={(e) => setCities(e.target.value)} />
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(SCOPE) as Scope[]).map((s) => (
          <button key={s} type="button" onClick={() => setScopes(scopes.includes(s) ? scopes.filter((x) => x !== s) : [...scopes, s])} className={`rounded-full border px-3 py-1 text-xs ${scopes.includes(s) ? "border-primary text-primary" : "border-border text-muted"}`}>
            {SCOPE[s].label}
          </button>
        ))}
      </div>
      <Button className="w-full" variant="secondary" loading={busy} disabled={!scopes.length} onClick={save}>
        Save {club.name}&apos;s mandate
      </Button>
    </div>
  );
}

export default function AgentMarket() {
  const api = useApi();
  const wallet = useKittyWallet();
  const [data, setData] = useState<MarketData | null>(null);
  const [scope, setScope] = useState<Scope | "all">("all");
  const [tag, setTag] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<MarketData>("/api/market")
      .then(setData)
      .catch((e) => toast.error(e instanceof Error ? e.message : "Could not load the market"));
  }, [api]);
  useEffect(load, [load]);

  const clubs = useMemo(() => new Map((data?.clubs ?? []).map((c) => [c.id, c])), [data]);
  const myClubs = useMemo(() => (data?.clubs ?? []).filter((c) => wallet.address && (c.admin_wallet === wallet.address || c.approvers.includes(wallet.address))), [data, wallet.address]);
  const myClubIds = useMemo(() => new Set(myClubs.map((c) => c.id)), [myClubs]);
  const allTags = useMemo(() => [...new Set((data?.events ?? []).flatMap((e) => e.tags))].sort(), [data]);
  const events = (data?.events ?? []).filter((e) => (scope === "all" || e.scope === scope) && (!tag || e.tags.includes(tag)));
  const bids = data?.bids ?? [];
  const committed = bids.filter((b) => b.status === "auto_committed" || b.status === "approved").reduce((a, b) => a + b.amount_minor, 0);

  // An approver pays an approved deal from their own wallet: settle_deal moves USDC vault -> vault on chain.
  const settle = async (b: Bid) => {
    const payer = clubs.get(b.bidder_club_id);
    const ev = data?.events.find((e) => e.id === b.event_id);
    const host = ev ? clubs.get(ev.club_id) : undefined;
    if (!wallet.signer || !payer?.pda || !payer.mint || !host?.pda) {
      toast.error("Connect a wallet that can sign (Phantom, Solflare) to settle on-chain");
      return;
    }
    try {
      const tx = await settleDealOnchain({ authority: wallet.signer, club: payer.pda, counterparty: host.pda, mint: payer.mint, amountMinor: b.amount_minor, bidId: b.id });
      await api.post(`/api/market/bids/${b.id}/settled`, { tx });
      toast.success("Deal settled on-chain");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not settle the deal");
    } finally {
      load();
    }
  };

  const decide = async (b: Bid, approve: boolean) => {
    try {
      await api.post(`/api/market/bids/${b.id}`, { approve });
      toast.success(approve ? "Bid approved. Sign the settlement in your wallet." : "Bid declined");
      if (approve) await settle({ ...b, status: "approved" });
      else load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not decide the bid");
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="ok">live · devnet</Badge>
          <Badge tone="primary">
            <span className="inline-flex items-center gap-1">
              <Bot className="size-3" aria-hidden /> agent market
            </span>
          </Badge>
        </div>
        <h1 className="text-3xl font-bold tracking-tight">Agent market across college communities</h1>
        <p className="max-w-2xl text-muted">
          Clubs list events with open slots. When a listing goes up, every other club&apos;s treasury agent reads it, scores the fit, and bids inside the mandate its club set. Bids above the
          solo limit wait for that club&apos;s approvers. Every listing, bid and decision is written on-chain as a memo signed by the agent, and committed deals are paid vault to vault in USDC by the settle_deal instruction.
        </p>
      </div>

      <Card>
        <CardBody className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Stat label="Clubs on the market" value={data?.clubs.length ?? "…"} hint={`${data?.mandates.filter((m) => m.active).length ?? 0} agents active`} />
          <Stat label="Listed events" value={data?.events.length ?? "…"} />
          <Stat label="Waiting for approval" value={bids.filter((b) => b.status === "needs_approval").length} hint="above the agent's solo limit" />
          <Stat label="Committed" value={`${usd(committed)} USDC`} hint="test USDC, devnet" />
        </CardBody>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Section
          title="Events from other communities"
          aside={
            <div className="flex flex-wrap gap-1.5">
              {(["all", "normal", "multi_college", "national"] as const).map((s) => (
                <button key={s} type="button" onClick={() => setScope(s)} className={`rounded-full border px-3 py-1 text-xs ${scope === s ? "border-primary bg-primary text-primary-fg" : "border-border text-muted"}`}>
                  {s === "all" ? "All" : SCOPE[s].label}
                </button>
              ))}
            </div>
          }
        >
          {allTags.length ? (
            <div className="flex flex-wrap gap-1.5">
              {allTags.map((t) => (
                <button key={t} type="button" onClick={() => setTag(tag === t ? null : t)} className={`rounded-full border px-2.5 py-0.5 text-xs ${tag === t ? "border-primary text-primary" : "border-border text-muted"}`}>
                  #{t}
                </button>
              ))}
            </div>
          ) : null}
          {!data ? <p className="text-sm text-muted">Loading the market…</p> : null}
          {data && events.length === 0 ? (
            <Notice tone="info">
              <span className="inline-flex items-center gap-2">
                <Store className="size-4" aria-hidden /> No events listed yet. List one from the panel on the right.
              </span>
            </Notice>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            {events.map((ev) => (
              <EventCard key={ev.id} ev={ev} host={clubs.get(ev.club_id)} bids={bids.filter((b) => b.event_id === ev.id)} clubs={clubs} myClubIds={myClubIds} onDecide={decide} onSettle={settle} />
            ))}
          </div>
        </Section>

        <div className="space-y-4">
          <Card>
            <CardHeader title="List an event" subtitle="Club admins and approvers only" />
            <CardBody>
              {!wallet.address ? (
                <p className="text-sm text-muted">Connect your wallet to list an event for your club.</p>
              ) : myClubs.length === 0 ? (
                <p className="text-sm text-muted">This wallet is not an admin or approver of any club.</p>
              ) : (
                <ListEventForm myClubs={myClubs} onCreated={load} />
              )}
            </CardBody>
          </Card>
          {myClubs.map((c) => (
            <Card key={c.id}>
              <CardHeader
                title={
                  <span className="inline-flex items-center gap-2">
                    <ShieldCheck className="size-4 text-primary" aria-hidden /> Agent mandate
                  </span>
                }
                subtitle={`${c.name}. The agent can never go past this.`}
              />
              <CardBody>
                <MandateForm club={c} mandate={data?.mandates.find((m) => m.club_id === c.id)} onSaved={load} />
              </CardBody>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
