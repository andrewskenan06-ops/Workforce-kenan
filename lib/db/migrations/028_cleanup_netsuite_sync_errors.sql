-- Cleanup: duplicate / bad-UOM rows from Sales Receipt #160176
--
-- An employee fat-fingered the unit-of-measure on one Flagstone sale; the
-- NetSuite saved-search sync then imported the transaction twice — once
-- with the wrong UOM (qty 9,815,400 base units) and once corrected
-- (qty 2,337 sale units). Result: one bad COGS row of $859,907 and
-- duplicate income / tax lines.
--
-- The correct transaction (Flagstone @ $397.29 revenue, $248.31 COGS,
-- matching ~38% gross margin — close to the 40% target) is in the
-- second-import rows (IDs 7986594-7986599). We delete the bad-UOM rows
-- from the first import.
--
-- Rows to delete from general_ledger:
--   7964482 — Income $397.29       (duplicate, has wrong qty 9815400)
--   7964483 — COGS   $859,907.31   (bad UOM → inflates COGS by $859k)
--   7964484 — Inv    ($859,907.31) (bad UOM, mirror of above)
--   7964490 — Sales tax $17.65     (duplicate — only one $17.65 should post)
--   7986598 — Sales tax $17.65     (duplicate)
--   7986599 — Sales tax $17.65     (duplicate)
-- (keeping 7964489 as the single correct sales tax line.)

DELETE FROM general_ledger
WHERE id IN (7964482, 7964483, 7964484, 7964490, 7986598, 7986599)
  AND document_number = '160176';

-- Sanity check: after cleanup, Sales Receipt #160176 should show:
--   Income $397.29 + $44.00 + $0.00 (delivery) = $441.29
--   COGS   $248.31 + $21.94                    = $270.25
--   GM                                         = ~38.8%
