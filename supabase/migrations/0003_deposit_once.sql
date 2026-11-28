-- A deposit transaction is recorded at most once per club. The API already checks before inserting (and serialises
-- in-process); this index makes the guarantee hold across server instances too, so a sponsor's total can never be
-- counted twice for one on-chain deposit.
create unique index if not exists events_deposit_tx_once
  on public.events (club_id, tx_sig)
  where kind = 'deposit' and tx_sig is not null;
