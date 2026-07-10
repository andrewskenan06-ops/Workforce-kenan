import crypto from 'crypto';
import type {
  POSearchResult,
  PODetail,
  CreateBillRequest,
  CreateBillResponse,
  CreateReceiptRequest,
  CreateReceiptResponse,
  FlagDiscrepancyRequest,
  FlagDiscrepancyResponse,
} from './types';

// ============================================
// Configuration — reads from env vars
// PO verification uses NETSUITE_PO_RESTLET_URL (script 3355 with PO actions)
// Falls back to NETSUITE_CAO_RESTLET_URL, then NETSUITE_RESTLET_URL
// ============================================
const NETSUITE_CONFIG = {
  restletUrl: process.env.NETSUITE_PO_RESTLET_URL || process.env.NETSUITE_CAO_RESTLET_URL!,
  accountId: process.env.NETSUITE_ACCOUNT_ID!,
  consumerKey: process.env.NETSUITE_CONSUMER_KEY!,
  consumerSecret: process.env.NETSUITE_CONSUMER_SECRET!,
  tokenId: process.env.NETSUITE_TOKEN_ID!,
  tokenSecret: process.env.NETSUITE_TOKEN_SECRET!,
};

// ============================================
// OAuth 1.0 Signature (HMAC-SHA256)
// ============================================
function generateOAuthSignature(
  method: string,
  baseUrl: string,
  params: Record<string, string>,
  consumerSecret: string,
  tokenSecret: string
): string {
  const sortedParams = Object.keys(params)
    .sort()
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
    .join('&');

  const signatureBaseString = [
    method.toUpperCase(),
    encodeURIComponent(baseUrl),
    encodeURIComponent(sortedParams),
  ].join('&');

  const signingKey = `${encodeURIComponent(consumerSecret)}&${encodeURIComponent(tokenSecret)}`;

  return crypto.createHmac('sha256', signingKey).update(signatureBaseString).digest('base64');
}

export interface NetSuiteConnectionConfig {
  restletUrl: string;
  accountId: string;
  consumerKey: string;
  consumerSecret: string;
  tokenId: string;
  tokenSecret: string;
}

