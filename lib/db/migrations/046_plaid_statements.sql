-- Cache Plaid statement metadata so we don't re-download / re-list on
-- every visit to the bank-rec page. PDFs themselves live in Vercel
-- Blob; this table just holds the metadata + the blob URL once the
-- PDF has been fetched.
CREATE TABLE IF NOT EXISTS plaid_statements (
  id                 SERIAL PRIMARY KEY,
  statement_id       TEXT UNIQUE NOT NULL,           -- Plaid's statement_id (stable)
  item_id            TEXT NOT NULL REFERENCES plaid_items(item_id) ON DELETE CASCADE,
  plaid_account_id   TEXT NOT NULL,                  -- the Plaid account this statement belongs to
  bank_account_label TEXT,                           -- the bank_account label (e.g. "1008 SouthState") for joining
  period_start       DATE,
  period_end         DATE,
  /** Most banks publish a few days after period end. */
  posted_date        DATE,
  /** Optional — bank-reported balance on the statement. */
  ending_balance     NUMERIC(14,2),
  /** Filled in after /statements/download succeeds. */
  pdf_url            TEXT,
  pdf_bytes          INT,
  downloaded_at      TIMESTAMPTZ,
  /** Last time we asked Plaid to list this account's statements. */
  last_listed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plaid_statements_account
  ON plaid_statements (bank_account_label, period_end DESC);
CREATE INDEX IF NOT EXISTS idx_plaid_statements_item
  ON plaid_statements (item_id, period_end DESC);
