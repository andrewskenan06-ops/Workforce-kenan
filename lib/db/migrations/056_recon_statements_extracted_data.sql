-- Persist Claude's extraction output so the Reconcile Statement
-- modal can show the user what's actually on the statement (without
-- re-parsing the PDF every time). One JSONB column keeps the schema
-- simple — we never query into individual transactions, we just
-- render the array.
--
-- Shape stored:
-- {
--   "beginning_balance": 12000.00,
--   "bank_name": "SouthState Bank",
--   "account_number_last4": "4567",
--   "transactions": [
--     { "date": "2026-04-15", "description": "...", "amount": -1234.56 }
--   ]
-- }

ALTER TABLE reconciliation_statements
  ADD COLUMN IF NOT EXISTS extracted_data JSONB;

-- Convenient computed accessor for the txn count without expanding
-- the JSON.
CREATE INDEX IF NOT EXISTS idx_recon_stmt_extracted_count
  ON reconciliation_statements ((extracted_data->'transactions'));