function generateOAuthHeader(method: string, fullUrl: string, config: NetSuiteConnectionConfig = NETSUITE_CONFIG): string {
  const urlObj = new URL(fullUrl);
  const baseUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}`;

  const urlParams: Record<string, string> = {};
  urlObj.searchParams.forEach((value, key) => {
    urlParams[key] = value;
  });

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString('hex');

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: config.consumerKey,
    oauth_token: config.tokenId,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: timestamp,
    oauth_nonce: nonce,
    oauth_version: '1.0',
  };

  const allParams = { ...urlParams, ...oauthParams };

  const signature = generateOAuthSignature(
    method,
    baseUrl,
    allParams,
    config.consumerSecret,
    config.tokenSecret
  );

  oauthParams.oauth_signature = signature;

  const headerParams = Object.keys(oauthParams)
    .map((key) => `${key}="${encodeURIComponent(oauthParams[key])}"`)
    .join(', ');

  return `OAuth realm="${config.accountId}", ${headerParams}`;
}

// ============================================
// Low-level GET / POST
// ============================================
async function netsuiteGet(action: string, params: Record<string, string> = {}): Promise<unknown> {
  const extraParams = { action, ...params };
  const queryString = new URLSearchParams(extraParams).toString();
  const separator = NETSUITE_CONFIG.restletUrl.includes('?') ? '&' : '?';
  const fullUrl = `${NETSUITE_CONFIG.restletUrl}${separator}${queryString}`;

  console.log('[NetSuite GET]', action, JSON.stringify(params), fullUrl.replace(/oauth_.*$/, '...'));

  const authHeader = generateOAuthHeader('GET', fullUrl);

  const response = await fetch(fullUrl, {
    method: 'GET',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
  });

  const responseText = await response.text();
  console.log('[NetSuite Response]', action, response.status, responseText.substring(0, 500));

  if (!response.ok) {
    throw new Error(`NetSuite GET error ${response.status}: ${responseText}`);
  }

  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error(`NetSuite returned non-JSON for ${action}: ${responseText.substring(0, 200)}`);
  }
}

export async function netsuitePost(body: Record<string, unknown>): Promise<unknown> {
  return netsuitePostAs(NETSUITE_CONFIG, body);
}

/**
 * Same as netsuitePost but against an explicit connection config instead of
 * the shared env-var config — used by the sync-connector layer so each
 * tenant can push to their own NetSuite account.
 */
export async function netsuitePostAs(config: NetSuiteConnectionConfig, body: Record<string, unknown>): Promise<unknown> {
  const fullUrl = config.restletUrl;
  const authHeader = generateOAuthHeader('POST', fullUrl, config);

  const response = await fetch(fullUrl, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`NetSuite POST error ${response.status}: ${errorText}`);
  }

  return await response.json();
}

// ============================================
// High-level PO Verification Functions
// ============================================

/**
 * Search open Purchase Orders by number, vendor, or date range.
 */
export async function searchPOs(params: {
  po_number?: string;
  vendor_id?: string;
  vendor_name?: string;
  date_from?: string;
  date_to?: string;
}): Promise<{ success: boolean; purchase_orders: POSearchResult[]; count: number }> {
  const queryParams: Record<string, string> = {};
  if (params.po_number) queryParams.po_number = params.po_number;
  if (params.vendor_id) queryParams.vendor_id = params.vendor_id;
  if (params.date_from) queryParams.date_from = params.date_from;
  if (params.date_to) queryParams.date_to = params.date_to;

  const result = (await netsuiteGet('search_open_pos', queryParams)) as {
    success: boolean;
    purchase_orders: POSearchResult[];
    count: number;
  };
  return result;
}

/**
 * Load full PO detail including lines, item receipts, and vendor bills.
 */
export async function getPODetail(poId: string): Promise<PODetail> {
  const result = (await netsuiteGet('get_po_detail', { po_id: poId })) as PODetail & {
    success: boolean;
    error?: string;
  };

  if (!result.success) {
    throw new Error(result.error || 'Failed to load PO detail');
  }

  return result;
}

/**
 * Create a Vendor Bill from verified data.
 */
export async function createVendorBill(data: CreateBillRequest): Promise<CreateBillResponse> {
  const result = (await netsuitePost({
    action: 'create_vendor_bill',
    ...data,
  })) as CreateBillResponse;
  return result;
}

/**
 * Create a consolidated Vendor Bill from multiple POs.
 */
export async function createConsolidatedBill(data: {
  po_ids: string[];
  invoice_number?: string;
  invoice_date?: string;
  due_date?: string;
  memo?: string;
}): Promise<CreateBillResponse> {
  const result = (await netsuitePost({
    action: 'create_consolidated_bill',
    ...data,
  })) as CreateBillResponse;
  return result;
}

/**
 * Create an Item Receipt from verified ticket/invoice data.
 */
export async function createItemReceipt(data: CreateReceiptRequest): Promise<CreateReceiptResponse> {
  const result = (await netsuitePost({
    action: 'create_item_receipt',
    ...data,
  })) as CreateReceiptResponse;
  return result;
}

/**
 * Update an existing Vendor Bill.
 */
export async function updateVendorBill(data: {
  bill_id: string;
  invoice_date?: string;
  due_date?: string;
  memo?: string;
  lines?: { item_id: string; quantity?: number; rate?: number }[];
  freight?: number;
}): Promise<{ success: boolean; bill_id?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'update_vendor_bill',
    ...data,
  })) as { success: boolean; bill_id?: string; error?: string };
  return result;
}

/**
 * Update an existing Item Receipt.
 */
export async function updateItemReceipt(data: {
  receipt_id: string;
  receipt_date?: string;
  memo?: string;
  lines?: { item_id: string; quantity: number }[];
}): Promise<{ success: boolean; receipt_id?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'update_item_receipt',
    ...data,
  })) as { success: boolean; receipt_id?: string; error?: string };
  return result;
}

/**
 * Update item receipt line quantity to match PO after qty approval.
 * Keeps the receipt in sync so the PO stays at "Pending Bill" status.
 */
export async function updateItemReceiptQty(data: {
  receipt_id: string;
  line_index?: number;
  quantity: number;
}): Promise<{ success: boolean; receipt_id?: string; old_quantity?: number; new_quantity?: number; error?: string }> {
  const result = (await netsuitePost({
    action: 'update_item_receipt_qty',
    ...data,
  })) as any;
  return result;
}

/**
 * Update landed cost on an Item Receipt.
 * Sets the specified landedcostamount field (e.g., landedcostamount5) to the given amount.
 */
export async function updateLandedCost(data: {
  receipt_id: string;
  landed_cost_field: string;
  amount: number;
}): Promise<{ success: boolean; receipt_id?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'update_landed_cost',
    ...data,
  })) as { success: boolean; receipt_id?: string; error?: string };
  return result;
}

/**
 * Create a Subcontractor Bill (ADR weekly or TQL per-load).
 * Creates vendor bill and marks source transactions with bill number.
 */
export async function createSubBill(data: {
  vendor_id: string;
  transaction_ids: { id: string; type_id: string }[];
  bill_date?: string;
  bill_number?: string;
  memo?: string;
  freight_item_id?: string;
  lines: { item_id?: string; rate: number; description: string; type_id?: string }[];
}): Promise<{ success: boolean; bill_id?: string; bill_number?: string; transactions_marked?: number; mark_errors?: any[]; error?: string }> {
  const result = (await netsuitePost({
    action: 'create_sub_bill',
    ...data,
  })) as { success: boolean; bill_id?: string; bill_number?: string; transactions_marked?: number; mark_errors?: any[]; error?: string };
  return result;
}

/**
 * Create a Purchase Order from extracted invoice data (no existing PO).
 * Used when an invoice arrives but no PO was created upfront.
 * The PO is created in "Pending Approval" status so it can be reviewed.
 */
export async function createPurchaseOrder(data: {
  vendor_name: string;
  vendor_id?: string;
  invoice_number?: string;
  invoice_date?: string;
  lines: { item_name: string; quantity: number; rate: number; unit?: string }[];
  freight?: number;
  memo?: string;
}): Promise<{ success: boolean; po_id?: string; po_number?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'create_purchase_order',
    ...data,
    status: 'pendingApproval',
  })) as { success: boolean; po_id?: string; po_number?: string; error?: string };
  return result;
}

/**
 * Update a PO line's rate and/or quantity to match invoice values.
 * Used when approving a mismatch — "the invoice is right, update our PO."
 */
export async function updatePOLine(data: {
  po_id: string;
  line_index?: number;
  rate?: number;
  quantity?: number;
}): Promise<{
  success: boolean;
  po_id?: string;
  old_rate?: number;
  new_rate?: number;
  old_quantity?: number;
  new_quantity?: number;
  new_amount?: number;
  error?: string;
}> {
  const result = (await netsuitePost({
    action: 'update_po_line',
    ...data,
  })) as any;
  return result;
}

/**
 * Flag discrepancies on a PO (appends to PO memo field).
 */
export async function flagDiscrepancy(data: FlagDiscrepancyRequest): Promise<FlagDiscrepancyResponse> {
  const result = (await netsuitePost({
    action: 'flag_discrepancy',
    ...data,
  })) as FlagDiscrepancyResponse;
  return result;
}

// ============================================
// ACH Export Functions
// ============================================

export interface ACHBill {
  bill_id: string;
  bill_number: string;
  vendor_name: string;
  vendor_id: string;
  trandate: string;
  due_date: string;
  status: string;
  amount: number;
  memo: string;
  payee_id: string;
  payee_account_number: string;
  payee_type: string;
  enabled_pay_types: string;
  has_payee: boolean;
}

export interface ACHExportResult {
  success: boolean;
  bills: ACHBill[];
  unmapped_vendors: ACHBill[];
  total_count: number;
  mapped_count: number;
  unmapped_count: number;
  total_amount: number;
  error?: string;
}

/**
 * Get approved vendor bills with South State payee info for ACH export.
 */
export async function getBillsForACH(params: {
  vendor_id?: string;
  date_from?: string;
  date_to?: string;
  include_open?: boolean;
}): Promise<ACHExportResult> {
  const queryParams: Record<string, string> = {};
  if (params.vendor_id) queryParams.vendor_id = params.vendor_id;
  if (params.date_from) queryParams.date_from = params.date_from;
  if (params.date_to) queryParams.date_to = params.date_to;
  if (params.include_open) queryParams.include_open = 'true';

  const result = (await netsuiteGet('get_bills_for_ach', queryParams)) as ACHExportResult;
  return result;
}

// ============================================
// Bank Reconciliation Functions
// ============================================

/**
 * Mark transactions as matched or reconciled in NetSuite.
 * mark_type: 'matched' (daily check), 'reconciled' (statement), 'unmatch', 'unreconcile'
 */
export async function markReconciled(data: {
  transaction_ids: string[];
  mark_type: 'matched' | 'reconciled' | 'unmatch' | 'unreconcile';
  batch_name?: string;
  reconcile_date?: string;
  group_name?: string;
}): Promise<{ success: boolean; updated?: number; errors?: any[]; batch_name?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'mark_reconciled',
    ...data,
  })) as { success: boolean; updated?: number; errors?: any[]; batch_name?: string; error?: string };
  return result;
}

// ============================================
// Bank write-back: Check / BillPayment / Deposit
// Used by bank reconciliation to create missing NS records for bank-only
// transactions (records that appear on the bank statement but not in NS).
// Corresponding RESTlet handlers live in
// netsuite/cao_reconciliation_writeback_handlers.js.
// ============================================

export interface CheckLine {
  /** Expense account id (NS internalid). */
  account_id: string;
  amount: number;
  memo?: string;
  /** Optional class/department/location internalids. */
  class_id?: string;
  department_id?: string;
  location_id?: string;
  /** Trucks & Loaders custom segment value (customrecord_cseg1). */
  cseg1_id?: string;
  /** Finance Accounts custom segment value (customrecord_cseg5). */
  cseg5_id?: string;
}

export interface CreateCheckRequest {
  /** NS internalid of the bank account to draw from. */
  bank_account_id: string;
  /** NS internalid of the payee entity (vendor/customer/employee/other). */
  payee_id?: string;
  /** Free-form payee name — written to tranid/memo if no payee_id. */
  payee_name?: string;
  /** 'vendor' | 'customer' | 'employee' | 'other'. Defaults to 'vendor'. */
  payee_type?: 'vendor' | 'customer' | 'employee' | 'other';
  check_date: string;
  /** Check number / reference. Optional — NS auto-numbers if omitted. */
  check_number?: string;
  memo?: string;
  expense_lines: CheckLine[];
  /** Optional: bank reconciliation row we want linked back. */
  bank_txn_ref?: string;
}

export interface CreateCheckResponse {
  success: boolean;
  check_id?: string;
  tranid?: string;
  error?: string;
}

/**
 * Create a Check in NetSuite — used when the bank statement shows a debit
 * that has no matching NS record (ACH drafts, online bill-pay, wire fees).
 */
export async function createCheck(data: CreateCheckRequest): Promise<CreateCheckResponse> {
  const result = (await netsuitePost({
    action: 'create_check',
    ...data,
  })) as CreateCheckResponse;
  return result;
}

export interface BillPaymentApplication {
  /** NS internalid of the vendor bill being paid. */
  bill_id: string;
  amount_applied: number;
}

export interface CreateBillPaymentRequest {
  /** NS internalid of the vendor. */
  vendor_id: string;
  /** NS internalid of the bank account. */
  bank_account_id: string;
  payment_date: string;
  /** Check/transaction number. Optional — NS auto-numbers if omitted. */
  check_number?: string;
  memo?: string;
  applications: BillPaymentApplication[];
  bank_txn_ref?: string;
}

export interface CreateBillPaymentResponse {
  success: boolean;
  payment_id?: string;
  tranid?: string;
  total_amount?: number;
  bills_applied?: number;
  error?: string;
}

/**
 * Create a Vendor Bill Payment in NetSuite — used when the bank statement
 * shows a payment that already has an open Bill in NS but no BillPayment
 * record. Supports applying one payment across multiple open bills.
 */
export async function createBillPayment(data: CreateBillPaymentRequest): Promise<CreateBillPaymentResponse> {
  const result = (await netsuitePost({
    action: 'create_bill_payment',
    ...data,
  })) as CreateBillPaymentResponse;
  return result;
}

export interface DepositLine {
  /** NS internalid of the income or other account to credit. */
  account_id: string;
  amount: number;
  memo?: string;
  /** Optional entity (customer/vendor) being credited. */
  entity_id?: string;
  class_id?: string;
  department_id?: string;
  location_id?: string;
  /** Trucks & Loaders custom segment value (customrecord_cseg1). */
  cseg1_id?: string;
  /** Finance Accounts custom segment value (customrecord_cseg5). */
  cseg5_id?: string;
}

export interface CreateDepositRequest {
  bank_account_id: string;
  deposit_date: string;
  memo?: string;
  other_lines: DepositLine[];
  bank_txn_ref?: string;
}

export interface CreateDepositResponse {
  success: boolean;
  deposit_id?: string;
  tranid?: string;
  error?: string;
}

/**
 * Create a Deposit in NetSuite — used when the bank statement shows a
 * credit (interest, refund, misc income) with no matching NS record.
 */
export async function createDeposit(data: CreateDepositRequest): Promise<CreateDepositResponse> {
  const result = (await netsuitePost({
    action: 'create_deposit',
    ...data,
  })) as CreateDepositResponse;
  return result;
}

export interface CreateCreditCardChargeRequest {
  /** NS internal id of the credit card account (accttype=CreditCard). */
  cc_account_id: string;
  trandate: string;
  payee_id?: string;
  payee_name?: string;
  tranid?: string;
  memo?: string;
  expense_lines: Array<{
    account_id: string;
    amount: number;
    memo?: string;
    class_id?: string;
    department_id?: string;
    location_id?: string;
    cseg1_id?: string;
    cseg5_id?: string;
  }>;
  bank_txn_ref?: string;
}

export interface CreateCreditCardChargeResponse {
  success: boolean;
  charge_id?: string;
  tranid?: string;
  error?: string;
}

/**
 * Create a NetSuite Credit Card Charge — the correct record type for
 * expenses posted directly to a CC account. Check records reject CC
 * accounts at the account field, so we route CC-side writes here.
 */
export async function createCreditCardCharge(data: CreateCreditCardChargeRequest): Promise<CreateCreditCardChargeResponse> {
  const result = (await netsuitePost({
    action: 'create_credit_card_charge',
    ...data,
  })) as CreateCreditCardChargeResponse;
  return result;
}

export interface CreateTransferRequest {
  /** Account the money LEAVES (e.g. SouthState operating). */
  from_account_id: string;
  /** Account the money LANDS IN (e.g. Chase Ink CC — paying down balance). */
  to_account_id: string;
  /** Always positive; the RESTlet absolutizes defensively. */
  amount: number;
  trandate: string;
  memo?: string;
  bank_txn_ref?: string;
}

export interface CreateTransferResponse {
  success: boolean;
  transfer_id?: string;
  tranid?: string;
  error?: string;
}

/**
 * Create a NS Transfer record — moves cash between two accounts in one
 * atomic record. The canonical record for CC payments (bank →
 * credit card) and inter-bank moves. Handles both sides of the journal
 * automatically, so there's nothing to clear on the "other" account —
 * both legs post together.
 */
export async function createTransfer(data: CreateTransferRequest): Promise<CreateTransferResponse> {
  const result = (await netsuitePost({
    action: 'create_transfer',
    ...data,
  })) as CreateTransferResponse;
  return result;
}

export interface LiveBankCcTxn {
  netsuite_internal_id: string;
  transaction_type: string;
  trandate: string;
  account: string;
  account_internal_id: string;
  account_type: string;
  amount: number;
  document_number: string;
  cleared: string;
  created_by: string;
  reconciled?: string;
  matched?: string;
}

/**
 * Run customsearch_bank_creditcard_reconcile live with a date range + optional account filter.
 * No mirror, no sync — the reconciliation matcher uses this to stay fresh.
 */
export async function getBankCcLive(params: {
  date_from?: string;
  date_to?: string;
  account_id?: string;
}): Promise<{ success: boolean; transactions: LiveBankCcTxn[]; count: number; error?: string }> {
  const query: Record<string, string> = {};
  if (params.date_from) query.date_from = params.date_from;
  if (params.date_to) query.date_to = params.date_to;
  if (params.account_id) query.account_id = params.account_id;
  const result = (await netsuiteGet('get_bank_cc_live', query)) as {
    success: boolean;
    transactions: LiveBankCcTxn[];
    count: number;
    error?: string;
  };
  return result;
}

export interface OpenBillForVendor {
  bill_id: string;
  bill_number: string;
  trandate: string;
  due_date: string;
  amount: number;
  balance: number;
  memo: string;
}

/**
 * Fetch open vendor bills for a given vendor (used by BillPayment modal).
 */
export async function getOpenBills(params: {
  vendor_id: string;
}): Promise<{ success: boolean; bills: OpenBillForVendor[]; error?: string }> {
  const result = (await netsuiteGet('get_open_bills', { vendor_id: params.vendor_id })) as {
    success: boolean;
    bills: OpenBillForVendor[];
    error?: string;
  };
  return result;
}

// ============================================
// Standalone Bill Creation (non-PO)
// ============================================

export interface StandaloneBillRequest {
  vendor_id: string;
  invoice_number?: string;
  invoice_date?: string;
  due_date?: string;
  memo?: string;
  expense_lines?: { account_id: string; amount: number; memo?: string }[];
  item_lines?: { item_id: string; quantity?: number; rate?: number; memo?: string }[];
  attachment?: { name: string; contentType: string; bytes_base64: string };
}

export async function createStandaloneBill(data: StandaloneBillRequest): Promise<{ success: boolean; bill_id?: string; bill_number?: string; error?: string }> {
  const result = (await netsuitePost({
    action: 'create_standalone_bill',
    ...data,
  })) as { success: boolean; bill_id?: string; bill_number?: string; error?: string };
  return result;
}

// ============================================
// Chart of Accounts & Vendor Search
// ============================================

export interface COAAccount {
  id: string;
  number: string;
  name: string;
  display_name: string;
  type: string;
  type_id: string;
  description: string;
}

export async function searchChartOfAccounts(params: {
  account_type?: string;
  search_text?: string;
} = {}): Promise<{ success: boolean; accounts: COAAccount[]; count: number; error?: string }> {
  const queryParams: Record<string, string> = {};
  if (params.account_type) queryParams.account_type = params.account_type;
  if (params.search_text) queryParams.search_text = params.search_text;
  const result = (await netsuiteGet('search_chart_of_accounts', queryParams)) as any;
  return result;
}

export interface VendorSearchResult {
  id: string;
  name: string;
  company_name: string;
  email: string;
}

export async function searchVendors(params: {
  search_text?: string;
} = {}): Promise<{ success: boolean; vendors: VendorSearchResult[]; count: number; error?: string }> {
  const queryParams: Record<string, string> = {};
  if (params.search_text) queryParams.search_text = params.search_text;
  const result = (await netsuiteGet('search_vendors', queryParams)) as any;
  return result;
}

export interface CustomSegmentValue {
  id: string;
  name: string;
}

/** Fetch active values for a custom segment record type (e.g.
 * "customrecord_cseg1" for Trucks & Loaders, "customrecord_cseg5" for
 * Finance Accounts). Used by the Create modal in bank rec to populate
 * line-level segment dropdowns. */
export async function searchCustomSegmentValues(params: {
  record_type: string;
}): Promise<{ success: boolean; values: CustomSegmentValue[]; count: number; error?: string }> {
  const result = (await netsuiteGet('search_custom_segment', {
    record_type: params.record_type,
  })) as any;
  return result;
}

export type EditableNsType = 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill';

export interface NsTransactionLine {
  line_index: number;
  account_id: string;
  account_name: string;
  amount: number;
  memo: string;
  cseg1_id: string;
  cseg1_name: string;
  cseg5_id: string;
  cseg5_name: string;
}

/** Fetch the expense-line breakdown of an already-created NS txn so
 * the Edit modal can pre-fill. Returns one row per editable line. */
export async function getTransactionLines(params: {
  ns_id: string;
  ns_type: EditableNsType;
}): Promise<{
  success: boolean;
  ns_id?: string;
  ns_type?: EditableNsType;
  trandate?: string;
  bank_account_id?: string;
  memo_header?: string;
  lines?: NsTransactionLine[];
  error?: string;
}> {
  const result = (await netsuiteGet('get_transaction_lines', {
    ns_id: params.ns_id,
    ns_type: params.ns_type,
  })) as any;
  return result;
}

/** Update fields on a single expense/other line of an existing NS
 * transaction. Only fields present in `line_updates` are applied —
 * the rest are left untouched. */
export async function updateTransactionLine(data: {
  ns_id: string;
  ns_type: EditableNsType;
  line_index: number;
  line_updates: {
    account_id?: string | number;
    amount?: number;
    memo?: string;
    cseg1_id?: string | number | null;
    cseg5_id?: string | number | null;
  };
}): Promise<{ success: boolean; ns_id?: string; line_index?: number; error?: string }> {
  const result = (await netsuitePost({
    action: 'update_transaction_line',
    ...data,
  })) as any;
  return result;
}
