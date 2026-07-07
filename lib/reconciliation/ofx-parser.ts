// OFX / QFX / QBO parser — bank download format (Open Financial Exchange).
//
// All three extensions share the same payload shape: a small SGML/XML
// envelope listing <STMTTRN> elements. QFX (Quicken) and QBO (Quickbooks)
// are proprietary dialects of OFX with extra headers; they parse
// identically once you reach <STMTTRN>.
//
// We don't try to be spec-complete — we just pull the fields we need
// for reconciliation: FITID, DTPOSTED, TRNAMT, NAME, MEMO, CHECKNUM,
// TRNTYPE.

export interface OfxTransaction {
  /** Unique bank-assigned ID. Stable across re-downloads — use for dedup. */
  fitid: string;
  /** YYYY-MM-DD (parsed from DTPOSTED). */
  date: string;
  /** Signed amount — negative = debit, positive = credit. */
  amount: number;
  /** Cleaner of NAME vs MEMO (whichever is populated — both if distinct). */
  description: string;
  /** CHECKNUM or empty. */
  reference: string;
  /** Raw TRNTYPE: CHECK, DEBIT, CREDIT, DEP, ATM, XFER, PAYMENT, etc. */
  trn_type: string;
  /** Running balance if the file carries one. */
  balance: number | null;
}

export interface OfxParseResult {
  bank_id: string;
  account_id: string;
  account_type: string;
  currency: string;
  statement_start?: string;
  statement_end?: string;
  ending_balance: number | null;
  transactions: OfxTransaction[];
}

/**
 * Pull the value of a single-line tag out of an OFX chunk. OFX tags don't
 * always have closing tags (SGML style) — everything up to the next `<`
 * or end of line is the value.
 */
function readTag(chunk: string, tag: string): string {
  const re = new RegExp(`<${tag}>\\s*([^<\\r\\n]*)`, 'i');
  const m = chunk.match(re);
  return m ? m[1].trim() : '';
}

/**
 * Parse an OFX DTPOSTED timestamp into YYYY-MM-DD. Format is
 * YYYYMMDD[HHMMSS[.XXX][tz]] — e.g. 20260421120000.000[-4:EDT].
 */
function parseOfxDate(raw: string): string {
  if (!raw) return '';
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function stripHeaders(text: string): string {
  // OFX files start with either a plain-text header block followed by
  // a blank line and then the <OFX> body, or with XML declarations
  // (OFX 2.x). Skip whatever comes before the first <OFX tag.
  const idx = text.search(/<OFX[\s>]/i);
  return idx > 0 ? text.slice(idx) : text;
}

export function parseOfx(text: string): OfxParseResult {
  const body = stripHeaders(text);

  // Envelope-level fields
  const bankId = readTag(body, 'BANKID');
  const acctId = readTag(body, 'ACCTID');
  const acctType = readTag(body, 'ACCTTYPE');
  const currency = readTag(body, 'CURDEF') || 'USD';
  const stmtStartRaw = readTag(body, 'DTSTART');
  const stmtEndRaw = readTag(body, 'DTEND');

  // Ending balance lives in <LEDGERBAL><BALAMT>X</BALAMT>.
  let endingBalance: number | null = null;
  const ledgerMatch = body.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i);
  if (ledgerMatch) {
    const bal = parseFloat(readTag(ledgerMatch[1], 'BALAMT'));
    if (!isNaN(bal)) endingBalance = bal;
  }

  // Each transaction lives in <STMTTRN>...</STMTTRN>. Some writers omit
  // closing tags — match greedily up to the next opening <STMTTRN or the
  // closing </BANKTRANLIST.
  const txns: OfxTransaction[] = [];
  const trnRe = /<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTRS>|<\/STMTRS>)/gi;
  let m: RegExpExecArray | null;
  while ((m = trnRe.exec(body)) !== null) {
    const chunk = m[1];
    const fitid = readTag(chunk, 'FITID');
    const date = parseOfxDate(readTag(chunk, 'DTPOSTED'));
    const amtRaw = readTag(chunk, 'TRNAMT');
    const amount = amtRaw ? parseFloat(amtRaw) : 0;
    if (!fitid || !date || isNaN(amount)) continue;

    const name = readTag(chunk, 'NAME');
    const memo = readTag(chunk, 'MEMO');
    const checknum = readTag(chunk, 'CHECKNUM');
    const refnum = readTag(chunk, 'REFNUM');
    const srvrTid = readTag(chunk, 'SRVRTID');
    const trnType = readTag(chunk, 'TRNTYPE').toUpperCase();

    txns.push({
      fitid,
      date,
      amount,
      description: mergeNameMemo(name, memo),
      reference: pickReference(checknum, refnum, srvrTid, fitid),
      trn_type: trnType,
      balance: null,
    });
  }

  return {
    bank_id: bankId,
    account_id: acctId,
    account_type: acctType,
    currency,
    statement_start: parseOfxDate(stmtStartRaw) || undefined,
    statement_end: parseOfxDate(stmtEndRaw) || undefined,
    ending_balance: endingBalance,
    transactions: txns,
  };
}

