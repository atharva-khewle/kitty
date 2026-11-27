-- Kitty — initial schema (CONTRACT §4)
-- Hosted Supabase project. All writes go through Next.js server routes using the service role;
-- RLS is enabled on every table and there are no client-side insert/update/delete policies.
--
-- Privacy model (public proof-of-spend by design, receipt files and member PII stay private):
--   * anon/authenticated can read: clubs, events, and the `public_claims` view.
--   * the base `claims` table (note, file_path, extracted, member_wallet ...) is NOT readable by anon;
--     only the claim's own member and the club's admin/approvers can read it (via their profile wallet).
--   * `events.data` must never contain notes or emails (server code only writes public-safe data).

-- ─────────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────────

create table public.clubs (
  id            uuid primary key default gen_random_uuid(),
  onchain_id    bigint unique,                        -- u64 club_id used in the Club PDA seed
  pda           text,                                 -- Club PDA (base58)
  name          text not null check (char_length(name) between 1 and 32),
  mint          text,                                 -- SPL mint (USDC)
  admin_wallet  text not null,
  agent_wallet  text,
  policy_text   text,                                 -- the plain-English policy the admin wrote
  policy_json   jsonb not null default '{}'::jsonb,   -- approvers, threshold, autoPayLimitMinor, categories[], ...
  invite_code   text not null unique,
  created_at    timestamptz not null default now()
);

create table public.members (
  id            uuid primary key default gen_random_uuid(),
  club_id       uuid not null references public.clubs(id) on delete cascade,
  wallet        text not null,
  payout        text,                                 -- owner of the token account that gets paid
  display_name  text,
  email         text,
  status        text not null default 'pending' check (status in ('pending', 'active', 'removed')),
  member_pda    text,
  created_at    timestamptz not null default now(),
  unique (club_id, wallet)
);

