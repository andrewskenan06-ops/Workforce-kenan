// Anthropic client wrapper.
//
// Drop-in replacement for inline `fetch('https://api.anthropic.com/v1/messages', ...)`.
// Routes the call through one place so we can log token usage + computed cost
// to ai_usage_log per tenant + feature. The logging is best-effort and will
// never throw — if the insert fails, the calling route still gets its response.
//
// Usage:
//   const result = await callAnthropic({
//     feature: 'agent.ap',
//     model: 'claude-sonnet-4-20250514',
//     max_tokens: 2000,
//     system: 'You are the AP Manager...',
//     messages: [{ role: 'user', content: '...' }],
//     tenantId: ctx?.tenant.id,
//     userId: ctx?.userId,
//   });
//   const answer = result.text;        // first text block
//   const tokens = result.usage;       // raw Anthropic usage object
//   const cost   = result.cost_usd;    // computed dollar cost

import { sql } from '@/lib/db';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY!;

// ────────────────────────────────────────────────────────────────────────
// Pricing
// ────────────────────────────────────────────────────────────────────────

interface PriceTable {
  /** USD per million input tokens. */
  input: number;
  /** USD per million output tokens. */
  output: number;
  /** USD per million cache-read input tokens. */
  cacheRead: number;
  /** USD per million cache-write input tokens. */
  cacheWrite: number;
}

// Approximate published prices. Update when Anthropic changes its rate card.
// Cache reads are billed at 10% of input. Cache writes are billed at 125% of input.
// IMPORTANT: more specific patterns must come before more general ones — the
// first match wins. claude-opus-4-6 must be listed BEFORE claude-opus-4.
const PRICING: Array<{ match: RegExp; price: PriceTable }> = [
  { match: /^claude-opus-4-7/i,   price: { input:  5.00, output: 25.00, cacheRead: 0.50,  cacheWrite:  6.25 } },
  { match: /^claude-opus-4-6/i,   price: { input:  5.00, output: 25.00, cacheRead: 0.50,  cacheWrite:  6.25 } },
  { match: /^claude-opus-4/i,     price: { input: 15.00, output: 75.00, cacheRead: 1.50,  cacheWrite: 18.75 } },
  { match: /^claude-sonnet-4-6/i, price: { input:  3.00, output: 15.00, cacheRead: 0.30,  cacheWrite:  3.75 } },
  { match: /^claude-sonnet-4-5/i, price: { input:  3.00, output: 15.00, cacheRead: 0.30,  cacheWrite:  3.75 } },
  { match: /^claude-sonnet-4/i,   price: { input:  3.00, output: 15.00, cacheRead: 0.30,  cacheWrite:  3.75 } },
  { match: /^claude-haiku-4-5/i,  price: { input:  1.00, output:  5.00, cacheRead: 0.10,  cacheWrite:  1.25 } },
  { match: /^claude-haiku-4/i,    price: { input:  1.00, output:  5.00, cacheRead: 0.10,  cacheWrite:  1.25 } },
  { match: /^claude-3-5-sonnet/i, price: { input:  3.00, output: 15.00, cacheRead: 0.30,  cacheWrite:  3.75 } },
  { match: /^claude-3-5-haiku/i,  price: { input:  0.80, output:  4.00, cacheRead: 0.08,  cacheWrite:  1.00 } },
  { match: /^claude-3-opus/i,     price: { input: 15.00, output: 75.00, cacheRead: 1.50,  cacheWrite: 18.75 } },
  { match: /^claude-3-haiku/i,    price: { input:  0.25, output:  1.25, cacheRead: 0.03,  cacheWrite:  0.30 } },
];

const FALLBACK_PRICE: PriceTable = { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 };

function priceFor(model: string): PriceTable {
  return PRICING.find((p) => p.match.test(model))?.price ?? FALLBACK_PRICE;
}

/** Compute cost in USD from a model id + Anthropic usage object. */
export function computeCost(model: string, usage: AnthropicUsage): number {
  const p = priceFor(model);
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const cacheRead = usage.cache_read_input_tokens || 0;
  const cacheWrite = usage.cache_creation_input_tokens || 0;
  return (
    (input * p.input + output * p.output + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite) /
    1_000_000
  );
}

// ────────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────────

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | Array<unknown>;
}

