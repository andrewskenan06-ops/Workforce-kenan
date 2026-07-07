// ============================================================
// Mercury Banking API Client
// Used for ACH vendor payments from the AP Dashboard
// Docs: https://docs.mercury.com/reference
// ============================================================

const MERCURY_CONFIG = {
  apiUrl: 'https://api.mercury.com/api/v1',
  apiToken: process.env.MERCURY_API_TOKEN!,
};

interface MercuryAccount {
  id: string;
  name: string;
  status: string;
  type: string;
  currentBalance: number;
  availableBalance: number;
  accountNumber: string;
  routingNumber: string;
}

interface MercuryTransaction {
  id: string;
  amount: number;
  status: string;
  counterpartyName: string;
  note: string;
  createdAt: string;
  kind: string;
  dashboardLink: string;
}

interface MercuryRecipient {
  id: string;
  name: string;
  status: string;
  paymentMethod: string;
  electronicRoutingInfo?: {
    accountNumber: string;
    routingNumber: string;
    bankName?: string;
    accountType?: string;
  };
}

interface SendPaymentRequest {
  recipientId: string;
  amount: number;
  paymentMethod: 'ach' | 'domesticWire';
  idempotencyKey: string;
  note?: string;
}

interface SendPaymentResponse {
  id: string;
  amount: number;
  status: string;
  counterpartyName: string;
  note: string;
  createdAt: string;
  estimatedDeliveryDate?: string;
}

interface CreateRecipientRequest {
  name: string;
  paymentMethod: 'ach' | 'domesticWire';
  electronicRoutingInfo: {
    accountNumber: string;
    routingNumber: string;
    accountType: 'checking' | 'savings';
  };
}

// ============================================================
// Low-level request wrapper
// ============================================================

async function mercuryRequest<T = unknown>(
  method: string,
  path: string,
  body?: Record<string, unknown>
): Promise<T> {
  const url = `${MERCURY_CONFIG.apiUrl}${path}`;

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${MERCURY_CONFIG.apiToken}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };

  const options: RequestInit = { method, headers };
  if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
    options.body = JSON.stringify(body);
  }

  const res = await fetch(url, options);

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Mercury API ${method} ${path} failed (${res.status}): ${errText}`);
  }

  // Some endpoints return empty body (204)
  if (res.status === 204) return {} as T;

  return res.json() as Promise<T>;
}

// ============================================================
// Account operations
// ============================================================

export async function getAccounts(): Promise<MercuryAccount[]> {
  const data = await mercuryRequest<{ accounts: MercuryAccount[] }>('GET', '/accounts');
  return data.accounts || [];
}

export async function getAccount(accountId: string): Promise<MercuryAccount> {
  return mercuryRequest<MercuryAccount>('GET', `/account/${accountId}`);
}

/** Get the primary checking account balance */
export async function getBalance(): Promise<{ accountId: string; name: string; available: number; current: number }> {
  const accounts = await getAccounts();
  const checking = accounts.find(a => a.type === 'checking' && a.status === 'active')
    || accounts.find(a => a.status === 'active')
    || accounts[0];

  if (!checking) {
    throw new Error('No active Mercury account found');
  }

  return {
    accountId: checking.id,
    name: checking.name,
    available: checking.availableBalance,
    current: checking.currentBalance,
  };
}

// ============================================================
// Transaction history
// ============================================================

export async function getTransactions(
  accountId: string,
  params?: { limit?: number; offset?: number; status?: string; start?: string; end?: string }
): Promise<MercuryTransaction[]> {
  const query = new URLSearchParams();
  if (params?.limit) query.set('limit', String(params.limit));
  if (params?.offset) query.set('offset', String(params.offset));
  if (params?.status) query.set('status', params.status);
  if (params?.start) query.set('start', params.start);
  if (params?.end) query.set('end', params.end);

  const qs = query.toString() ? `?${query.toString()}` : '';
  const data = await mercuryRequest<{ transactions: MercuryTransaction[] }>(
    'GET', `/account/${accountId}/transactions${qs}`
  );
  return data.transactions || [];
}

// ============================================================
// Recipients (payees)
// ============================================================

export async function getRecipients(accountId: string): Promise<MercuryRecipient[]> {
  const data = await mercuryRequest<{ recipients: MercuryRecipient[] }>(
    'GET', `/account/${accountId}/recipients`
  );
  return data.recipients || [];
}

export async function createRecipient(
  accountId: string,
  recipient: CreateRecipientRequest
): Promise<MercuryRecipient> {
  return mercuryRequest<MercuryRecipient>(
    'POST', `/account/${accountId}/recipients`,
    recipient as unknown as Record<string, unknown>
  );
}

// ============================================================
// Payments
// ============================================================

export async function sendPayment(
  accountId: string,
  payment: SendPaymentRequest
): Promise<SendPaymentResponse> {
  return mercuryRequest<SendPaymentResponse>(
    'POST', `/account/${accountId}/transactions`,
    payment as unknown as Record<string, unknown>
  );
}

/**
 * Send a batch of ACH payments. Returns results for each payment.
 * Each payment gets a unique idempotency key based on bill ID + date.
 */
export async function sendPaymentBatch(
  accountId: string,
  payments: Array<{
    recipientId: string;
    amount: number;
    note: string;
    billId: string;
  }>
): Promise<Array<{ billId: string; success: boolean; payment?: SendPaymentResponse; error?: string }>> {
  const results = [];
  const batchDate = new Date().toISOString().slice(0, 10);

  for (const p of payments) {
    try {
      const result = await sendPayment(accountId, {
        recipientId: p.recipientId,
        amount: p.amount,
        paymentMethod: 'ach',
        idempotencyKey: `cao-ap-${p.billId}-${batchDate}`,
        note: p.note,
      });
      results.push({ billId: p.billId, success: true, payment: result });
    } catch (err: any) {
      results.push({ billId: p.billId, success: false, error: err.message });
    }
  }

  return results;
}

// ============================================================
// Types re-exported for consumers
// ============================================================

export type {
  MercuryAccount,
  MercuryTransaction,
  MercuryRecipient,
  SendPaymentRequest,
  SendPaymentResponse,
  CreateRecipientRequest,
};