/**
 * Banks splatter the same string across NAME and MEMO with only minor
 * variation ("ACME CORP 12345" / "ACME CORP 123456"). Raw concatenation
 * gives "ACME CORP 12345 — ACME CORP 123456" — noisy. Only merge when
 * the two strings carry genuinely different information; otherwise keep
 * the longer one.
 */
function mergeNameMemo(name: string, memo: string): string {
  const n = (name || '').trim();
  const m = (memo || '').trim();
  if (!n) return m || '(no description)';
  if (!m) return n;
  const nLower = n.toLowerCase();
  const mLower = m.toLowerCase();
  if (nLower === mLower) return n;
  // One is a prefix or contained within the other → keep the longer.
  if (mLower.startsWith(nLower) || nLower.includes(mLower)) {
    return m.length >= n.length ? m : n;
  }
  if (nLower.startsWith(mLower) || mLower.includes(nLower)) {
    return n.length >= m.length ? n : m;
  }
  return `${n} — ${m}`;
}

/**
 * Pick a user-facing reference string. CHECKNUM is the gold standard
 * (paper checks). REFNUM is populated by many banks for ACH / wire.
 * SRVRTID is a bank-server transaction id used on some cards. As a
 * last resort, show the tail of FITID so the user has SOMETHING
 * distinguishing on the row — better than "—".
 */
function pickReference(
  checknum: string,
  refnum: string,
  srvrTid: string,
  fitid: string
): string {
  const c = (checknum || '').trim();
  if (c && c !== '0') return c;
  const r = (refnum || '').trim();
  if (r) return r;
  const s = (srvrTid || '').trim();
  if (s) return s;
  const f = (fitid || '').trim();
  // FITIDs are often long (20+ chars) — show only the last 8 so the
  // column stays readable.
  return f ? f.slice(-8) : '';
}

/**
 * Heuristic: decide whether a file looks like OFX/QFX/QBO based on
 * extension OR content. All three formats include <OFX> somewhere near
 * the top.
 */
export function isOfxFile(filename: string, firstBytes: string): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.ofx') || lower.endsWith('.qfx') || lower.endsWith('.qbo')) return true;
  // Fall back to content sniff for misnamed files
  return /<OFX[\s>]/i.test(firstBytes.slice(0, 2000));
}

/**
 * Given a raw TRNTYPE from OFX, recommend the NetSuite record kind the
 * user will most likely want to create for an unmatched row. This is a
 * hint — the user can still switch tabs in the modal.
 */
export function suggestRecordKind(trnType: string, amount: number): 'check' | 'bill_payment' | 'deposit' {
  const t = (trnType || '').toUpperCase();
  if (amount > 0) return 'deposit';
  // debit-side. CHECK → Check. Everything else (DEBIT/ATM/POS/FEE/XFER/
  // PAYMENT/ACH) default to Check as the catch-all expense entry. The
  // user can flip to Bill Payment in the modal when they recognize the
  // payee as a vendor with open bills.
  if (t === 'CHECK') return 'check';
  return 'check';
}
