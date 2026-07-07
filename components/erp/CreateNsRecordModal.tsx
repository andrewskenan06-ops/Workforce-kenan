'use client';

// CreateNsRecordModal — from an unmatched bank transaction row, create the
// missing NetSuite record (Check, BillPayment, or Deposit) so it pulls
// into the next reconciliation match.
//
// Used by /command-center/bank-reconciliation.

import { useEffect, useMemo, useState } from 'react';
import { X, Loader2, CheckCircle, AlertTriangle, Search, Sparkles, Save } from 'lucide-react';

export interface UnmatchedBankTxn {
  date: string;
  amount: number;         // negative = payment/debit, positive = deposit/credit
  description: string;
  reference?: string;
  /** OFX FITID — lets the server stamp the bank_statement_transactions ledger. */
  fitid?: string;
  /** Hint from the parser for which tab to open by default. */
  suggested_kind?: 'check' | 'bill_payment' | 'deposit';
}

interface COAAccount {
  id: string;
  number: string;
  name: string;
  display_name?: string;
  type: string;
}

interface NsVendor {
  id: string;
  name: string;
  company_name: string;
  email?: string;
}

interface OpenBill {
  bill_id: string;
  bill_number: string;
  trandate: string;
  due_date: string;
  amount: number;
  balance: number;
  memo: string;
}

type RecordKind = 'check' | 'bill_payment' | 'bill_and_pay' | 'deposit' | 'transfer' | 'pay_cc_check';

/** Pre-fill payload for rule-engine / AI / history suggestions. */
export interface RulePrefill {
  rule_id?: number;
  action_kind?: 'check' | 'bill_payment' | 'deposit' | 'mark_matched' | 'skip';
  vendor_id?: string | null;
  vendor_name?: string | null;
  account_id?: string | null;
  account_name?: string | null;
  memo?: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  txn: UnmatchedBankTxn | null;
  /** NS internalid of the bank account (if already resolved). */
  bankAccountId?: string;
  /** Bank account name — used to auto-resolve bank_account_id via /api/netsuite?action=coa&type=bank AND as the dedup key for the bank_statement_transactions ledger. */
  bankAccountName?: string;
  /** Optional pre-fill (from a matched rule, AI suggestion, etc.). Seeds
   * vendor/account/memo/kind so the user can one-click Save. */
  prefill?: RulePrefill | null;
  onSuccess?: (result: {
    kind: RecordKind;
    record_id: string;
    tranid?: string;
  }) => void;
}

/**
 * Deterministic row_hash used by the server to identify CSV rows (no
 * FITID) in bank_statement_transactions. Must mirror the server-side
 * rowHash in /api/reconciliation/parse exactly — first 32 hex of
 * sha256('date|amount|desc_lower|ref_lower').
 */
