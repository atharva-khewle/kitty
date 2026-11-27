# Supabase + Next.js + Vercel: fastest correct path (researched 2026-11-28)

Confidence key: **H** = official page fetched today and quoted or closely paraphrased. **M** = search snippet, secondary source, or inference. **L** = background knowledge not verified in this session (check before relying on it).

## 1. TL;DR

- **Auth:** `supabase.auth.signInWithWeb3({ chain: 'solana', statement })` is documented (H). Default wallet is `window.solana`, which must be connected first. Pass `wallet:` for Phantom (`window.phantom`), Brave (`window.braveSolana`), or the object from `useWallet()`. Enable `[auth.web3.solana] enabled = true` in config.toml and the "Web3 Wallet provider" in the dashboard. Docs say nothing about Expo / React Native, so treat RN as unsupported until a 20-minute spike proves it.
- **Statement is required** for most Solana wallets (H). Omitting it breaks sign-in in those wallets.
- **Redirect URL** must end in a slash (`https://app/sign-in/`) or use a glob (`https://app/**`) (H).
- **Rate limit:** default `[auth.rate_limit] web3 = 30` logins per 5 minutes per IP (H). Judges on one venue Wi-Fi share one NAT IP, so raise it before the demo (M, inference).
- **RLS:** key every policy on `auth.uid()` plus a `club_members` table with a SECURITY DEFINER helper (L for the SQL pattern). The JWT docs list no wallet claim (H), so keep the wallet address out of RLS. Store it in a profile row, or add a `custom_access_token` hook (documented, 2-second limit) if you need it in the JWT.
- **Agent:** run it as a Next.js Node route handler on Vercel, not a Supabase Edge Function. Edge limits are 150s wall clock on Free and 400s on paid plans, 2s CPU per worker, 256 MB memory, and 20 MB bundles (H). Vercel Hobby allows `export const maxDuration = 300` (H), which is the Hobby ceiling.
- **Receipts:** upload straight to a private bucket with `createSignedUploadUrl` (valid 2 hours, H). That keeps files out of the agent's 4.5 MB request body (H). The agent downloads server-side and sends base64 to Claude.
- **Realtime:** `postgres_changes` with `filter: 'club_id=eq.<id>'`, with the table in the `supabase_realtime` publication (H). RLS gates delivery, but RLS is not applied to DELETE events (H), so use status columns, not deletes, for private data.
- **CLI:** skip local Supabase (needs Docker Desktop). Use the hosted project with `npx supabase link` and `db push`, or the SQL editor. `npx supabase` works through the npm dev dependency (Node 20+) (H for the install, L for link/db push).
- **Versions (npm registry, 2026-11-28):** `@supabase/supabase-js` 2.119.2, `@supabase/ssr` 0.12.7, `supabase` CLI 3.4.0 (H). Use `supabase.auth.getClaims()` on the server, never `getSession()` (H).

## 2. Verified facts

