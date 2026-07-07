// POST /api/assistant/chat — conversational AI chat with tool use.
//
// Owner/admin only. Sends the full message history to Claude with a
// read-only toolset (workforce schedules + employees). Claude reasons over
// the data and returns a natural-language response — useful for "what does
// Saturday look like", "who can cover Ariel's shift", "suggest a schedule
// for the yard crew next week", etc.
//
// Model: claude-opus-4-7 with adaptive thinking. Non-streaming for v1 —
// the agentic loop completes in 5–20s typically. Logs token usage via the
// existing callAnthropic wrapper.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getTenantContext } from '@/lib/tenant';
import { callAnthropic } from '@/lib/anthropic/client';
import { CHAT_TOOLS, runChatTool, type ToolContext } from '@/lib/assistant/chat-tools';
import { getEmployeeByUserId } from '@/lib/workforce/employees';

const MAX_TOOL_ROUNDS = 10;
const MODEL = 'claude-opus-4-7';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string | Array<unknown>;
}

function systemPrompt(today: string, tz: string, tenantName: string): string {
  return `You are a helpful AI assistant for ${tenantName}, embedded in their workforce / operations app.

Today is ${today} in ${tz}. The user is an owner or admin who is asking about scheduling, staffing, and operational decisions.

READ tools (use freely to look up the truth before answering):
- list_workforce_schedules — published/confirmed shifts in a date range
- list_employees — roster + PTO balances
- list_pending_time_off — PTO requests waiting on review (with coverage overlaps)

WRITE tools (these actually change the database — use them when the admin asks you to do something, but follow the rules below):
- approve_time_off / deny_time_off — PTO decisions
- create_schedule_shift — add a new draft shift for an employee
- update_schedule_shift — change date / start / end / break on an existing shift
- cancel_schedule_shift — remove a shift

Rules for write tools:
1. Look up the real data first. Before approving PTO, call list_pending_time_off to get the request_id and see overlaps. Before editing a shift, call list_workforce_schedules to get the schedule_id.
2. Use ids, not names. The schedule_id and request_id from the read tools are what the write tools require.
3. Resolve dates against today's date in ${tz}. "Tomorrow", "Friday", "next week" must be turned into concrete YYYY-MM-DD before you call a tool.
4. Confirm before bulk or risky changes. If the user says "approve all PTO" or "cancel everyone's Saturday", briefly state what you're about to do and wait for them to confirm in the next message. Single, specific requests ("approve Ariel's vacation request") you can act on immediately.
5. Coverage conflicts on approve: if approve_time_off returns coverage_conflict, surface who else is already off and ask the user whether to proceed. Only re-call with coverage_confirmed=true after they say yes.
6. After a successful write, briefly say what changed (employee, dates, times) so the admin can sanity-check.

When a date is ambiguous, resolve it against today and confirm in your response.

Be concrete and actionable. Keep responses tight — bullet lists and short paragraphs. No preamble like "Sure, I'd be happy to help".`;
}

interface ContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await getTenantContext(session);
  if (!ctx) return NextResponse.json({ error: 'No tenant context' }, { status: 401 });

  let body: { messages?: ChatMessage[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: 'messages[] required' }, { status: 400 });
  }

  const tz = 'America/New_York';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD

  // Resolve the admin's workforce employee id so approve/deny tools can stamp
  // a real reviewer. Falls back to userId when they have no employee record.
  const adminEmployee = await getEmployeeByUserId(ctx.tenant.id, ctx.userId);
  const toolCtx: ToolContext = {
    tenantId: ctx.tenant.id,
    timezone: tz,
    adminEmployeeId: adminEmployee?.id,
    userId: ctx.userId,
  };

  // Build the conversation locally so we can append assistant turns + tool results.
  const messages: ChatMessage[] = body.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  let finalText = '';
  let totalToolUses = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await callAnthropic({
      feature: 'assistant.chat',
      model: MODEL,
      max_tokens: 16000,
      system: systemPrompt(today, tz, ctx.tenant.name),
      messages,
      tools: CHAT_TOOLS as unknown as unknown[],
      tenantId: ctx.tenant.id,
      userId: ctx.userId,
    });

    const blocks = result.content as ContentBlock[];

    // Append the assistant turn verbatim so tool_use IDs match in the next round.
    messages.push({ role: 'assistant', content: blocks as unknown[] });

    if (result.stop_reason !== 'tool_use') {
      finalText = blocks.filter((b) => b.type === 'text').map((b) => b.text || '').join('').trim();
      break;
    }

    // Execute every tool_use block in this assistant turn, then send results back.
    const toolResults: Array<Record<string, unknown>> = [];
    for (const block of blocks) {
      if (block.type !== 'tool_use' || !block.id || !block.name) continue;
      totalToolUses++;
      try {
        const out = await runChatTool(block.name, block.input ?? {}, toolCtx);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: JSON.stringify(out),
        });
      } catch (err: unknown) {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: `Error running ${block.name}: ${err instanceof Error ? err.message : String(err)}`,
          is_error: true,
        });
      }
    }

    messages.push({ role: 'user', content: toolResults });
  }

  if (!finalText) {
    finalText = 'Sorry — I ran out of tool-call rounds before reaching an answer. Try narrowing the question.';
  }

  return NextResponse.json({
    reply: finalText,
    tool_uses: totalToolUses,
  });
}

export const dynamic = 'force-dynamic';
