-- Kitty - extras (CONTRACT section 7): event page link + scraped headline numbers for "cost per attendee".
-- Agent trust score and budget burn-down are derived in the web app from claims + events: no schema needed.

alter table public.clubs
  add column if not exists event_url      text,
  add column if not exists event_stats    jsonb,        -- { eventName, date, attendees, registered?, city?, host?, source: 'firecrawl-scrape' | 'mock' }
  add column if not exists event_stats_at timestamptz;

-- 0001 made the clubs grant column-level (invite_code is a bearer secret and stays private); the new columns are
-- public proof-of-spend data like the rest of the club row.
grant select (event_url, event_stats, event_stats_at) on public.clubs to anon, authenticated;
