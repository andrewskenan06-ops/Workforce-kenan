/**
 * Boilerplate API Client
 *
 * Calls the nextjs-boilerplate project's APIs as a service.
 * This keeps CAO decoupled from the production website's database
 * while accessing its fraud engine, orders, payments, verification, etc.
 */

const BOILERPLATE_URL = process.env.BOILERPLATE_API_URL || 'http://localhost:3000';
const BOILERPLATE_KEY = process.env.BOILERPLATE_API_KEY || '';

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: Record<string, unknown>;
  params?: Record<string, string>;
  timeout?: number;
}

async function boilerplateRequest<T = unknown>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { method = 'GET', body, params, timeout = 30000 } = options;

  const url = new URL(path, BOILERPLATE_URL);
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url.toString(), {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(BOILERPLATE_KEY ? { 'x-api-key': BOILERPLATE_KEY } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Boilerplate API error ${res.status} on ${method} ${path}: ${errorText}`);
    }

    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================
// Purchase Orders
// ============================================

export async function getPurchaseOrders(params?: {
  status?: string;
  vendor?: string;
  search?: string;
}) {
  return boilerplateRequest('/api/admin/logistics/purchase-orders', {
    params: params as Record<string, string>,
  });
}

export async function createPurchaseOrder(data: Record<string, unknown>) {
  return boilerplateRequest('/api/admin/logistics/purchase-orders', {
    method: 'POST',
    body: { action: 'create', ...data },
  });
}

export async function updatePurchaseOrder(action: string, data: Record<string, unknown>) {
  return boilerplateRequest('/api/admin/logistics/purchase-orders', {
    method: 'POST',
    body: { action, ...data },
  });
}

// ============================================
// PO Verification (boilerplate's version)
// ============================================

export async function searchBoilerplatePOs(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/po-verification/pos', { params });
}

export async function createBoilerplateBill(data: Record<string, unknown>) {
  return boilerplateRequest('/api/admin/po-verification/bill', {
    method: 'POST',
    body: data,
  });
}

// ============================================
// Fraud
// ============================================

export async function getFraudQueue(params?: Record<string, string>) {
  return boilerplateRequest('/api/fraud-review', { params });
}

export async function reviewFraudCase(data: Record<string, unknown>) {
  return boilerplateRequest('/api/fraud-review', {
    method: 'POST',
    body: data,
  });
}

// ============================================
// Orders
// ============================================

export async function getOrders(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/orders', { params });
}

export async function getOrderDetail(orderId: string) {
  return boilerplateRequest(`/api/admin/orders/${orderId}`);
}

// ============================================
// Customers
// ============================================

export async function getCustomers(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/customers', { params });
}

export async function getCustomerDetail(customerId: string) {
  return boilerplateRequest(`/api/admin/customers/${customerId}`);
}

// ============================================
// Vendors
// ============================================

export async function getVendorLocations(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/logistics/vendor-locations', { params });
}

// ============================================
// Verification (Melissa / USPS)
// ============================================

export async function verifyAddress(data: Record<string, unknown>) {
  return boilerplateRequest('/api/admin/verification/address', {
    method: 'POST',
    body: data,
  });
}

export async function verifyBusiness(data: Record<string, unknown>) {
  return boilerplateRequest('/api/admin/verification/business', {
    method: 'POST',
    body: data,
  });
}

// ============================================
// Payments / Deposits
// ============================================

export async function getPayments(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/payments', { params });
}

// ============================================
// Logistics / Dispatch
// ============================================

export async function getTrips(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/logistics/trips', { params });
}

export async function getFleet(params?: Record<string, string>) {
  return boilerplateRequest('/api/admin/logistics/fleet', { params });
}

// ============================================
// Generic wrapper for any boilerplate route
// ============================================

export { boilerplateRequest };