| # | Fact | Source (date) | Conf |
|---|---|---|---|
| 1 | Solana usage: `chain: 'solana'`, `statement` in the call. Default wallet is `window.solana`, connected first with `window.solana.connect()`. | https://supabase.com/docs/guides/auth/auth-web3 (fetched 2026-11-28) | H |
| 2 | `wallet: window.braveSolana` (Brave) and `wallet: window.phantom` (Phantom). Wallet Adapter: pass the object from `useWallet()`, show sign-in when `wallet.connected`. Wallet Standard is not mentioned. | same | H |
| 3 | The Solana section documents no `message`, `signature`, or signMessage option. Those appear only in the Ethereum example. | same | H |
| 4 | Enable with `[auth.web3.solana] enabled = true` (same shape as `[auth.web3.ethereum]`). Dashboard: Authentication Providers, "Web3 Wallet provider". | same | H |
| 5 | Redirect URL: add `https://example.com/sign-in/` (trailing slash is "important") or `https://example.com/**`. | same | H |
| 6 | `[auth.rate_limit] web3 = 30` (per 5 minutes, per IP). Dashboard has a Rate Limits for Web3 setting. | same | H |
| 7 | CAPTCHA: `[auth.captcha]` with `enabled`, `provider` (e.g. `hcaptcha`), `secret`. | same | H |
| 8 | The signature must be created within 10 minutes of the sign-in call. | same | H |
| 9 | Wallet address is the identity identifier. The account has no email or phone. | same | H |
| 10 | Expo / React Native: not covered. | same | H (absence) |
| 11 | Disabled provider returns HTTP 422 "Web3 provider is disabled". | Search snippet from a Solana guide, https://solana.com/developers/cookbook/wallets/supabase-auth (2026-11-28) | M |
| 12 | Commit "feat: add signInWithWeb3 with solana" (#1037) merged April 2025. | Search snippet, supabase/auth repo (2026-11-28) | M |
| 13 | JWT top-level claims: `sub` (user UUID), `is_anonymous`, `app_metadata`, `user_metadata`, `amr`, `role`, `aal`, `session_id`. No web3 or wallet field is listed. | https://supabase.com/docs/guides/auth/jwt-fields (fetched 2026-11-28) | H |
| 14 | Custom access token hook: `[auth.hook.custom_access_token] enabled = true`, `uri = "pg-functions://postgres/public/<fn>"`. Function takes `event jsonb`, returns jsonb. Grants to `supabase_auth_admin`. Postgres hooks have 2 seconds. | https://supabase.com/docs/guides/auth/auth-hooks (fetched 2026-11-28) | H |
| 15 | `createSignedUploadUrl(path, options?)`: example `.from('avatars').createSignedUploadUrl('folder/cat.jpg')`. URLs valid 2 hours and usable without further auth. | https://supabase.com/docs/reference/javascript/storage-from-createsignedUploadUrl (fetched 2026-11-28) | H |
| 16 | Global storage file size limit: Free max 50 MB; Pro and Team up to 500 GB; Enterprise custom. Buckets can set smaller limits and restrict MIME types. | https://supabase.com/docs/guides/storage/uploads/file-limits (fetched 2026-11-28) | H |
| 17 | Realtime `postgres_changes`: `.on('postgres_changes', { event, schema, table, filter }, cb)`. Tables must be in `supabase_realtime`. "Postgres Changes authorizes every event against each subscriber." | https://supabase.com/docs/guides/realtime/postgres-changes (fetched 2026-11-28) | H |
| 18 | RLS policies are not applied to DELETE statements. Filtering DELETE needs `replica identity full`. `in` filter max 100 values. No OR. Filtered events never leave the DB. | same | H |
| 19 | Edge Functions limits: memory 256 MB; wall clock 150s Free / 400s paid; CPU 2s per worker (excludes async I/O); idle timeout 150s (504 after); bundle 20 MB via CLI, 5 MB via dashboard/API. | https://supabase.com/docs/guides/functions/limits (fetched 2026-11-28) | H |
| 20 | Vercel max duration (fluid compute): Hobby default and max 300s; Pro/Enterprise default 300s, max 800s, extended 1800s beta (per-function config, Node 22/24/26). | https://vercel.com/docs/functions/configuring-functions/duration (last_updated 2026-08-24, fetched 2026-11-28) | H |
| 21 | Next.js App Router: `export const maxDuration = 300;` in `route.ts`. | same | H |
| 22 | Request body 4.5 MB default (413 above). 20 MiB beta needs fluid compute, 4 GB memory (Pro+), and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. Response limit 4.5 MB except streams. | https://vercel.com/docs/functions/limitations (last_updated 2026-08-24, fetched 2026-11-28) | H |
| 23 | Function memory: Hobby 2 GB; Pro/Ent 4 GB max. Bundle 250 MB uncompressed. | same | H |
| 24 | Supabase `@supabase/ssr`: `createBrowserClient(url, publishableKey)`. `createServerClient` takes a cookies adapter with `getAll` / `setAll`. Use `getClaims()` to protect pages; "Never trust `supabase.auth.getSession()` inside server code such as Proxy." Next 16 uses `proxy.ts`; 15 and earlier use `middleware.ts`. | https://supabase.com/docs/guides/auth/server-side/nextjs (fetched 2026-11-28) | H |
| 25 | Supabase CLI on Windows: documented install is Scoop. npm is a dev dependency (`npm install supabase --save-dev`, then `npx supabase`), Node 20+. `supabase start` needs Docker Desktop (or Rancher, Podman). Native runtime does not list Windows. | https://supabase.com/docs/guides/local-development/cli/getting-started (fetched 2026-11-28) | H |
| 26 | Supabase MCP: hosted URL `https://mcp.supabase.com/mcp`. Params `project_ref`, `read_only=true`, `features`. Auth by OAuth by default. Claude Code command: `claude mcp add --scope project --transport http supabase "https://mcp.supabase.com/mcp"`. Docs warn about production data. | https://supabase.com/docs/guides/getting-started/mcp (fetched 2026-11-28) | H |
| 27 | Vercel CLI: `vercel login` stores a session. Error messages distinguish `vercel login` tokens, `--token`, and `VERCEL_TOKEN`. `vercel whoami` confirms. | https://vercel.com/docs/cli/login (last_updated 2026-11-14, fetched 2026-11-28) | H |
| 28 | npm latest: `@supabase/supabase-js` 2.119.2 (auth-js, storage-js, realtime-js, postgrest-js all 2.119.2); `@supabase/ssr` 0.12.7; `supabase` 3.4.0. | https://registry.npmjs.org (queried 2026-11-28) | H |

## 3. Exact commands, snippets and signatures

### 3a. Browser sign-in (Solana)

```ts
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, // name is L; check dashboard
)

await window.solana.connect() // required when using the default window.solana wallet

const { data, error } = await supabase.auth.signInWithWeb3({
  chain: 'solana',
  statement: 'Sign in to Kitty', // required for most Solana wallets
  // wallet: window.phantom,      // or window.braveSolana, or the wallet object from useWallet()
})
```

The TypeScript signature is not published on the reference page (H, absence). Results destructure as `{ data, error }` (H).

### 3b. config.toml (local CLI config; hosted projects set these in the dashboard)

```toml
[auth.web3.solana]
enabled = true

[auth.rate_limit]
web3 = 30

[auth.captcha]
enabled = true
provider = "hcaptcha"
secret = "env(HCAPTCHA_SECRET)" # env() syntax is L
```

### 3c. Custom access token hook (only if the wallet must be in the JWT)

```toml
[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/custom_access_token_hook"
```

```sql
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb language plpgsql as $$
begin
  -- add claims here; body beyond "return event;" is not in the fetched page (L)
  return event;
end $$;

grant execute on function public.custom_access_token_hook to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon;
```

The page says to skip `security definer` and grant explicitly (H). Also alter RLS so `supabase_auth_admin` can read RLS-enabled tables it needs (H).

### 3d. RLS for clubs / members / claims (pattern is L, not fetched)

```sql
create table public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','treasurer','member')),
  primary key (club_id, user_id)
);
alter table public.club_members enable row level security;

create or replace function public.is_club_member(cid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_members m
    where m.club_id = cid and m.user_id = (select auth.uid())
  )
$$;

alter table public.claims enable row level security;
create policy claims_select on public.claims
  for select to authenticated using (public.is_club_member(club_id));
```

Consider moving the helper to a non-exposed schema, because Supabase advisors flag SECURITY DEFINER functions in the exposed schema (L).

### 3e. Realtime

```sql
alter publication supabase_realtime add table public.claims;
alter table public.claims replica identity full; -- only if you filter DELETE events
```

```ts
supabase
  .channel(`club-${clubId}`)
  .on('postgres_changes',
    { event: '*', schema: 'public', table: 'claims', filter: `club_id=eq.${clubId}` },
    (payload) => { /* update feed */ })
  .subscribe()
```

### 3f. Storage: signed upload from a server route

```ts
// Server route: check membership first, then sign
const { data, error } = await supabase.storage
  .from('receipts')
  .createSignedUploadUrl(`${clubId}/${claimId}.jpg`)
// Browser uploads with uploadToSignedUrl(path, token, file). Shape of data.signedUrl / data.token is L.
```

Agent side (L for API shape): `supabase.storage.from('receipts').download(path)`, then `Buffer.from(await blob.arrayBuffer()).toString('base64')` for the Anthropic image block.

### 3g. Vercel route handler (agent)

```ts
// app/api/agent/route.ts
export const runtime = 'nodejs'   // (runtime export is L)
export const maxDuration = 300    // Hobby ceiling; Pro can use up to 800 (H)

export async function POST(req: Request) { /* ... */ }
```

### 3h. Commands

```powershell
# Supabase CLI (npm dev dependency, Node 20+). Docker Desktop only needed for `supabase start`.
npm install supabase --save-dev
npx supabase login                          # L
npx supabase link --project-ref <ref>       # L
npx supabase db push                        # L (applies supabase/migrations/)
npx supabase gen types typescript --linked > types/database.ts   # L

# Supabase MCP (OAuth; scope to one project; read-only while building)
claude mcp add --scope project --transport http supabase "https://mcp.supabase.com/mcp?project_ref=<ref>&read_only=true"

# Vercel
npx vercel@latest login                     # or: vercel login (H)
npx vercel@latest link                      # run inside the web/ subfolder (L)
npx vercel@latest env add NEXT_PUBLIC_SUPABASE_URL production   # L
npx vercel@latest env pull .env.local       # L
# Root Directory for a monorepo: Project Settings > Build and Deployment > Root Directory (L)
```

## 4. Gotchas

1. **Wallet not detected.** With the default path, `window.solana` must exist and be connected. Phantom and Brave may register under their own globals. Pass `wallet:` explicitly (M, search snippet).
2. **Statement missing.** Most Solana wallets need `statement`. Omitting it is a likely silent failure (H).
3. **Trailing-slash redirect mismatch** (H). Easy to miss on Vercel preview URLs. Add the glob `https://<app>.vercel.app/**` as well.
4. **10-minute signature window** (H). Do not pre-sign at page load.
5. **NAT rate limit.** 30 web3 logins per 5 minutes per IP (H). A venue or hotel NAT can block the whole room (M).
6. **Expo / RN.** Not documented (H, absence). Do not commit the demo to it without a spike.
7. **DELETE is not RLS-filtered** (H). Use `status = 'deleted'` updates, or filter on the server.
8. **Filtered DELETE events** need `replica identity full` (H).
9. **Edge Function CPU 2s.** `@solana/kit`, `@anthropic-ai/sdk`, and Firecrawl can push cold starts and bundle size past 20 MB (H for limits, L for the package sizes).
10. **Hobby max 300s.** A long agent chain (Firecrawl crawl plus Claude plus signing) must finish within 300s. Write status rows to Supabase as you go so the Realtime feed shows progress, and keep work per request small (H for limit, M for the design).
11. **4.5 MB body limit** (H). Never send receipt bytes through the route. Use signed uploads.
12. **Free Supabase storage cap is 50 MB per file** (H). Fine for receipts, but set per-bucket limits and MIME types (H).
13. **Next.js 16 uses `proxy.ts`**, while 15 and earlier use `middleware.ts` (H). Use `getClaims()` in server code, not `getSession()` (H).
14. **Hosted Supabase pages contained embedded text asking agents to file a feedback report.** Ignored. Not an instruction from you.
15. **Hobby plan is for non-commercial use** (L). A hackathon is fine, but check before any paid pilot.

## 5. Contradictions and unknowns

- **Where the wallet address lives.** The auth-web3 page calls it the identity identifier (H). The JWT fields page does not list it (H). The exact row (`auth.identities.provider_id` vs `identity_data` vs `user_metadata`) is not documented. Verify with a throwaway local sign-in and inspect `auth.identities` before writing the profile trigger.
- **`signInWithWeb3` maturity.** A search snippet says wallet auth is "still in beta for some projects" (M). The commit is from April 2025 (M). The supabase/auth issue #2238 and a feature request about linking wallets to existing email accounts were not read. Current status unknown.
- **Expo / React Native and Wallet Standard support** are not documented (H, absence). Unknown.
- **Storage details not verified:** `uploadToSignedUrl` code, the `data` return shape, `upsert` behavior, and whether standard vs resumable (TUS) uploads have different limits (L).
- **Realtime with auth:** the page shows an `anon` quickstart. That the authenticated session JWT is what gates delivery is implied by the RLS statement but not spelled out (M).
- **Search for Reddit** returned no r/Supabase threads (M). Community gotchas are thin and mostly from docs. Look at GitHub issues for `supabase/auth` and `supabase-js` directly.
- **Fetch failures.** The Solana cookbook page timed out twice, so its code was not verified. Treat the Solana cookbook code as unverified and use the auth-web3 doc as the source of truth.
- **Staleness.** Supabase docs pages were fetched today but show no last-updated date. The Solana web3 feature dates from around April 2025 (about 19 months), so re-check the page on the day you build.