async function computeRowHash(date: string, amount: number, description: string, reference: string): Promise<string> {
  const s = `${date}|${amount.toFixed(2)}|${(description || '').toLowerCase().trim()}|${(reference || '').toLowerCase().trim()}`;
  const bytes = new TextEncoder().encode(s);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

export default function CreateNsRecordModal({
  open,
  onClose,
  txn,
  bankAccountId: initialBankAccountId,
  bankAccountName,
  prefill,
  onSuccess,
}: Props) {
  const [kind, setKind] = useState<RecordKind>('check');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  // Bank account resolution
  const [bankAccounts, setBankAccounts] = useState<COAAccount[]>([]);
  const [bankAccountId, setBankAccountId] = useState(initialBankAccountId || '');

  // Transfer-specific: the "to" account. For Transfer kind,
  // bankAccountId plays the role of "from account" (money leaves) and
  // transferToAccountId plays "to account" (money lands). Pre-seeded
  // with the current account context so the common case (CC payment
  // landing on the CC you're reconciling) is one-click.
  const [transferToAccountId, setTransferToAccountId] = useState('');

  // pay_cc_check kind: writes a Check drawn FROM a Bank-type account
  // with the expense line pointing at a CC account. Produces the same
  // accounting as a Transfer but as a Check record — lets the user
  // assign a check number / physically print it / attach to a vendor.
  //
  // In this flow the "context" CC account is the TARGET (expense
  // line). bankAccountId is the SOURCE (Bank) — user picks.
  const [payCcTargetAccountId, setPayCcTargetAccountId] = useState('');

  // Expense/deposit account search
  const [accountQuery, setAccountQuery] = useState('');
  const [accountResults, setAccountResults] = useState<COAAccount[]>([]);
  const [lineAccountId, setLineAccountId] = useState('');
  const [lineAccountLabel, setLineAccountLabel] = useState('');

  // Custom segment values for the expense line. cseg1 = Trucks &
  // Loaders Segment, cseg5 = Finance Accounts. Both are GL-impacting
  // segments on transaction lines, so they need to be enterable when
  // we post a Check / CC Charge / Deposit. Lists are loaded once on
  // open from the NS RESTlet and cached for the modal's lifetime.
  interface SegmentValue { id: string; name: string }
  const [trucksLoadersList, setTrucksLoadersList] = useState<SegmentValue[]>([]);
  const [financeAccountsList, setFinanceAccountsList] = useState<SegmentValue[]>([]);
  /** Surfaces why segment dropdowns didn't render — usually a NS
   *  permission gap on the cseg1 / cseg5 custom record types. */
  const [segmentError, setSegmentError] = useState<string | null>(null);
  const [trucksLoadersId, setTrucksLoadersId] = useState('');
  const [financeAccountsId, setFinanceAccountsId] = useState('');

  // Shared fields
  const [tranDate, setTranDate] = useState('');
  const [memo, setMemo] = useState('');
  const [checkNumber, setCheckNumber] = useState('');

  // Check-specific
  const [vendorQuery, setVendorQuery] = useState('');
  const [vendorResults, setVendorResults] = useState<NsVendor[]>([]);
  const [payeeId, setPayeeId] = useState('');
  const [payeeLabel, setPayeeLabel] = useState('');
  const [payeeNameFallback, setPayeeNameFallback] = useState('');

  // BillPayment-specific
  const [openBills, setOpenBills] = useState<OpenBill[]>([]);
  const [loadingBills, setLoadingBills] = useState(false);
  const [appliedBills, setAppliedBills] = useState<Record<string, number>>({});

  // AI Fill
  const [aiBusy, setAiBusy] = useState(false);
  const [aiReasoning, setAiReasoning] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<'high' | 'medium' | 'low' | null>(null);

  // Save-as-rule state — after a successful create, offer to save this
  // as a rule so recurring patterns auto-suggest next time.
  const [rulePattern, setRulePattern] = useState('');
  const [savingRule, setSavingRule] = useState(false);
  const [ruleSaved, setRuleSaved] = useState(false);

  // COA sync diagnostics — surfaces what went wrong if the bank/CC
  // dropdown comes back empty so the user isn't stuck staring at a
  // blank select. Lets them manually retry without leaving the modal.
  const [coaSyncing, setCoaSyncing] = useState(false);
  const [coaError, setCoaError] = useState<string | null>(null);
  const [coaTried, setCoaTried] = useState(false);

  const forceSyncCoa = async () => {
    setCoaSyncing(true);
    setCoaError(null);
    try {
      const syncRes = await fetch('/api/netsuite?action=sync-coa');
      const syncJson = await syncRes.json();
      if (!syncJson.success) {
        setCoaError(syncJson.error || 'NetSuite COA sync failed — check credentials + RESTlet permissions');
        return;
      }
      // Re-fetch bank + CC accounts using the same broad filter as the
      // initial open-effect. Falls back to all-types if bank/CC is
      // somehow empty after sync.
      const r1 = await fetch(`/api/netsuite?action=coa&type=${encodeURIComponent('bank,credit card,creditcard')}`);
      const j1 = await r1.json();
      let accts: COAAccount[] = j1.accounts || [];
      if (!accts.length) {
        const r2 = await fetch('/api/netsuite?action=coa');
        const j2 = await r2.json();
        accts = j2.accounts || [];
      }
      setBankAccounts(accts);
      if (accts.length === 0) {
        setCoaError(`Synced ${syncJson.synced || 0} accounts from NetSuite but none are Bank/CreditCard type. Check the search filter in search_chart_of_accounts on the RESTlet.`);
      } else if (!bankAccountId && bankAccountName) {
        const named = accts.find(a =>
          a.name.toLowerCase().includes(bankAccountName.toLowerCase()) ||
          (a.display_name || '').toLowerCase().includes(bankAccountName.toLowerCase())
        );
        if (named) setBankAccountId(named.id);
      }
    } catch (e) {
      setCoaError(e instanceof Error ? e.message : 'Sync failed');
    } finally {
      setCoaSyncing(false);
      setCoaTried(true);
    }
  };

  // History — prior NS transactions that look like this one
  interface HistoryMatch {
    label: string;
    vendor_name: string | null;
    vendor_id: string | null;
    account_id: string | null;
    account_name: string | null;
    count: number;
    avg_amount: number;
    last_date: string;
    suggested_kind: string | null;
  }
  const [history, setHistory] = useState<HistoryMatch[]>([]);
  const [historyBusy, setHistoryBusy] = useState(false);

  const absAmount = useMemo(() => (txn ? Math.abs(txn.amount) : 0), [txn]);

  // ── Reset & seed when opened ──
  useEffect(() => {
    if (!open || !txn) return;
    setError(null);
    setOk(null);
    setBusy(false);
    setTranDate(txn.date || new Date().toISOString().slice(0, 10));
    setMemo(
      [txn.description, txn.reference ? `ref:${txn.reference}` : '']
        .filter(Boolean)
        .join(' — ')
    );
    setCheckNumber(txn.reference || '');
    // Prefer the parser's hint (OFX TRNTYPE-based); otherwise fall back
    // to amount sign.
    setKind(txn.suggested_kind || (txn.amount < 0 ? 'check' : 'deposit'));
    // Only force-reset bankAccountId when a new initialBankAccountId
    // was passed. Otherwise preserve the user's (or auto-loader's)
    // current selection so opening the modal on the next row in the
    // same account keeps Chase-2419 / whatever already selected,
    // instead of flashing empty while the loader re-fetches.
    if (initialBankAccountId) setBankAccountId(initialBankAccountId);
    setLineAccountId('');
    setLineAccountLabel('');
    setAccountQuery('');
    setAccountResults([]);
    setTrucksLoadersId('');
    setFinanceAccountsId('');
    setVendorQuery('');
    setVendorResults([]);
    setPayeeId('');
    setPayeeLabel('');
    setPayeeNameFallback('');
    setAppliedBills({});
    setOpenBills([]);
    setAiBusy(false);
    setAiReasoning(null);
    setAiConfidence(null);
    setHistory([]);
    setRulePattern('');
    setRuleSaved(false);
    setSavingRule(false);

    // Apply rule / AI / history prefill. Runs after the base seed so
    // prefilled fields win over the txn defaults. Vendor lookup happens
    // async — pre-fill the label immediately for a responsive feel.
    if (prefill) {
      if (prefill.action_kind === 'check' || prefill.action_kind === 'bill_payment' || prefill.action_kind === 'deposit') {
        setKind(prefill.action_kind);
      }
      if (prefill.account_id) {
        setLineAccountId(prefill.account_id);
      }
      if (prefill.account_name) {
        setLineAccountLabel(prefill.account_name);
      }
      if (prefill.vendor_id) {
        setPayeeId(prefill.vendor_id);
      }
      if (prefill.vendor_name) {
        setPayeeLabel(prefill.vendor_name);
        setPayeeNameFallback(prefill.vendor_name);
      }
      if (prefill.memo) {
        setMemo(prefill.memo);
      }

      // If vendor name was supplied without an ID, resolve it via NS
      // live search — same pattern as applyHistoryMatch.
      if (prefill.vendor_name && !prefill.vendor_id) {
        (async () => {
          try {
            const res = await fetch(`/api/netsuite?action=vendors&search=${encodeURIComponent(prefill.vendor_name!)}`);
            const json = await res.json();
            const exact = (json.vendors || []).find((v: NsVendor) =>
              v.name.toLowerCase() === prefill.vendor_name!.toLowerCase() ||
              (v.company_name || '').toLowerCase() === prefill.vendor_name!.toLowerCase()
            ) || (json.vendors || [])[0];
            if (exact) {
              setPayeeId(exact.id);
              setPayeeLabel(exact.name + (exact.company_name ? ` (${exact.company_name})` : ''));
            }
          } catch { /* ignore */ }
        })();
      }
      // Similar for account name → id.
      if (prefill.account_name && !prefill.account_id) {
        (async () => {
          try {
            const res = await fetch(`/api/netsuite?action=coa&search=${encodeURIComponent(prefill.account_name!)}`);
            const json = await res.json();
            const exact = (json.accounts || []).find((a: COAAccount) =>
              (a.name || '').toLowerCase() === prefill.account_name!.toLowerCase() ||
              (a.display_name || '').toLowerCase() === prefill.account_name!.toLowerCase()
            ) || (json.accounts || [])[0];
            if (exact) {
              setLineAccountId(exact.id);
              setLineAccountLabel(exact.display_name || exact.name || prefill.account_name!);
            }
          } catch { /* ignore */ }
        })();
      }
    }
  }, [open, txn, initialBankAccountId, prefill]);

  // Fetch prior NS transactions similar to this bank row — runs in the
  // background on open so the "Past entries" panel is ready immediately.
  useEffect(() => {
    if (!open || !txn) return;
    let cancelled = false;
    setHistoryBusy(true);
    (async () => {
      try {
        const res = await fetch('/api/reconciliation/similar-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description: txn.description,
            amount: txn.amount,
          }),
        });
        const json = await res.json();
        if (!cancelled && json.success) {
          setHistory(json.matches || []);
        }
      } catch { /* ignore */ }
      finally { if (!cancelled) setHistoryBusy(false); }
    })();
    return () => { cancelled = true; };
  }, [open, txn]);

  /** One-click pre-fill from a prior matching transaction. */
  const applyHistoryMatch = async (h: HistoryMatch) => {
    if (h.suggested_kind === 'check' || h.suggested_kind === 'bill_payment' || h.suggested_kind === 'deposit') {
      setKind(h.suggested_kind);
    }
    if (h.account_id) {
      setLineAccountId(h.account_id);
      setLineAccountLabel(h.account_name || '');
      setAccountQuery('');
      setAccountResults([]);
    }
    if (h.vendor_name) {
      // Resolve to NS vendor internalid via live search
      try {
        const res = await fetch(`/api/netsuite?action=vendors&search=${encodeURIComponent(h.vendor_name)}`);
        const json = await res.json();
        const exact = (json.vendors || []).find((v: NsVendor) =>
          v.name.toLowerCase() === h.vendor_name!.toLowerCase() ||
          (v.company_name || '').toLowerCase() === h.vendor_name!.toLowerCase()
        ) || (json.vendors || [])[0];
        if (exact) {
          setPayeeId(exact.id);
          setPayeeLabel(`${exact.name}${exact.company_name && exact.company_name !== exact.name ? ` (${exact.company_name})` : ''}`);
          setVendorQuery('');
          setVendorResults([]);
        } else {
          setPayeeNameFallback(h.vendor_name);
        }
      } catch { setPayeeNameFallback(h.vendor_name); }
    }
    setAiReasoning(`Matched from history — seen ${h.count}x, last on ${h.last_date}`);
    setAiConfidence(h.count >= 3 ? 'high' : h.count >= 2 ? 'medium' : 'low');
  };

  // ── Load bank + credit card accounts on open ──
  //
  // Pulls BOTH type=bank and type=creditcard so the Account dropdown
  // works for CC reconciliation (e.g. Chase Ink), not just operating
  // bank accounts. The COA endpoint reads from a local cache table;
  // if it's empty we auto-sync from NetSuite and retry.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        let accounts: COAAccount[] = [];
        const firstRes = await fetch(`/api/netsuite?action=coa&type=${encodeURIComponent('bank,credit card,creditcard')}`);
        const firstJson = await firstRes.json();
        accounts = firstJson.accounts || [];

        if (accounts.length === 0) {
          // Cache is empty — sync from NetSuite and retry.
          await fetch('/api/netsuite?action=sync-coa').catch(() => {});
          const retryRes = await fetch(`/api/netsuite?action=coa&type=${encodeURIComponent('bank,credit card,creditcard')}`);
          const retryJson = await retryRes.json();
          accounts = retryJson.accounts || [];
        }

        if (cancelled) return;
        setBankAccounts(accounts);
        // NS account names commonly prefix the number ("2406 Chase-2311")
        // while COA cache stores just the name ("Chase-2311"). Normalize
        // by stripping leading digits/punct so both sides compare cleanly.
        // Also honor an exact-prefix-by-number match since that's the
        // canonical identifier.
        const norm = (s: string) => (s || '')
          .toLowerCase()
          .replace(/^[\d\s\-:—]+/, '')
          .trim();
        const hay = bankAccountName || '';
        const hayNorm = norm(hay);
        const named = hayNorm
          ? accounts.find(a => {
              const byName = norm(a.name);
              const byDisplay = norm(a.display_name || '');
              const byNumber = String(a.number || '').toLowerCase();
              return (byName && byName === hayNorm)
                || (byDisplay && byDisplay === hayNorm)
                || (byName && hayNorm.includes(byName))
                || (byName && byName.includes(hayNorm))
                || (byNumber && hay.toLowerCase().startsWith(byNumber));
            })
          : null;
        if (accounts.length > 0) {
          // Reset to the named match when:
          //   - no current selection, OR
          //   - the current selection isn't in the fresh account list
          //     (stale from a prior session), OR
          //   - the current selection is valid but doesn't match the
          //     current bankAccountName (user switched account tabs
          //     while the modal was also used on another context).
          const current = accounts.find(a => a.id === bankAccountId);
          const currentMatches = current && named && current.id === named.id;
          if (!current || (named && !currentMatches)) {
            setBankAccountId((named || accounts[0]).id);
          }
        }
        // For Transfer kind, the current account is the "to" side by
        // default (user is looking at Chase-2419 and wants to record a
        // payment landing here). Falls back to first account if the
        // named lookup fails.
        if (named && !transferToAccountId) {
          setTransferToAccountId(named.id);
        }
        // Auto-switch to pay_cc_check kind when we land on a CC + the
        // bank row is positive (typical CC payment). User asked for a
        // Check-based path (vs Transfer) so they can assign check
        // numbers and attach payee info. Transfer still available as
        // an alt tab.
        if (named && /credit/i.test(named.type || '') && txn && txn.amount > 0 && kind === 'deposit') {
          setKind('pay_cc_check');
          setPayCcTargetAccountId(named.id);
          // Clear bankAccountId so user picks the FROM bank account
          // (the CC account is now the TARGET, not the source).
          setBankAccountId('');
        }
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bankAccountName]);

  // ── Account typeahead (debit side for check / credit side for deposit) ──
  //
  // For `deposit` kind the credit side is typically another bank or
  // CC (CC payment: Chase ← SouthState) or an income account. Seed
  // the list with bank+CC accounts when the query is empty so the
  // user sees options without typing. For `check`/`bill_payment` the
  // debit side is an expense account — keep the old typeahead-only
  // behavior since showing every expense at once is noisy.
  useEffect(() => {
    if (!open) return;
    if (accountQuery && accountQuery.length >= 2) {
      let cancelled = false;
      const t = setTimeout(async () => {
        try {
          // Debit-side accounts vary by record kind:
          //   - deposit: no filter (income, bank-source-account, etc.)
          //   - check / bill_and_pay / pay_cc_check: expense is most
          //     common, but liability matters for loan paydowns (SBA,
          //     equipment loans), fixed asset for capital purchases,
          //     COGS / other expense for direct material costs.
          const type = kind === 'deposit'
            ? ''
            : 'expense,liability,fixedasset,cogs,other expense';
          const params = new URLSearchParams({ action: 'coa', search: accountQuery });
          if (type) params.set('type', type);
          const res = await fetch(`/api/netsuite?${params}`);
          const json = await res.json();
          if (!cancelled) setAccountResults(json.accounts || []);
        } catch { /* ignore */ }
      }, 250);
      return () => { cancelled = true; clearTimeout(t); };
    }
    if (kind === 'deposit' && bankAccounts.length > 0) {
      // Default suggestions for CC/bank payment reconciliation: show
      // the loaded bank+CC list so one click picks the source account.
      setAccountResults(bankAccounts);
    } else {
      setAccountResults([]);
    }
  }, [accountQuery, kind, open, bankAccounts]);

  // ── Vendor typeahead ──
  //
  // Fires for every kind that renders the Payee field: check,
  // bill_payment, bill_and_pay, pay_cc_check. Previously was gated
  // to check + bill_payment only, so typing a vendor on the other
  // kinds produced no dropdown. Debounced 200ms (down from 250 for
  // snappier feel). One char is enough to start searching — NS
  // ranks matches well even on short prefixes.
  useEffect(() => {
    if (!open) return;
    const needsVendor = kind === 'check' || kind === 'bill_payment'
      || kind === 'bill_and_pay' || kind === 'pay_cc_check';
    if (!needsVendor) return;
    if (!vendorQuery || vendorQuery.length < 1) {
      setVendorResults([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/netsuite?action=vendors&search=${encodeURIComponent(vendorQuery)}`);
        const json = await res.json();
        if (!cancelled) {
          if (json.success && json.vendors) {
            setVendorResults(json.vendors);
          } else if (json.error) {
            console.error('[Vendor Search]', json.error);
            setVendorResults([]);
          } else {
            setVendorResults(json.vendors || []);
          }
        }
      } catch (e) {
        console.error('[Vendor Search Exception]', e);
        if (!cancelled) setVendorResults([]);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [vendorQuery, kind, open]);

  // ── Load open bills when vendor picked in bill_payment mode ──
  useEffect(() => {
    if (!open || kind !== 'bill_payment' || !payeeId) {
      setOpenBills([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingBills(true);
      try {
        const res = await fetch(`/api/reconciliation/open-bills?vendor_id=${encodeURIComponent(payeeId)}`);
        const json = await res.json();
        if (cancelled) return;
        if (json.success) {
          setOpenBills(json.bills || []);
          // Auto-select bills up to the bank txn amount, oldest first
          const bills: OpenBill[] = [...(json.bills || [])].sort((a, b) =>
            (a.trandate || '').localeCompare(b.trandate || '')
          );
          const remaining = absAmount;
          let left = remaining;
          const auto: Record<string, number> = {};
          for (const b of bills) {
            if (left <= 0.01) break;
            const apply = Math.min(b.balance, left);
            if (apply > 0.01) {
              auto[b.bill_id] = Math.round(apply * 100) / 100;
              left = Math.round((left - apply) * 100) / 100;
            }
          }
          setAppliedBills(auto);
        } else {
          setError(json.error || 'Failed to load open bills');
        }
      } catch (e: any) {
        setError(e.message || 'Failed to load open bills');
      } finally {
        setLoadingBills(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, kind, payeeId, absAmount]);

  // Load custom segment values (cseg1 Trucks & Loaders, cseg5 Finance
  // Accounts) once per open. Both lists are short (a few dozen
  // values each) so we pull them in parallel and cache for the
  // modal's lifetime — no debounced typeahead needed.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSegmentError(null);
    (async () => {
      try {
        const [tlRes, faRes] = await Promise.all([
          fetch('/api/netsuite?action=segments&segment=cseg1'),
          fetch('/api/netsuite?action=segments&segment=cseg5'),
        ]);
        const tlJson = await tlRes.json();
        const faJson = await faRes.json();
        if (cancelled) return;
        if (tlJson.success) setTrucksLoadersList(tlJson.values || []);
        if (faJson.success) setFinanceAccountsList(faJson.values || []);
        // Surface the failure reason so the user can fix it instead of
        // wondering why the segment dropdowns silently disappeared.
        const errors: string[] = [];
        if (!tlJson.success && tlJson.error) errors.push(`Trucks & Loaders (cseg1): ${tlJson.error}`);
        if (!faJson.success && faJson.error) errors.push(`Finance Accounts (cseg5): ${faJson.error}`);
        if (errors.length > 0) setSegmentError(errors.join(' · '));
      } catch (e) {
        if (!cancelled) setSegmentError(e instanceof Error ? e.message : 'Network error loading segments');
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  // Auto-seed Finance Accounts segment from the bank/CC account
  // we're posting to — Capital One Spark 5666 → CapitalOne-5666,
  // Chase 2311 → Chase-2311, etc. Saves the user a click on the
  // overwhelmingly common case where finance segment == bank account.
  useEffect(() => {
    if (!open || financeAccountsList.length === 0 || !bankAccountId) return;
    const selected = bankAccounts.find(a => a.id === bankAccountId);
    if (!selected) return;
    // Pull the digits off the end of the account name (most CLS bank/CC
    // accounts are named e.g. "Chase-2311" / "Capital One Spark 5666").
    const haystack = `${selected.name || ''} ${selected.display_name || ''}`.toLowerCase();
    const masks = haystack.match(/\d{4,}/g) || [];
    const match = financeAccountsList.find(v => {
      const name = (v.name || '').toLowerCase();
      return masks.some(m => name.includes(m));
    });
    if (match && !financeAccountsId) {
      setFinanceAccountsId(match.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bankAccountId, financeAccountsList, bankAccounts]);

  // Auto-apply saved rule on open — when the modal opens on a bank
  // row whose description matches an existing rule for this bank
  // account, silently pre-fill vendor/account/memo/kind. This
  // complements the auto-save-as-rule below: the rule is saved on
  // the first Create, then pre-fills on every subsequent match
  // without requiring the user to click the Apply Rule button or
  // even to re-run /match.
  useEffect(() => {
    if (!open || !txn || !bankAccountName) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/reconciliation/rules?account=${encodeURIComponent(bankAccountName)}`);
        const json = await res.json();
        if (cancelled || !json.success || !Array.isArray(json.rules)) return;
        const desc = (txn.description || '').toLowerCase();
        const amt = txn.amount;
        interface RuleRow {
          enabled: boolean;
          pattern: string;
          pattern_kind: string;
          amount_min: number | null;
          amount_max: number | null;
          action_kind: string;
          default_vendor_id: string | null;
          default_vendor_name: string | null;
          default_account_id: string | null;
          default_account_name: string | null;
          default_memo: string | null;
          name: string | null;
        }
        const matched = (json.rules as RuleRow[]).find(r => {
          if (!r.enabled) return false;
          const pat = (r.pattern || '').toLowerCase();
          if (!pat) return false;
          let hit = false;
          switch (r.pattern_kind) {
            case 'equals': hit = desc === pat; break;
            case 'starts_with': hit = desc.startsWith(pat); break;
            case 'regex':
              try { hit = new RegExp(r.pattern, 'i').test(txn.description); }
              catch { hit = false; }
              break;
            default: hit = desc.includes(pat);
          }
          if (!hit) return false;
          if (r.amount_min != null && amt < Number(r.amount_min)) return false;
          if (r.amount_max != null && amt > Number(r.amount_max)) return false;
          return true;
        });
        if (!matched || cancelled) return;
        // Don't clobber an explicit prefill passed from the caller.
        if (prefill) return;
        if (matched.action_kind === 'check' || matched.action_kind === 'bill_payment' || matched.action_kind === 'deposit') {
          setKind(matched.action_kind);
        }
        if (matched.default_account_id) setLineAccountId(matched.default_account_id);
        if (matched.default_account_name) setLineAccountLabel(matched.default_account_name);
        if (matched.default_vendor_id) setPayeeId(matched.default_vendor_id);
        if (matched.default_vendor_name) {
          setPayeeLabel(matched.default_vendor_name);
          setPayeeNameFallback(matched.default_vendor_name);
        }
        if (matched.default_memo) setMemo(matched.default_memo);
        setAiReasoning(`Auto-applied rule: "${matched.name || matched.pattern}"`);
        setAiConfidence('high');
      } catch { /* ignore — user can still fill manually */ }
    })();
    return () => { cancelled = true; };
  }, [open, txn, bankAccountName, prefill]);

  // Auto-save-as-rule: when `ok` flips from null to a success string,
  // silently POST a rule derived from the current txn description +
  // kind + vendor/account. No button click required — the system
  // learns every time the user posts to NS. Fires exactly once per
  // successful create (ruleSaved guard prevents re-fire on re-render).
  // Inlined (not calling saveAsRule) because saveAsRule is defined
  // after the early-return gate below.
  useEffect(() => {
    if (!open || !txn || !ok || ruleSaved) return;
    const autoPattern = txn.description
      ? txn.description
          .replace(/\s*\d{6,}\s*/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120)
      : '';
    if (!autoPattern) return;
    const kindForRule = kind === 'bill_and_pay' ? 'bill_payment' : kind;
    void (async () => {
      try {
        const res = await fetch('/api/reconciliation/rules', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bank_account: bankAccountName || null,
            name: payeeLabel || payeeNameFallback || autoPattern,
            pattern: autoPattern,
            pattern_kind: 'contains',
            action_kind: kindForRule,
            default_vendor_id: payeeId || null,
            default_vendor_name: payeeLabel || payeeNameFallback || null,
            default_account_id: lineAccountId || null,
            default_account_name: lineAccountLabel || null,
            default_memo: memo || null,
            enabled: true,
          }),
        });
        const json = await res.json();
        if (json.success) {
          setRuleSaved(true);
          // eslint-disable-next-line no-console
          console.log('[CreateNsRecord] auto-saved rule:', autoPattern);
        }
      } catch { /* silent — user can still save manually */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ok, open, txn, ruleSaved]);

  if (!open || !txn) return null;

  const appliedTotal = Object.values(appliedBills).reduce((s, n) => s + n, 0);
  const isDebit = txn.amount < 0;
  // NetSuite's Deposit record requires the "deposit to" field to be a
  // Bank-type account, not Credit Card. If the user is recording a CC
  // payment (e.g. a positive row on a Chase CC account), a Deposit
  // with the CC account as target throws "Invalid Field Value for the
  // following field: account". The right record is a Transfer, which
  // we haven't built yet — block it with a clear message instead of
  // letting NS reject at post time.
  const selectedBank = bankAccounts.find(a => a.id === bankAccountId);
  const selectedBankIsCC = !!selectedBank && /credit/i.test(selectedBank.type || '');
  const depositToCCBlock = kind === 'deposit' && selectedBankIsCC;

  /** Extract a rule-pattern candidate from a bank description. Strips
   * trailing numeric IDs/dates that vary per transaction so the pattern
   * generalizes to future rows. e.g.
   *   "SOUTHSTATE SERVICE CHARGE 20260415" → "SOUTHSTATE SERVICE CHARGE"
   *   "WIRE FEE INTL 482103"               → "WIRE FEE INTL" */
  const derivePattern = (desc: string): string => {
    if (!desc) return '';
    // Strip long digit runs (6+ — usually IDs/dates) and trim whitespace.
    return desc
      .replace(/\s*\d{6,}\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
  };

  /** Persist the current entry as a rule. Auto-fired on every
   * successful Create so the system learns without any click. Also
   * exposed as a manual button. Idempotent-ish — safe to call
   * repeatedly; /rules POST upserts on (bank_account, pattern). */
  const saveAsRule = async (opts?: { silent?: boolean; explicitPattern?: string }) => {
    const patternToUse = (opts?.explicitPattern ?? rulePattern ?? '').trim()
      || (txn ? derivePattern(txn.description) : '');
    if (!patternToUse) return;
    if (!opts?.silent) setSavingRule(true);
    try {
      const res = await fetch('/api/reconciliation/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account: bankAccountName || null,
          name: payeeLabel || payeeNameFallback || patternToUse,
          pattern: patternToUse,
          pattern_kind: 'contains',
          action_kind: kind === 'bill_and_pay' ? 'bill_payment' : kind,
          default_vendor_id: payeeId || null,
          default_vendor_name: payeeLabel || payeeNameFallback || null,
          default_account_id: lineAccountId || null,
          default_account_name: lineAccountLabel || null,
          default_memo: memo || null,
          enabled: true,
        }),
      });
      const json = await res.json();
      if (json.success) {
        setRuleSaved(true);
        if (opts?.silent) {
          // eslint-disable-next-line no-console
          console.log('[CreateNsRecord] auto-saved rule:', patternToUse);
        }
      } else if (!opts?.silent) {
        setError(json.error || 'Rule save failed');
      }
    } catch (e) {
      if (!opts?.silent) setError(e instanceof Error ? e.message : 'Rule save failed');
    } finally {
      if (!opts?.silent) setSavingRule(false);
    }
  };

  const selectVendor = (v: NsVendor) => {
    setPayeeId(v.id);
    setPayeeLabel(`${v.name}${v.company_name && v.company_name !== v.name ? ` (${v.company_name})` : ''}`);
    setVendorQuery('');
    setVendorResults([]);
  };

  const selectAccount = (a: COAAccount) => {
    setLineAccountId(a.id);
    setLineAccountLabel(`${a.number ? a.number + ' — ' : ''}${a.name}`);
    setAccountQuery('');
    setAccountResults([]);
  };

  /**
   * Ask Claude to analyze this bank row and pre-fill the form. Uses
   * /api/reconciliation/ai-suggest which pulls candidate vendors + COA
   * from NetSuite, picks the best match, and for bill_payment also
   * pre-selects which open bills to apply.
   */
  const runAiFill = async () => {
    if (!txn) return;
    setAiBusy(true);
    setError(null);
    setAiReasoning(null);
    setAiConfidence(null);
    try {
      const res = await fetch('/api/reconciliation/ai-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_row: {
            date: txn.date,
            amount: txn.amount,
            description: txn.description,
            reference: txn.reference,
            trn_type: (txn as { trn_type?: string }).trn_type,
            fitid: txn.fitid,
          },
          bank_account: bankAccountName,
        }),
      });
      const json = await res.json();
      if (!json.success) {
        setError(json.error || 'AI Fill failed');
        return;
      }
      const s = json.suggestion;
      setAiReasoning(s.reasoning || null);
      setAiConfidence(s.confidence || null);
      if (s.kind) setKind(s.kind);
      if (s.memo) setMemo(s.memo);

      if (s.vendor) {
        setPayeeId(s.vendor.id);
        setPayeeLabel(
          `${s.vendor.name}${s.vendor.company_name && s.vendor.company_name !== s.vendor.name ? ` (${s.vendor.company_name})` : ''}`
        );
        setVendorQuery('');
        setVendorResults([]);
      } else if (s.payee_name_hint) {
        setPayeeNameFallback(s.payee_name_hint);
      }

      if (s.account) {
        setLineAccountId(s.account.id);
        setLineAccountLabel(`${s.account.number ? s.account.number + ' — ' : ''}${s.account.name}`);
        setAccountQuery('');
        setAccountResults([]);
      }

      if (s.kind === 'bill_payment' && Array.isArray(s.applied_bills) && s.applied_bills.length > 0) {
        const bills: Record<string, number> = {};
        for (const b of s.applied_bills) bills[b.bill_id] = b.amount_applied;
        setAppliedBills(bills);
        // The open bills panel also needs the list loaded so the rows
        // render; the existing effect will fire when payeeId is set.
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'AI Fill failed');
    } finally {
      setAiBusy(false);
    }
  };

  const submit = async () => {
    setError(null);
    setOk(null);
    if (!bankAccountId) {
      setError('Pick a bank account');
      return;
    }
    if (!tranDate) {
      setError('Date required');
      return;
    }

    // Compute the persistent-ledger key once up front.
    const bankRowHash = txn.fitid
      ? undefined
      : await computeRowHash(txn.date, txn.amount, txn.description, txn.reference || '');
    const tracking = {
      bank_account: bankAccountName,
      bank_fitid: txn.fitid,
      bank_row_hash: bankRowHash,
    };

    try {
      setBusy(true);
      if (kind === 'check') {
        if (!lineAccountId) {
          setError('Pick an expense account');
          return;
        }
        // NS Check rejects CC accounts at the `account` field. When
        // the selected bank account is a Credit Card, auto-route to
        // the CC Charge endpoint (same shape, different NS record
        // type under the hood).
        if (selectedBankIsCC) {
          const ccRes = await fetch('/api/reconciliation/create-credit-card-charge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bank_account_id: bankAccountId,
              trandate: tranDate,
              payee_id: payeeId || undefined,
              payee_name: payeeId ? undefined : payeeNameFallback || undefined,
              tranid: checkNumber || undefined,
              memo,
              expense_lines: [{
                account_id: lineAccountId,
                amount: absAmount,
                cseg1_id: trucksLoadersId || undefined,
                cseg5_id: financeAccountsId || undefined,
              }],
              bank_txn_ref: txn.reference,
              ...tracking,
            }),
          });
          const ccJson = await ccRes.json();
          if (!ccJson.success) {
            setError(ccJson.error || 'CC Charge creation failed');
            return;
          }
          setOk(`Credit Card Charge ${ccJson.tranid || ccJson.charge_id} created`);
          onSuccess?.({ kind: 'check', record_id: ccJson.charge_id, tranid: ccJson.tranid });
          return;
        }
        const res = await fetch('/api/reconciliation/create-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bank_account_id: bankAccountId,
            payee_id: payeeId || undefined,
            payee_name: payeeId ? undefined : payeeNameFallback || undefined,
            payee_type: 'vendor',
            check_date: tranDate,
            check_number: checkNumber || undefined,
            memo,
            expense_lines: [{
              account_id: lineAccountId,
              amount: absAmount,
              cseg1_id: trucksLoadersId || undefined,
              cseg5_id: financeAccountsId || undefined,
            }],
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Check creation failed');
          return;
        }
        setOk(`Check ${json.tranid || json.check_id} created`);
        onSuccess?.({ kind: 'check', record_id: json.check_id, tranid: json.tranid });
      } else if (kind === 'deposit') {
        if (!lineAccountId) {
          setError('Pick an income/credit account');
          return;
        }
        const res = await fetch('/api/reconciliation/create-deposit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bank_account_id: bankAccountId,
            deposit_date: tranDate,
            memo,
            other_lines: [{
              account_id: lineAccountId,
              amount: absAmount,
              cseg1_id: trucksLoadersId || undefined,
              cseg5_id: financeAccountsId || undefined,
            }],
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Deposit creation failed');
          return;
        }
        setOk(`Deposit ${json.tranid || json.deposit_id} created`);
        onSuccess?.({ kind: 'deposit', record_id: json.deposit_id, tranid: json.tranid });
      } else if (kind === 'pay_cc_check') {
        if (!bankAccountId) {
          setError('Pick the bank account paying the card');
          return;
        }
        if (!payCcTargetAccountId) {
          setError('Pick the CC account being paid');
          return;
        }
        if (bankAccountId === payCcTargetAccountId) {
          setError('Bank and CC must differ');
          return;
        }
        // Writes a Check drawn from the paying bank with the expense
        // line targeting the CC account. Net accounting: credit bank,
        // debit CC liability (reduces amount owed). Check record
        // carries a tranid / check number the user can assign.
        const res = await fetch('/api/reconciliation/create-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bank_account_id: bankAccountId,
            payee_id: payeeId || undefined,
            payee_name: payeeId ? undefined : payeeNameFallback || undefined,
            payee_type: 'vendor',
            check_date: tranDate,
            check_number: checkNumber || undefined,
            memo,
            expense_lines: [{
              account_id: payCcTargetAccountId,
              amount: absAmount,
              cseg1_id: trucksLoadersId || undefined,
              cseg5_id: financeAccountsId || undefined,
            }],
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'CC payment check failed');
          return;
        }
        setOk(`Check ${json.tranid || json.check_id} created — paid CC from bank`);
        onSuccess?.({ kind: 'check', record_id: json.check_id, tranid: json.tranid });
      } else if (kind === 'transfer') {
        if (!bankAccountId) {
          setError('Pick a From account (where the money leaves)');
          return;
        }
        if (!transferToAccountId) {
          setError('Pick a To account (where the money lands)');
          return;
        }
        if (bankAccountId === transferToAccountId) {
          setError('From and To must be different accounts');
          return;
        }
        const res = await fetch('/api/reconciliation/create-transfer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from_account_id: bankAccountId,
            to_account_id: transferToAccountId,
            amount: absAmount,
            trandate: tranDate,
            memo,
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Transfer creation failed');
          return;
        }
        setOk(`Transfer ${json.tranid || json.transfer_id} created`);
        onSuccess?.({ kind: 'transfer' as RecordKind, record_id: json.transfer_id, tranid: json.tranid });
      } else if (kind === 'bill_payment') {
        if (!payeeId) {
          setError('Pick a vendor');
          return;
        }
        const apps = Object.entries(appliedBills)
          .filter(([, amt]) => amt > 0)
          .map(([bill_id, amount_applied]) => ({ bill_id, amount_applied }));
        if (apps.length === 0) {
          setError('Apply to at least one bill');
          return;
        }
        if (Math.abs(appliedTotal - absAmount) > 0.01) {
          setError(
            `Applied total ${appliedTotal.toFixed(2)} does not equal bank amount ${absAmount.toFixed(2)}`
          );
          return;
        }
        const res = await fetch('/api/reconciliation/create-bill-payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vendor_id: payeeId,
            bank_account_id: bankAccountId,
            payment_date: tranDate,
            check_number: checkNumber || undefined,
            memo,
            applications: apps,
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Bill payment failed');
          return;
        }
        setOk(`Payment ${json.tranid || json.payment_id} created — ${json.bills_applied} bill(s)`);
        onSuccess?.({ kind: 'bill_payment', record_id: json.payment_id, tranid: json.tranid });
      } else if (kind === 'bill_and_pay') {
        if (!payeeId) {
          setError('Pick a vendor');
          return;
        }
        if (!lineAccountId) {
          setError('Pick an expense account');
          return;
        }
        const res = await fetch('/api/reconciliation/create-bill-and-pay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vendor_id: payeeId,
            bank_account_id: bankAccountId,
            trandate: tranDate,
            invoice_number: checkNumber || undefined,
            memo,
            expense_lines: [{
              account_id: lineAccountId,
              amount: absAmount,
              memo,
              cseg1_id: trucksLoadersId || undefined,
              cseg5_id: financeAccountsId || undefined,
            }],
            bank_txn_ref: txn.reference,
            ...tracking,
          }),
        });
        const json = await res.json();
        if (!json.success) {
          setError(json.error || 'Bill + Pay failed');
          return;
        }
        setOk(`Bill ${json.bill_number} + Payment ${json.payment_tranid || json.payment_id} created`);
        onSuccess?.({ kind: 'bill_payment', record_id: json.payment_id, tranid: json.payment_tranid });
      }
    } catch (e: any) {
      setError(e.message || 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 sticky top-0 bg-white rounded-t-2xl">
          <div>
            <h3 className="text-base font-semibold text-cls-navy">Create in NetSuite</h3>
            <p className="text-xs text-gray-500 mt-0.5 truncate max-w-[450px]">
              {txn.date} · {isDebit ? '-' : '+'}${absAmount.toFixed(2)} · {txn.description}
            </p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Record kind tabs + AI Fill */}
        <div className="px-5 pt-4 flex items-center gap-3 flex-wrap">
          <div className="flex gap-1 bg-gray-100 rounded-lg p-0.5">
            {isDebit && (
              <>
                <KindTab kind="check" active={kind} setActive={setKind} label={selectedBankIsCC ? 'CC Charge' : 'Check'} />
                <KindTab kind="bill_payment" active={kind} setActive={setKind} label="Pay Bill" />
                <KindTab kind="bill_and_pay" active={kind} setActive={setKind} label="Bill + Pay" />
              </>
            )}
            {!isDebit && (
              <>
                <KindTab kind="deposit" active={kind} setActive={setKind} label="Deposit" />
                <KindTab kind="transfer" active={kind} setActive={setKind} label="Transfer" />
                {/* Only offer Pay CC (Check) when we're looking at a
                    credit-card row — this is the "write a check from
                    your bank to pay the card" path. */}
                {selectedBankIsCC && (
                  <KindTab kind="pay_cc_check" active={kind} setActive={setKind} label="Pay CC (Check)" />
                )}
              </>
            )}
            {/* Transfer is also useful for debit rows (money leaving to
                another account), so expose it there too. */}
            {isDebit && <KindTab kind="transfer" active={kind} setActive={setKind} label="Transfer" />}
          </div>
          <button
            onClick={runAiFill}
            disabled={aiBusy}
            title="Let Claude analyze this row and pre-fill vendor, account, memo, and (for Pay Bill) which open bills to apply."
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-lg hover:from-purple-700 hover:to-indigo-700 disabled:opacity-60 disabled:from-gray-400 disabled:to-gray-400"
          >
            {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            AI Fill
          </button>
        </div>

        {/* Past entries — prior NS transactions that look like this one.
            One click replaces manual typeahead + AI. Costs nothing, runs
            in background, only shows if we have >=1 match. */}
        {(history.length > 0 || historyBusy) && (
          <div className="mx-5 mt-3">
            <div className="flex items-center gap-2 mb-1.5">
              <Search className="w-3 h-3 text-gray-500" />
              <span className="text-[11px] font-semibold text-gray-600 uppercase tracking-wide">Past entries from your NS history</span>
              {historyBusy && <Loader2 className="w-3 h-3 animate-spin text-gray-400" />}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
              {history.map((h, i) => (
                <button
                  key={`${h.vendor_name}-${h.account_id}-${i}`}
                  onClick={() => applyHistoryMatch(h)}
                  className="text-left bg-gray-50 hover:bg-blue-50 border border-gray-200 hover:border-blue-300 rounded-lg px-2.5 py-1.5 text-xs transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-cls-navy truncate">{h.vendor_name || 'Unknown'}</span>
                    <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                      {h.count}x
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-gray-500 mt-0.5">
                    <span className="truncate">{h.account_name || ''}</span>
                    <span className="whitespace-nowrap">avg ${h.avg_amount.toFixed(0)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* AI reasoning banner */}
        {aiReasoning && (
          <div className="mx-5 mt-3 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2 text-xs text-purple-900 flex items-start gap-2">
            <Sparkles className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-purple-600" />
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold">Claude's pick</span>
                {aiConfidence && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${
                      aiConfidence === 'high'
                        ? 'bg-green-100 text-green-700'
                        : aiConfidence === 'medium'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-gray-200 text-gray-600'
                    }`}
                  >
                    {aiConfidence} confidence
                  </span>
                )}
              </div>
              <p className="mt-0.5">{aiReasoning}</p>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="px-5 py-4 space-y-4">
          {/* Bank account — label + filter depend on kind.
              - Transfer: "From Account"
              - pay_cc_check: "Check from Bank" (Bank-only, no CC)
              - default: "Bank / Credit Card Account" */}
          <Field label={
            kind === 'transfer' ? 'From Account (money leaves)'
              : kind === 'pay_cc_check' ? 'Check from Bank'
                : 'Bank / Credit Card Account'
          }>
            <select
              value={bankAccountId}
              onChange={e => setBankAccountId(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            >
              <option value="">
                {kind === 'transfer' ? 'Select source account...'
                  : kind === 'pay_cc_check' ? 'Pick the bank account paying the card...'
                    : 'Select bank account...'}
              </option>
              {bankAccounts
                .filter(a => kind === 'pay_cc_check' ? !/credit/i.test(a.type || '') : true)
                .map(a => (
                  <option key={a.id} value={a.id}>
                    {a.number ? `${a.number} — ` : ''}{a.name}
                    {a.type ? ` (${a.type})` : ''}
                  </option>
                ))}
            </select>
            {bankAccounts.length === 0 && (
              <div className="mt-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-800 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="flex-1">
                  Chart of accounts cache is empty. Click Sync to pull from NetSuite.
                </span>
                <button
                  onClick={forceSyncCoa}
                  disabled={coaSyncing}
                  className="px-2 py-1 bg-amber-600 text-white rounded text-xs font-medium hover:bg-amber-700 disabled:opacity-50 flex items-center gap-1"
                >
                  {coaSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                  Sync COA
                </button>
              </div>
            )}
            {coaError && (
              <div className="mt-2 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-medium">COA sync error</p>
                  <p className="mt-0.5">{coaError}</p>
                </div>
              </div>
            )}
            {coaTried && !coaError && bankAccounts.length > 0 && (
              <p className="mt-1 text-[10px] text-gray-500">Loaded {bankAccounts.length} bank/CC accounts.</p>
            )}
          </Field>

          {/* Apply to CC — read-only display for pay_cc_check. The
              target CC was auto-seeded from the current account
              context on modal open; surfaces here so the user sees
              what they're paying. */}
          {kind === 'pay_cc_check' && (
            <Field label="Applied to Credit Card">
              {(() => {
                const target = bankAccounts.find(a => a.id === payCcTargetAccountId);
                return target ? (
                  <div className="flex items-center gap-2 bg-purple-50 border border-purple-200 rounded-lg px-3 py-2 text-sm">
                    <CheckCircle className="w-4 h-4 text-purple-600" />
                    <span className="flex-1">
                      {target.number ? `${target.number} — ` : ''}{target.name}
                      {target.type && <span className="text-gray-500"> ({target.type})</span>}
                    </span>
                    <span className="text-[10px] text-purple-600 italic">Expense line target</span>
                  </div>
                ) : (
                  <select
                    value={payCcTargetAccountId}
                    onChange={e => setPayCcTargetAccountId(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="">Select CC account being paid...</option>
                    {bankAccounts.filter(a => /credit/i.test(a.type || '')).map(a => (
                      <option key={a.id} value={a.id}>
                        {a.number ? `${a.number} — ` : ''}{a.name}
                      </option>
                    ))}
                  </select>
                );
              })()}
            </Field>
          )}

          {/* To Account — only for Transfer kind. Both sides of a
              Transfer must be Bank or CC accounts. NS posts both legs
              atomically so there's no second record to worry about. */}
          {kind === 'transfer' && (
            <Field label="To Account (money lands here)">
              <select
                value={transferToAccountId}
                onChange={e => setTransferToAccountId(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
              >
                <option value="">Select destination account...</option>
                {bankAccounts.map(a => (
                  <option key={a.id} value={a.id} disabled={a.id === bankAccountId}>
                    {a.number ? `${a.number} — ` : ''}{a.name}
                    {a.type ? ` (${a.type})` : ''}
                    {a.id === bankAccountId ? ' — same as source' : ''}
                  </option>
                ))}
              </select>
              {bankAccountId && transferToAccountId && bankAccountId === transferToAccountId && (
                <p className="mt-1 text-[11px] text-red-600">From and To must be different accounts.</p>
              )}
            </Field>
          )}

          {/* Date + check number */}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date">
              <input
                type="date"
                value={tranDate}
                onChange={e => setTranDate(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
              />
            </Field>
            <Field label={kind === 'deposit' ? 'Reference' : 'Check / Ref #'}>
              <input
                type="text"
                value={checkNumber}
                onChange={e => setCheckNumber(e.target.value)}
                placeholder={kind === 'deposit' ? 'optional' : 'leave blank to auto-number'}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
              />
            </Field>
          </div>

          {/* Vendor typeahead — for check + bill_payment.
              Three distinct display states so "is it selected?" is
              unambiguous:
                1. NS vendor resolved (payeeId set)  → green box, NS
                   badge. Click Change to clear and re-pick.
                2. Name-only fallback (payeeId empty but
                   payeeNameFallback set, e.g. from a rule that has
                   a name but no NS vendor id)  → amber box, "Name
                   only — no NS vendor linked" label.
                3. Nothing yet  → search input (NS) + free-form
                   input for a new name. */}
          {(kind === 'check' || kind === 'bill_payment' || kind === 'bill_and_pay' || kind === 'pay_cc_check') && (
            <Field label={
              kind === 'check' && selectedBankIsCC ? 'Vendor / Entity (NS field — type to search)'
                : kind === 'check' ? 'Payee (optional for Check)'
                  : kind === 'pay_cc_check' ? 'Payee (e.g. the CC company — optional)'
                    : 'Vendor'
            }>

              {payeeId && payeeLabel ? (
                <div className="flex items-center gap-2 bg-emerald-50 border-2 border-emerald-400 rounded-lg px-3 py-2 text-sm font-medium">
                  <CheckCircle className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  <span className="flex-1">
                    <span className="text-[10px] bg-emerald-600 text-white px-1.5 py-0.5 rounded mr-2 uppercase font-bold">✓ Selected</span>
                    {payeeLabel}
                  </span>
                  <button
                    onClick={() => { setPayeeId(''); setPayeeLabel(''); setVendorQuery(''); }}
                    className="text-emerald-700 text-xs hover:underline font-semibold"
                  >
                    Change
                  </button>
                </div>
              ) : payeeNameFallback ? (
                <div className="flex items-center gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-sm">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span className="flex-1">
                    <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded mr-2 uppercase font-semibold">Name only</span>
                    {payeeNameFallback}
                  </span>
                  <button
                    onClick={() => { setPayeeNameFallback(''); setPayeeLabel(''); }}
                    className="text-amber-700 text-xs hover:underline"
                  >
                    Clear
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden bg-white">
                      <Search className="w-4 h-4 ml-3 text-gray-400" />
                      <input
                        type="text"
                        value={vendorQuery}
                        onChange={e => setVendorQuery(e.target.value)}
                        placeholder="Type vendor name (min 1 char)..."
                        className="flex-1 px-3 py-2 text-sm outline-none"
                      />
                    </div>
                    {vendorResults.length > 0 && (
                      <div className="absolute z-20 left-0 right-0 top-full bg-white border border-gray-300 rounded-lg shadow-xl mt-1 max-h-56 overflow-y-auto">
                        {vendorResults.map(v => (
                          <button
                            key={v.id}
                            onClick={() => {
                              selectVendor(v);
                            }}
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50 border-b border-gray-100 last:border-b-0"
                          >
                            <div className="font-semibold text-gray-900">{v.name}</div>
                            {v.company_name && v.company_name !== v.name && (
                              <div className="text-xs text-gray-500">Company: {v.company_name}</div>
                            )}
                            {v.email && (
                              <div className="text-xs text-gray-400">{v.email}</div>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                    {vendorQuery && vendorResults.length === 0 && (
                      <div className="absolute z-20 left-0 right-0 top-full bg-gray-50 border border-gray-300 rounded-lg shadow-xl mt-1 px-3 py-2 text-xs text-gray-500">
                        No vendors found. Keep typing or create free-form below.
                      </div>
                    )}
                  </div>
                  {kind === 'check' && (
                    <input
                      type="text"
                      value={payeeNameFallback}
                      onChange={e => setPayeeNameFallback(e.target.value)}
                      placeholder="Or type a free-form payee name (no NS link)"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                  )}
                </div>
              )}
            </Field>
          )}

          {/* Account (expense for check, income for deposit) */}
          {(kind === 'check' || kind === 'deposit' || kind === 'bill_and_pay') && (
            <Field label={kind === 'check' ? 'Expense Account (debit)' : kind === 'bill_and_pay' ? 'Expense Account (booked to A/P)' : 'Credit Account'}>
              {lineAccountLabel ? (
                <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-sm">
                  <CheckCircle className="w-4 h-4 text-blue-600" />
                  <span className="flex-1">{lineAccountLabel}</span>
                  <button
                    onClick={() => {
                      setLineAccountId('');
                      setLineAccountLabel('');
                    }}
                    className="text-blue-600 text-xs hover:underline"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <div className="flex items-center border border-gray-300 rounded-lg overflow-hidden">
                    <Search className="w-4 h-4 ml-3 text-gray-400" />
                    <input
                      type="text"
                      value={accountQuery}
                      onChange={e => setAccountQuery(e.target.value)}
                      placeholder="Search chart of accounts..."
                      className="flex-1 px-3 py-2 text-sm outline-none"
                    />
                  </div>
                  {accountResults.length > 0 && (
                    <div className="absolute z-10 left-0 right-0 bg-white border border-gray-200 rounded-lg shadow-lg mt-1 max-h-56 overflow-y-auto">
                      {accountResults.map(a => (
                        <button
                          key={a.id}
                          onClick={() => selectAccount(a)}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-blue-50"
                        >
                          <div className="font-medium">
                            {a.number ? <span className="text-gray-500">{a.number} </span> : null}
                            {a.name}
                          </div>
                          <div className="text-xs text-gray-500">{a.type}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Field>
          )}

          {/* Segment error banner — surfaces the actual failure reason
              when cseg1/cseg5 didn't load, so the user can fix the
              underlying permission issue instead of staring at a
              missing dropdown. */}
          {(kind === 'check' || kind === 'deposit' || kind === 'bill_and_pay' || kind === 'pay_cc_check') &&
            segmentError && trucksLoadersList.length === 0 && financeAccountsList.length === 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-2.5 text-xs text-amber-900">
              <div className="font-semibold mb-1">Trucks &amp; Loaders / Finance Accounts segments didn&apos;t load</div>
              <div className="text-[11px] mb-1">{segmentError}</div>
              <div className="text-[11px] text-amber-700">
                Usually a NetSuite role permission gap. Grant <strong>Custom Record → View</strong> on
                {' '}<em>Trucks &amp; Loaders Segment</em> and <em>Finance Accounts</em> to your integration
                role, then reload.
              </div>
            </div>
          )}

          {/* Custom segments — Trucks & Loaders (cseg1) and Finance
              Accounts (cseg5). Both impact GL on the line, so they're
              offered for every kind that writes an expense/other
              line. */}
          {(kind === 'check' || kind === 'deposit' || kind === 'bill_and_pay' || kind === 'pay_cc_check') &&
           (trucksLoadersList.length > 0 || financeAccountsList.length > 0) && (
            <div className="grid grid-cols-2 gap-3">
              {financeAccountsList.length > 0 && (
                <Field label="Finance Account">
                  <select
                    value={financeAccountsId}
                    onChange={e => setFinanceAccountsId(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    <option value="">— None —</option>
                    {financeAccountsList.map(v => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              {trucksLoadersList.length > 0 && (
                <Field label="Truck / Loader">
                  <select
                    value={trucksLoadersId}
                    onChange={e => setTrucksLoadersId(e.target.value)}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    <option value="">— None —</option>
                    {trucksLoadersList.map(v => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
          )}

          {/* Bill apply list — for bill_payment */}
          {kind === 'bill_payment' && payeeId && (
            <Field label={`Open Bills (${openBills.length})`}>
              {loadingBills ? (
                <div className="flex items-center gap-2 text-sm text-gray-500 py-4 justify-center">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading open bills...
                </div>
              ) : openBills.length === 0 ? (
                <div className="text-sm text-gray-500 py-3 text-center bg-gray-50 rounded-lg">
                  No open bills for this vendor
                </div>
              ) : (
                <>
                  <div className="border border-gray-200 rounded-lg max-h-56 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-50 sticky top-0">
                        <tr>
                          <th className="px-2 py-1.5 w-6"></th>
                          <th className="text-left px-2 py-1.5">Bill #</th>
                          <th className="text-left px-2 py-1.5">Date</th>
                          <th className="text-right px-2 py-1.5">Balance</th>
                          <th className="text-right px-2 py-1.5 w-24">Apply</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {openBills.map(b => {
                          const applied = appliedBills[b.bill_id] ?? 0;
                          const checked = applied > 0;
                          return (
                            <tr key={b.bill_id}>
                              <td className="px-2 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={e => {
                                    const next = { ...appliedBills };
                                    if (e.target.checked) {
                                      next[b.bill_id] = Math.min(b.balance, absAmount - (appliedTotal - applied));
                                    } else {
                                      delete next[b.bill_id];
                                    }
                                    setAppliedBills(next);
                                  }}
                                />
                              </td>
                              <td className="px-2 py-1.5 font-medium text-blue-600">{b.bill_number}</td>
                              <td className="px-2 py-1.5 text-gray-500">{b.trandate}</td>
                              <td className="px-2 py-1.5 text-right">${b.balance.toFixed(2)}</td>
                              <td className="px-2 py-1.5 text-right">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={applied || ''}
                                  onChange={e => {
                                    const next = { ...appliedBills };
                                    const v = parseFloat(e.target.value);
                                    if (!v || v <= 0) delete next[b.bill_id];
                                    else next[b.bill_id] = Math.min(v, b.balance);
                                    setAppliedBills(next);
                                  }}
                                  className="w-20 border border-gray-300 rounded px-1 py-0.5 text-right"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex justify-between text-xs mt-2 px-1">
                    <span className="text-gray-500">
                      Applied: <span className="font-semibold text-cls-navy">${appliedTotal.toFixed(2)}</span>
                    </span>
                    <span className={
                      Math.abs(appliedTotal - absAmount) < 0.01
                        ? 'text-green-600'
                        : 'text-amber-600'
                    }>
                      Target: ${absAmount.toFixed(2)}
                      {Math.abs(appliedTotal - absAmount) > 0.01 &&
                        ` (off by ${(absAmount - appliedTotal).toFixed(2)})`}
                    </span>
                  </div>
                </>
              )}
            </Field>
          )}

          {/* Memo */}
          <Field label="Memo">
            <textarea
              value={memo}
              onChange={e => setMemo(e.target.value)}
              rows={2}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </Field>

          {/* CC deposit block — NetSuite rejects depositing to a CC
              account with "Invalid Field Value for the following field:
              account". The right record is a Transfer; we don't have a
              Transfer creator yet, so redirect the user to the bank
              side in the meantime. */}
          {depositToCCBlock && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-3 text-sm text-amber-900 space-y-1.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-semibold">NetSuite won&apos;t let you deposit to a Credit Card.</p>
                  <p className="text-xs mt-1">
                    This row looks like a CC payment (money moving from your bank account to {selectedBank?.name}).
                    The correct NS record is a <strong>Transfer</strong>, not a Deposit.
                  </p>
                  <p className="text-xs mt-1">
                    <strong>Workaround today:</strong> go to the source Bank account (e.g. SouthState) on that statement,
                    find the outgoing <em>${Math.abs(txn.amount).toFixed(2)}</em> payment on {txn.date}, and either
                    match it to an existing Check or create a Check to the CC vendor — the CC row will auto-clear
                    once the bank side posts.
                  </p>
                  <p className="text-xs mt-1 italic">
                    I&apos;ll add a proper &ldquo;Transfer&rdquo; record kind to this modal next — one click for CC payments like this.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Feedback */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {ok && (
            <div className="bg-green-50 border border-green-200 rounded-lg px-3 py-2 text-sm text-green-700 flex items-start gap-2">
              <CheckCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{ok}</span>
            </div>
          )}

          {/* Save as rule — only offered after a successful create.
              Edits the pattern inline so the user can sharpen/broaden it
              before committing; vendor/account/memo are taken from the
              just-submitted values. */}
          {ok && !ruleSaved && (
            <div className="bg-purple-50 border border-purple-200 rounded-lg px-3 py-2.5 text-xs space-y-2">
              <div className="flex items-center gap-2 text-purple-700 font-medium">
                <Sparkles className="w-3.5 h-3.5" />
                Save as rule — future bank rows matching this pattern will auto-suggest these defaults.
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={rulePattern || derivePattern(txn.description)}
                  onChange={e => setRulePattern(e.target.value)}
                  placeholder="Pattern (contains, case-insensitive)"
                  className="flex-1 border border-purple-200 rounded-md px-2 py-1 text-xs font-mono bg-white focus:ring-2 focus:ring-purple-300"
                />
                <button
                  onClick={() => { void saveAsRule(); }}
                  disabled={savingRule}
                  className="px-3 py-1 bg-purple-600 text-white rounded-md text-xs font-medium hover:bg-purple-700 disabled:bg-gray-300 flex items-center gap-1"
                >
                  {savingRule ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  Save rule
                </button>
              </div>
              <p className="text-[10px] text-purple-500">
                Applies to <strong>{bankAccountName || 'this account'}</strong> ·
                Action: <strong>{kind.replace('_', ' ')}</strong>
                {(payeeLabel || payeeNameFallback) && <> · Vendor: <strong>{payeeLabel || payeeNameFallback}</strong></>}
                {lineAccountLabel && <> · Acct: <strong>{lineAccountLabel}</strong></>}
              </p>
            </div>
          )}
          {ruleSaved && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700 flex items-center gap-2">
              <CheckCircle className="w-3.5 h-3.5" />
              Rule saved — next match run will auto-suggest this on matching rows.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2 sticky bottom-0 bg-white rounded-b-2xl">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg"
          >
            {ok ? 'Close' : 'Cancel'}
          </button>
          {!ok && (
            <button
              onClick={submit}
              disabled={busy || depositToCCBlock}
              title={depositToCCBlock ? 'CC deposits must be recorded as a Transfer — switch to the Transfer tab.' : undefined}
              className="px-4 py-2 text-sm bg-cls-navy text-white rounded-lg hover:bg-cls-navy/90 disabled:bg-gray-300 flex items-center gap-2"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {kind === 'check' && (selectedBankIsCC ? 'Create CC Charge' : 'Create Check')}
              {kind === 'pay_cc_check' && 'Create Check (Pay CC)'}
              {kind === 'bill_payment' && 'Pay Bill(s)'}
              {kind === 'bill_and_pay' && 'Create Bill + Pay'}
              {kind === 'deposit' && 'Create Deposit'}
              {kind === 'transfer' && 'Create Transfer'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function KindTab({
  kind,
  active,
  setActive,
  label,
}: {
  kind: RecordKind;
  active: RecordKind;
  setActive: (k: RecordKind) => void;
  label: string;
}) {
  return (
    <button
      onClick={() => setActive(kind)}
      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
        active === kind ? 'bg-white text-cls-navy shadow-sm' : 'text-gray-500 hover:text-gray-700'
      }`}
    >
      {label}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="text-xs text-gray-500 block mb-1">{label}</label>
      {children}
    </div>
  );
}
