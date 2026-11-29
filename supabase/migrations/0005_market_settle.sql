-- settle_deal transaction for a market bid (vault -> vault USDC on chain).
alter table public.market_bids add column if not exists settle_tx text;
