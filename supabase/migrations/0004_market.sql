-- Agent market: events that clubs list for other clubs, each club's agent mandate, and the agents' bids.
-- Public listing by design (no PII): anon can read events and bids; all writes go through server routes (service role).

create table if not exists public.market_events (
  id          uuid primary key default gen_random_uuid(),
  club_id     uuid not null references public.clubs(id) on delete cascade,
  title       text not null check (char_length(title) between 3 and 120),
  description text not null default '' check (char_length(description) <= 600),
  starts_on   date not null,
  city        text not null default '' check (char_length(city) <= 60),
  scope       text not null check (scope in ('normal', 'multi_college', 'national')),
  tags        text[] not null default '{}',
  slots       jsonb not null default '[]'::jsonb,   -- [{ kind: co_host|sponsor|vendor|tickets, price_minor, note }]
  attendees   int,
  created_by  text not null,
  created_at  timestamptz not null default now()
);

create table if not exists public.market_mandates (
  club_id             uuid primary key references public.clubs(id) on delete cascade,
  weekly_budget_minor bigint not null default 400000000,
  auto_limit_minor    bigint not null default 50000000,
  interest_tags       text[] not null default '{}',
  cities              text[] not null default '{}',
  scopes              text[] not null default '{multi_college,national}',
  active              boolean not null default true,
  updated_at          timestamptz not null default now()
);

create table if not exists public.market_bids (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references public.market_events(id) on delete cascade,
  bidder_club_id uuid not null references public.clubs(id) on delete cascade,
  slot_kind      text not null,
  amount_minor   bigint not null check (amount_minor >= 0),
  score          int not null default 0,
  reasoning      text not null default '',
  status         text not null check (status in ('auto_committed', 'needs_approval', 'approved', 'declined')),
  memo_tx        text,
  decided_by     text,
  created_at     timestamptz not null default now(),
  unique (event_id, bidder_club_id, slot_kind)
);

grant usage on schema public to anon, authenticated, service_role;
grant all on public.market_events, public.market_mandates, public.market_bids to service_role;
grant select on public.market_events, public.market_mandates, public.market_bids to anon, authenticated;

alter table public.market_events   enable row level security;
alter table public.market_mandates enable row level security;
alter table public.market_bids     enable row level security;
create policy market_events_read   on public.market_events   for select to anon, authenticated using (true);
create policy market_mandates_read on public.market_mandates for select to anon, authenticated using (true);
create policy market_bids_read     on public.market_bids     for select to anon, authenticated using (true);