export interface AnthropicUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export interface CallAnthropicOptions {
  /** Short identifier for the calling feature, e.g. 'agent.ap', 'reconciliation.parse'. */
  feature: string;
  model: string;
  messages: AnthropicMessage[];
  system?: string;
  max_tokens: number;
  temperature?: number;
  tools?: unknown[];
  tool_choice?: unknown;
  /** Pass the tenant id when available so usage can be attributed. */
  tenantId?: string | null;
  userId?: number | null;
  /** Free-form metadata stored as JSONB on the log row. */
  metadata?: Record<string, unknown>;
}

export interface CallAnthropicResult {
  id: string;
  model: string;
  content: Array<{ type: string; text?: string; [k: string]: unknown }>;
  stop_reason: string | null;
  usage: AnthropicUsage;
  cost_usd: number;
  /** Convenience: first `text` block in the response, or '' if none. */
  text: string;
}

// ────────────────────────────────────────────────────────────────────────
// Main entry point
// ────────────────────────────────────────────────────────────────────────

export async function callAnthropic(opts: CallAnthropicOptions): Promise<CallAnthropicResult> {
  const start = Date.now();
  const {
    feature,
    model,
    messages,
    system,
    max_tokens,
    temperature,
    tools,
    tool_choice,
    tenantId,
    userId,
    metadata,
  } = opts;

  let res: Response;
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens,
        ...(system ? { system } : {}),
        ...(temperature != null ? { temperature } : {}),
        ...(tools ? { tools } : {}),
        ...(tool_choice ? { tool_choice } : {}),
        messages,
      }),
    });
  } catch (err: unknown) {
    await logUsage({
      tenantId,
      userId,
      feature,
      model,
      usage: { input_tokens: 0, output_tokens: 0 },
      cost: 0,
      duration_ms: Date.now() - start,
      status: 'error',
      error: err instanceof Error ? err.message : String(err),
      metadata,
    });
    throw err;
  }

  if (!res.ok) {
    const errText = await res.text();
    await logUsage({
      tenantId,
      userId,
      feature,
      model,
      usage: { input_tokens: 0, output_tokens: 0 },
      cost: 0,
      duration_ms: Date.now() - start,
      status: 'error',
      error: `${res.status}: ${errText.slice(0, 500)}`,
      metadata,
    });
    throw new Error(`Anthropic API error ${res.status}: ${errText}`);
  }

  const body = await res.json();
  const usage: AnthropicUsage = body.usage ?? { input_tokens: 0, output_tokens: 0 };
  const cost = computeCost(model, usage);

  await logUsage({
    tenantId,
    userId,
    feature,
    model,
    usage,
    cost,
    duration_ms: Date.now() - start,
    status: 'success',
    error: null,
    metadata,
  });

  const text = ((body.content ?? []) as Array<{ type: string; text?: string }>).find(
    (b) => b.type === 'text'
  )?.text ?? '';

  return {
    id: body.id,
    model: body.model ?? model,
    content: body.content ?? [],
    stop_reason: body.stop_reason ?? null,
    usage,
    cost_usd: cost,
    text,
  };
}

// ────────────────────────────────────────────────────────────────────────
// Logging — best-effort, never throws
// ────────────────────────────────────────────────────────────────────────

interface LogUsageInput {
  tenantId?: string | null;
  userId?: number | null;
  feature: string;
  model: string;
  usage: AnthropicUsage;
  cost: number;
  duration_ms: number;
  status: 'success' | 'error';
  error: string | null;
  metadata?: Record<string, unknown>;
}

async function logUsage(input: LogUsageInput): Promise<void> {
  try {
    await sql`
      INSERT INTO ai_usage_log (
        tenant_id, user_id, feature, model,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        cost_usd, duration_ms, status, error, metadata
      ) VALUES (
        ${input.tenantId ?? null},
        ${input.userId ?? null},
        ${input.feature},
        ${input.model},
        ${input.usage.input_tokens || 0},
        ${input.usage.output_tokens || 0},
        ${input.usage.cache_read_input_tokens || 0},
        ${input.usage.cache_creation_input_tokens || 0},
        ${input.cost},
        ${input.duration_ms},
        ${input.status},
        ${input.error},
        ${input.metadata ? JSON.stringify(input.metadata) : null}
      )
    `;
  } catch (err) {
    // Logging must never break the calling route.
    console.error('[ai_usage_log] insert failed:', err instanceof Error ? err.message : err);
  }
}
