// CAO Orchestrator — runs the agentic loop for one user turn.
//
// Two entry modes:
//   1. New turn:  pass userText, no decisions. Orchestrator appends the user
//                 message and runs the loop.
//   2. Resume:    pass decisions for pending tool calls (no userText). The
//                 orchestrator finds the latest assistant message in history,
//                 processes its tool_use blocks per the decisions, and resumes.
//
// Pause-on-write semantics:
//   When the agent calls a write tool (readOnly: false), the orchestrator
//   checks if a matching decision is present in input.decisions. If not, it
//   halts the entire turn and returns pending_approvals. The client renders
//   approval cards, the user clicks approve/deny, and the next request comes
//   back with decisions for those tool_use_ids.
//
//   Read tools always auto-run (no decision needed).
//
// Multi-tenant safety: tools NEVER receive a tenant id from the model. The
// orchestrator passes ctx through directly. Even if the agent fabricates a
// tenant_id in its tool input, the handler ignores it.
//
// Why not Anthropic Managed Agents? Every CAO tool is a custom DB op against
// our Postgres — there's nothing for a per-session container to do. Hosting
// the loop ourselves keeps tenant context, DB credentials, and approval gates
// entirely host-side. We can graduate to Managed Agents later if a tool ever
// needs bash, code execution, or file ops (e.g. PDF parser for vendor invoices).

import { callAnthropic, type AnthropicMessage } from '@/lib/anthropic/client';
import { tquery } from '@/lib/db/tenant-query';
import type { TenantContext } from '@/lib/tenant';
import {
  TOOLS,
  REGISTRY_VERSION,
  getToolByName,
  buildSystemPrompt,
} from './registry';
import { logToolCall, summarizeOutput } from './audit';

// Default to opus-4-6 per global instructions; override per-environment if needed.
// Note: lib/anthropic/client.ts pricing table only knows opus-4 (legacy) at
// $15/$75 — costs will be over-reported for opus-4-6 ($5/$25) until that
// table is updated. Set CAO_AGENT_MODEL=claude-sonnet-4-5-20250929 to dodge.
const MODEL = process.env.CAO_AGENT_MODEL || 'claude-opus-4-6';
const MAX_ITERATIONS = 8;
const MAX_OUTPUT_TOKENS = 4096;
const TOOL_RESULT_MAX_BYTES = 50_000;

export interface OrchestratorMessage {
  role: 'user' | 'assistant';
  content: string | Array<Record<string, unknown>>;
}

export interface ToolDecision {
  tool_use_id: string;
  decision: 'approve' | 'deny';
  reason?: string;
}

export interface PendingApproval {
  tool_use_id: string;
  tool_name: string;
  module: string;
  input: Record<string, unknown>;
}

export interface RunTurnInput {
  ctx: TenantContext;
  sessionId: number | null;
  /** New user message. Mutually exclusive with `decisions`. */
  userText?: string | null;
  /** Decisions for pending tool calls from a prior halted turn. */
  decisions?: ToolDecision[];
  /** Prior turns. For a new turn, this excludes the new user message.
   *  For a resume, this is the full history including the assistant turn that
   *  contains the pending tool_use blocks. */
  history: OrchestratorMessage[];
}

export interface RunTurnResult {
  assistantText: string;
  history: OrchestratorMessage[];
  /** Non-empty when the orchestrator halted waiting for approval. */
  pendingApprovals: PendingApproval[];
  iterations: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  toolCalls: number;
}

interface ContentBlock {
  type: string;
  [k: string]: unknown;
}

