-- Widen items.item_number from VARCHAR(80) to VARCHAR(200).
--
-- Background: Cummin's NetSuite items have hierarchical "parent : child"
-- naming (e.g., 'Blue Stone (PA True Blue Thermal) 1.5" : Blue Stone (PA
-- True Blue Thermal) 1.5"12x30'), which routinely exceeds 80 characters.
-- The first import from sales_by_item failed for 11 of 767 items due to
-- the length cap. 200 gives plenty of headroom for the long-name items
-- without changing the index strategy.
--
-- ALTER TYPE on a VARCHAR widening is a metadata-only operation in
-- Postgres — no table rewrite, no lock beyond a brief AccessExclusive.

ALTER TABLE items ALTER COLUMN item_number TYPE VARCHAR(200)
