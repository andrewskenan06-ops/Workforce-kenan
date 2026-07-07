// CAO Agent — interactive chat endpoint.
//
// POST /api/agent/chat
//   Body: {
//     session_id?: number,                // omit to start a new session
//     message?: string,                   // for new turns
//     decisions?: ToolDecision[],         // for resuming a halted (pending-approval) turn
//     history?: OrchestratorMessage[],    // round-tripped from the previous response
//   }
//   Returns: {
//     session_id, assistant_text, history, pending_approvals, usage
//   }
//
// Two flows:
//   1. New turn:    pass `message`. Server runs the agent loop. May halt with
//                   `pending_approvals` if the agent calls a write tool.
//   2. Resume turn: pass `decisions` (no `message`). Server processes the
//                   pending tool_uses per decisions and continues the loop.
//
// History is round-tripped through the client so this route is stateless
// across HTTP calls. The DB session row only stores totals + metadata.
//
// Tenant + module gating: 'agent'. Multi-tenant safety is enforced by
// requireTenantContext + the orchestrator passing ctx through unchanged.

import { NextRequest, NextResponse } from 'next/server';
import { requireTenantContext, requireModule } from '@/lib/tenant';
import { sql } from '@/lib/db';
import {
  runTurn,
  type OrchestratorMessage,
  type ToolDecision,
} from '@/lib/agent/orchestrator';
import { REGISTRY_VERSION } from '@/lib/agent/registry';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface PostBody {
  message?: string;
  decisions?: ToolDecision[];
  session_id?: number;
  history?: OrchestratorMessage[];
}

export async function POST(req: NextRequest) {
  let ctx;
  try {
    ctx = await requireTenantContext();
    requireModule(ctx, 'agent');
  } catch (err) {
    const status = err instanceof Error && err.message.includes('not enabled') ? 403 : 401;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unauthorized' },
      { status }
    );
  }

  let body: PostBody;
  try {
    body = (await req.json()) as PostBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const hasMessage = typeof body.message === 'string' && body.message.trim().length > 0;
  const hasDecisions = Array.isArray(body.decisions) && body.decisions.length > 0;

  if (hasMessage && hasDecisions) {
    return NextResponse.json(
      { error: 'Send message OR decisions, not both' },
      { status: 400 }
    );
  }
  if (!hasMessage && !hasDecisions) {
    return NextResponse.json(
      { error: 'message or decisions is required' },
      { status: 400 }
    );
  }

  // Find or create chat session
  let sessionId: number;
  if (body.session_id == null) {
    if (hasDecisions) {
      return NextResponse.json(
        { error: 'Cannot resume without session_id' },
        { status: 400 }
      );
    }
    const rows = (await sql`
      INSERT INTO agent_chat_sessions (tenant_id, user_id, origin, registry_version, status)
      VALUES (${ctx.tenant.id}, ${ctx.userId}, 'chat', ${REGISTRY_VERSION}, 'open')
      RETURNING id
    `) as Array<{ id: number }>;
    sessionId = rows[0].id;
  } else {
    const rows = (await sql`
      SELECT id FROM agent_chat_sessions
      WHERE id = ${body.session_id} AND tenant_id = ${ctx.tenant.id}
      LIMIT 1
    `) as Array<{ id: number }>;
    if (rows.length === 0) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }
    sessionId = body.session_id;
  }

  let result;
  try {
    result = await runTurn({
      ctx,
      sessionId,
      userText: hasMessage ? body.message! : undefined,
      decisions: hasDecisions ? body.decisions : undefined,
      history: body.history ?? [],
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[/api/agent/chat] runTurn failed:', msg);
    await sql`
      UPDATE agent_chat_sessions
      SET status = 'errored', updated_at = NOW()
      WHERE id = ${sessionId} AND tenant_id = ${ctx.tenant.id}
    `;
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  // Roll usage totals into the session row
  await sql`
    UPDATE agent_chat_sessions
    SET total_input_tokens  = total_input_tokens + ${result.totalInputTokens},
        total_output_tokens = total_output_tokens + ${result.totalOutputTokens},
        total_cost_usd      = total_cost_usd + ${result.totalCostUsd},
        updated_at          = NOW()
    WHERE id = ${sessionId} AND tenant_id = ${ctx.tenant.id}
  `;

  return NextResponse.json({
    session_id: sessionId,
    assistant_text: result.assistantText,
    history: result.history,
    pending_approvals: result.pendingApprovals,
    usage: {
      iterations: result.iterations,
      input_tokens: result.totalInputTokens,
      output_tokens: result.totalOutputTokens,
      cost_usd: result.totalCostUsd,
      tool_calls: result.toolCalls,
    },
  });
}