export async function runTurn(input: RunTurnInput): Promise<RunTurnResult> {
  const { ctx, sessionId } = input;
  const tsql = tquery(ctx);

  // Filter tools by enabled modules for this tenant.
  const availableTools = TOOLS.filter((t) => ctx.modules.has(t.module));
  const apiTools = availableTools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
  }));

  const system = buildSystemPrompt(ctx.tenant.name);

  const history: OrchestratorMessage[] = [...input.history];
  const decisionsById = new Map(
    (input.decisions ?? []).map((d) => [d.tool_use_id, d])
  );
  const isResume = decisionsById.size > 0;

  if (input.userText && isResume) {
    throw new Error('Cannot pass both userText and decisions in the same turn');
  }
  if (!input.userText && !isResume) {
    throw new Error('runTurn requires either userText or decisions');
  }
  if (input.userText) {
    history.push({ role: 'user', content: input.userText });
  }

  let iterations = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;
  let toolCalls = 0;
  // First iteration on resume: skip the API call and process tool_uses from
  // the latest assistant message in history.
  let pendingResume = isResume;

  while (iterations < MAX_ITERATIONS) {
    iterations++;

    let content: ContentBlock[];
    if (pendingResume) {
      // Resume mode: take the latest assistant message and process its tool_uses
      const lastAssistant = [...history]
        .reverse()
        .find((m) => m.role === 'assistant');
      if (!lastAssistant || typeof lastAssistant.content === 'string') {
        throw new Error(
          'Resume requested but no assistant message with tool calls found'
        );
      }
      content = lastAssistant.content as ContentBlock[];
      pendingResume = false;
    } else {
      const result = await callAnthropic({
        feature: 'cao.agent',
        model: MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        system,
        messages: history as AnthropicMessage[],
        tools: apiTools,
        tenantId: ctx.tenant.id,
        userId: ctx.userId,
        metadata: {
          registry_version: REGISTRY_VERSION,
          session_id: sessionId,
          iteration: iterations,
        },
      });

      totalInputTokens += result.usage.input_tokens || 0;
      totalOutputTokens += result.usage.output_tokens || 0;
      totalCostUsd += result.cost_usd;

      content = result.content as ContentBlock[];
      history.push({
        role: 'assistant',
        content: content as Array<Record<string, unknown>>,
      });

      const tu = content.filter((b) => b.type === 'tool_use');
      if (tu.length === 0 || result.stop_reason === 'end_turn') {
        const text = content
          .filter((b) => b.type === 'text')
          .map((b) => (b.text as string) ?? '')
          .join('')
          .trim();
        return {
          assistantText: text,
          history,
          pendingApprovals: [],
          iterations,
          totalInputTokens,
          totalOutputTokens,
          totalCostUsd,
          toolCalls,
        };
      }
    }

    const toolUses = content.filter((b) => b.type === 'tool_use');

    // Pre-flight: any write tool without a decision halts the whole turn.
    // We must NOT execute any tools yet — Anthropic's API requires tool_results
    // for every tool_use in the previous assistant message before we can
    // continue, so partial execution would corrupt the conversation.
    const pendingApprovals: PendingApproval[] = [];
    for (const block of toolUses) {
      const tool = getToolByName(block.name as string);
      if (!tool) continue; // will surface as an error in the execution step
      if (tool.readOnly) continue;
      if (decisionsById.has(block.id as string)) continue;
      pendingApprovals.push({
        tool_use_id: block.id as string,
        tool_name: tool.name,
        module: tool.module,
        input: (block.input ?? {}) as Record<string, unknown>,
      });
    }

    if (pendingApprovals.length > 0) {
      return {
        assistantText: '',
        history,
        pendingApprovals,
        iterations,
        totalInputTokens,
        totalOutputTokens,
        totalCostUsd,
        toolCalls,
      };
    }

    // All tool_uses are runnable — execute them in order.
    const toolResults: Array<Record<string, unknown>> = [];
    for (const block of toolUses) {
      const toolName = block.name as string;
      const toolUseId = block.id as string;
      const toolInput = (block.input ?? {}) as Record<string, unknown>;
      toolCalls++;

      const tool = getToolByName(toolName);
      const start = Date.now();
      let output: unknown = null;
      let error: string | null = null;
      let resultJson: string;
      let auditDecision: 'auto' | 'approved' | 'denied' | 'error' = 'auto';

      if (!tool) {
        error = `Unknown tool: ${toolName}`;
        auditDecision = 'error';
        resultJson = JSON.stringify({ error });
      } else if (!ctx.modules.has(tool.module)) {
        error = `Tool ${toolName} requires module "${tool.module}", which is not enabled for this tenant.`;
        auditDecision = 'error';
        resultJson = JSON.stringify({ error });
      } else if (tool.readOnly) {
        try {
          output = await tool.handler({ input: toolInput, ctx, tsql });
          resultJson = JSON.stringify(output);
          if (resultJson.length > TOOL_RESULT_MAX_BYTES) {
            resultJson = JSON.stringify({
              truncated: true,
              hint: 'Result was too large. Use a more specific filter or smaller limit.',
            });
          }
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
          auditDecision = 'error';
          resultJson = JSON.stringify({ error });
        }
      } else {
        // Write tool — must have a decision (we halted above if not)
        const decision = decisionsById.get(toolUseId);
        if (!decision || decision.decision === 'deny') {
          error = decision?.reason
            ? `User denied this action: ${decision.reason}`
            : 'User denied this action.';
          auditDecision = 'denied';
          resultJson = JSON.stringify({ error });
        } else {
          try {
            output = await tool.handler({ input: toolInput, ctx, tsql });
            resultJson = JSON.stringify(output);
            if (resultJson.length > TOOL_RESULT_MAX_BYTES) {
              resultJson = JSON.stringify({
                truncated: true,
                hint: 'Result was too large to return.',
              });
            }
            auditDecision = 'approved';
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
            auditDecision = 'error';
            resultJson = JSON.stringify({ error });
          }
        }
      }

      await logToolCall({
        tenant_id: ctx.tenant.id,
        session_id: sessionId,
        user_id: ctx.userId,
        tool_name: toolName,
        module: tool?.module ?? 'unknown',
        decision: auditDecision,
        input: toolInput,
        output_summary: error ?? summarizeOutput(output),
        duration_ms: Date.now() - start,
        error,
      });

      const resultBlock: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: toolUseId,
        content: resultJson,
      };
      if (error) resultBlock.is_error = true;
      toolResults.push(resultBlock);
    }

    history.push({ role: 'user', content: toolResults });
  }

  // Hit max iterations
  return {
    assistantText:
      '(agent stopped after maximum iterations — please rephrase or break the task into smaller steps)',
    history,
    pendingApprovals: [],
    iterations,
    totalInputTokens,
    totalOutputTokens,
    totalCostUsd,
    toolCalls,
  };
}