create table public.claims (
  id               uuid primary key default gen_random_uuid(),
  club_id          uuid not null references public.clubs(id) on delete cascade,
  member_wallet    text not null,
  onchain_claim_id bigint,
  claim_pda        text,
  amount_minor     bigint not null check (amount_minor > 0),   -- USDC base units (6 dp)
  category_id      int not null,
  note             text,                                       -- private: never in events/public view
  source_type      text not null check (source_type in ('photo', 'pdf', 'url')),
  source_url       text,
  file_path        text,                                       -- private storage path in bucket `receipts`
  receipt_hash     text,
  fingerprint      text,
  phash            text,                                       -- 64-bit perceptual hash (hex)
  extracted        jsonb,
  verdict          jsonb,                                      -- exactly the object that was hashed
  verdict_hash     text,
  risk_score       int check (risk_score between 0 and 100),
  decision         text check (decision in ('approve', 'flag')),
  status           text not null default 'processing'
                   check (status in ('processing', 'agent_approved', 'agent_flagged', 'paid', 'rejected', 'failed')),
  tx_submit        text,
  tx_attest        text,
  tx_pay           text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.events (
  id         bigserial primary key,
  club_id    uuid not null references public.clubs(id) on delete cascade,
  claim_id   uuid references public.claims(id) on delete cascade,
  kind       text not null,
  data       jsonb not null default '{}'::jsonb,
  tx_sig     text,
  created_at timestamptz not null default now()
);

-- Links a Supabase Auth user (signInWithWeb3 / Solana) to the wallet that signed in.
create table public.profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  wallet       text unique,
  display_name text,
  created_at   timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Indexes
-- ─────────────────────────────────────────────────────────────────────────────

create index members_club_idx          on public.members (club_id);
create index members_wallet_idx        on public.members (wallet);
create index claims_club_created_idx   on public.claims (club_id, created_at desc);
create index claims_receipt_hash_idx   on public.claims (receipt_hash) where receipt_hash is not null;
create index claims_fingerprint_idx    on public.claims (fingerprint) where fingerprint is not null;
create index claims_member_created_idx on public.claims (member_wallet, created_at desc);
create index claims_phash_idx          on public.claims (phash) where phash is not null;
create index events_club_id_idx        on public.events (club_id, id desc);
create index events_claim_idx          on public.events (claim_id) where claim_id is not null;

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger claims_touch_updated_at
  before update on public.claims
  for each row execute function public.touch_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────────────────────

-- Wallet of the signed-in user (from profiles). SECURITY DEFINER so RLS policies can call it.
create or replace function public.current_wallet() returns text
language sql stable security definer set search_path = '' as $$
  select p.wallet from public.profiles p where p.user_id = (select auth.uid())
$$;
revoke all on function public.current_wallet() from public, anon;
grant execute on function public.current_wallet() to authenticated;

-- Perceptual-hash near-duplicate lookup (hamming distance between 64-bit hex hashes).
-- Only the service role may call it (server routes feed the agent's DuplicateStore).
create or replace function public.find_similar_phash(p_phash text, p_max_distance int)
returns table (claim_id uuid, distance int)
language sql stable set search_path = '' as $$
  select c.id,
         bit_count(('x' || lpad(c.phash, 16, '0'))::bit(64) # ('x' || lpad(p_phash, 16, '0'))::bit(64))::int as distance
  from public.claims c
  where c.phash is not null
    and c.status <> 'failed'
    and bit_count(('x' || lpad(c.phash, 16, '0'))::bit(64) # ('x' || lpad(p_phash, 16, '0'))::bit(64)) <= p_max_distance
  order by 2
  limit 10
$$;
revoke all on function public.find_similar_phash(text, int) from public, anon, authenticated;
grant execute on function public.find_similar_phash(text, int) to service_role;

-- Fill `profiles` on the first signInWithWeb3 login. The wallet address lives in the web3 identity;
-- exact JSON location differs between Supabase Auth versions, so try the known places.
create or replace function public.handle_new_web3_identity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  w text;
begin
  if new.provider = 'web3' then
    w := coalesce(
      new.identity_data -> 'custom_claims' ->> 'address',
      new.identity_data ->> 'address',
      new.identity_data ->> 'sub',
      split_part(new.provider_id, ':', array_length(string_to_array(new.provider_id, ':'), 1))
    );
    insert into public.profiles (user_id, wallet)
    values (new.user_id, w)
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;

-- Some hosted projects do not let the migration role own triggers on auth tables. In that case the
-- server route (src/server/auth.ts) upserts the profile on the first authenticated request instead.
do $$
begin
  create trigger on_auth_web3_identity_created
    after insert on auth.identities
    for each row execute function public.handle_new_web3_identity();
exception when others then
  raise notice 'could not create trigger on auth.identities (%). Profiles will be filled by the server route.', sqlerrm;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Row Level Security
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.clubs    enable row level security;
alter table public.members  enable row level security;
alter table public.claims   enable row level security;
alter table public.events   enable row level security;
alter table public.profiles enable row level security;

-- No client-side writes anywhere: service role (server routes) bypasses RLS, everyone else is read-only.
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- clubs + events: public proof-of-spend by design (no PII in either)
create policy clubs_select_public  on public.clubs  for select to anon, authenticated using (true);
create policy events_select_public on public.events for select to anon, authenticated using (true);

-- ...but invite codes are bearer secrets for joining, so they are not readable through the public API
-- (column-level grant; `select *` from a browser fails by design, the server uses the service role).
revoke select on public.clubs from anon, authenticated;
grant select (id, onchain_id, pda, name, mint, admin_wallet, agent_wallet, policy_text, policy_json, created_at)
  on public.clubs to anon, authenticated;

-- profiles: a user sees only their own row
create policy profiles_select_own on public.profiles
  for select to authenticated using (user_id = (select auth.uid()));

-- members: own row, or any row of a club you administer
create policy members_select_own_or_admin on public.members
  for select to authenticated
  using (
    wallet = (select public.current_wallet())
    or exists (
      select 1 from public.clubs c
      where c.id = members.club_id and c.admin_wallet = (select public.current_wallet())
    )
  );

-- claims (base table, private columns): own claims, or any claim of a club you administer / approve for.
-- anon has NO policy here on purpose; the public reads `public_claims` instead.
create policy claims_select_staff_or_owner on public.claims
  for select to authenticated
  using (
    member_wallet = (select public.current_wallet())
    or exists (
      select 1 from public.clubs c
      where c.id = claims.club_id
        and (
          c.admin_wallet = (select public.current_wallet())
          or jsonb_exists(c.policy_json -> 'approvers', (select public.current_wallet()))
        )
    )
  );
revoke select on public.claims from anon;

-- ─────────────────────────────────────────────────────────────────────────────
-- Public view for the proof-of-spend page. Owned by the migration role (security_invoker = off) so it
-- can read the base table; it exposes only non-private columns. `verdict` is the exact JSON that was
-- hashed (the proof page recomputes sha256(canonicalJson(verdict)) and compares to the on-chain hash).
-- The verdict never contains the member's note, email or file path - the server must keep it that way.
-- ─────────────────────────────────────────────────────────────────────────────

create view public.public_claims with (security_invoker = false) as
select
  c.id,
  c.club_id,
  c.onchain_claim_id,
  c.claim_pda,
  c.amount_minor,
  c.category_id,
  c.extracted ->> 'vendor' as vendor,
  c.extracted ->> 'date'   as receipt_date,
  c.status,
  c.decision,
  c.risk_score,
  c.verdict,
  c.verdict_hash,
  c.receipt_hash,
  c.tx_submit,
  c.tx_attest,
  c.tx_pay,
  c.created_at
from public.claims c;

revoke all on public.public_claims from public, anon, authenticated;
grant select on public.public_claims to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Realtime: the live feed listens to `events` (public). `claims` is added too so signed-in staff
-- (who pass the claims RLS policy) also get row changes.
-- ─────────────────────────────────────────────────────────────────────────────

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.events;
    alter publication supabase_realtime add table public.claims;
  end if;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Storage: private bucket for receipt files. No storage policies => only the service role can read or
-- write; browsers upload through signed upload URLs minted by /api/upload-url, approvers read through
-- short-lived signed URLs minted by /api/claims/[id].
-- ─────────────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'receipts', 'receipts', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do nothing;
