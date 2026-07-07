// Shared Plaid client + table setup. Every /api/bank-feeds/plaid/* route
// imports this so we have one place to configure the environment, one
// place to migrate schema, and one helper to encrypt access tokens at
// rest.
//
// Access tokens are stored AES-256-GCM encrypted using a key derived
// from DATABASE_URL + a per-deployment secret (PLAID_TOKEN_SECRET, or
// a fallback derived from DATABASE_URL if unset). Not perfect — a
// dedicated KMS would be better — but keeps tokens out of plaintext in
// case the DB is ever dumped.
import { Configuration, PlaidApi, PlaidEnvironments, Products, CountryCode } from 'plaid';
import { Pool } from '@neondatabase/serverless';
import crypto from 'crypto';

const env = (process.env.PLAID_ENV || 'sandbox').toLowerCase();
const basePath = PlaidEnvironments[env as keyof typeof PlaidEnvironments] || PlaidEnvironments.sandbox;

export const plaidClient = new PlaidApi(new Configuration({
  basePath,
  baseOptions: {
    headers: {
      'PLAID-CLIENT-ID': process.env.PLAID_CLIENT_ID || '',
      'PLAID-SECRET': process.env.PLAID_SECRET || '',
    },
  },
}));

export const plaidProducts: Products[] = (process.env.PLAID_PRODUCTS || 'transactions')
  .split(',').map(s => s.trim() as Products);

export const plaidCountryCodes: CountryCode[] = (process.env.PLAID_COUNTRY_CODES || 'US')
  .split(',').map(s => s.trim() as CountryCode);

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export const PLAID_SETUP_SQL = `
CREATE TABLE IF NOT EXISTS plaid_items (
  id                   SERIAL PRIMARY KEY,
  item_id              TEXT UNIQUE NOT NULL,
  access_token_enc     TEXT NOT NULL,
  institution_id       TEXT,
  institution_name     TEXT,
  /** Product that granted this Item (transactions, auth, etc.) */
  products             TEXT[],
  webhook              TEXT,
  status               TEXT NOT NULL DEFAULT 'active',
  cursor               TEXT,
  last_sync_at         TIMESTAMPTZ,
  last_error           TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plaid_accounts (
  id                   SERIAL PRIMARY KEY,
  item_id              TEXT NOT NULL REFERENCES plaid_items(item_id) ON DELETE CASCADE,
  account_id           TEXT UNIQUE NOT NULL,
  name                 TEXT,
  official_name        TEXT,
  mask                 TEXT,
  type                 TEXT,
  subtype              TEXT,
  /** The bank_account name we map this Plaid account to in
   *  bank_statement_transactions. Set once, reused on every sync. */
  bank_account_label   TEXT,
  current_balance      NUMERIC(14,2),
  available_balance    NUMERIC(14,2),
  iso_currency_code    TEXT,
  /** Turn off sync for this account without disconnecting the whole
   *  Item (e.g. mortgages, HELOCs you don't want cluttering the
   *  reconciliation view). Disabled accounts are skipped by /sync
   *  but stay visible in the panel so the user can re-enable later. */
  enabled              BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Runtime migration for existing deployments (pre-enabled column).
ALTER TABLE plaid_accounts ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_plaid_accounts_item ON plaid_accounts (item_id);
`;

let setupRan = false;
export async function ensurePlaidSchema(): Promise<void> {
  if (setupRan) return;
  await pool.query(PLAID_SETUP_SQL);
  setupRan = true;
}

// ── Access token encryption ──

function getKey(): Buffer {
  const secret = process.env.PLAID_TOKEN_SECRET || process.env.DATABASE_URL || 'fallback-not-secret';
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptToken(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${enc.toString('base64')}.${tag.toString('base64')}`;
}

export function decryptToken(blob: string): string {
  const [ivB64, encB64, tagB64] = blob.split('.');
  const iv = Buffer.from(ivB64, 'base64');
  const enc = Buffer.from(encB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
  return dec.toString('utf8');
}

export { pool as plaidPool };
