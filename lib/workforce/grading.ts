// AI comprehension grading.
//
// For briefings with interaction_type = 'response' (free-form), Claude grades
// the employee's answer against a rubric. This gives better signal than
// multiple-choice and surfaces actual understanding.
//
// Rubric lives on workforce_briefing_rubrics. Per-attempt grades are stored
// on workforce_response_grades.
//
// Admin can override (reviewed_by + override_passed) if they disagree with
// the AI. Overrides do not re-train — they just flag the case for the admin
// rubric-tuning review.

import { sql } from '@/lib/db';
import { callAnthropic } from '@/lib/anthropic/client';

export interface BriefingRubric {
  id: number;
  tenant_id: string;
  briefing_id: number;
  key_concepts: Array<{ concept: string; weight: number; keywords?: string[] }>;
  pass_threshold: number;
  min_length_chars: number;
  max_length_chars: number;
  rubric_prompt: string | null;
  ai_model: string;
}

export interface ResponseGrade {
  id: number;
  tenant_id: string;
  completion_id: number;
  briefing_id: number;
  employee_id: number;
  response_text: string;
  overall_score: number;
  passed: boolean;
  concept_scores: Array<{ concept: string; hit: boolean; evidence: string }>;
  ai_feedback: string | null;
  ai_coaching_tip: string | null;
  ai_model: string | null;
  ai_cost_usd: number | null;
  reviewed_by: number | null;
  reviewed_at: string | null;
  override_passed: boolean | null;
  override_notes: string | null;
  created_at: string;
}

export async function upsertRubric(
  tenantId: string,
  briefingId: number,
  rubric: Omit<BriefingRubric, 'id' | 'tenant_id' | 'briefing_id' | 'ai_model'> & { ai_model?: string }
): Promise<BriefingRubric> {
  const rows = (await sql`
    INSERT INTO workforce_briefing_rubrics (
      tenant_id, briefing_id, key_concepts, pass_threshold,
      min_length_chars, max_length_chars, rubric_prompt, ai_model
    ) VALUES (
      ${tenantId}, ${briefingId}, ${JSON.stringify(rubric.key_concepts)},
      ${rubric.pass_threshold}, ${rubric.min_length_chars}, ${rubric.max_length_chars},
      ${rubric.rubric_prompt ?? null}, ${rubric.ai_model ?? 'claude-haiku-4-5-20251001'}
    )
    ON CONFLICT (tenant_id, briefing_id) DO UPDATE SET
      key_concepts = EXCLUDED.key_concepts,
      pass_threshold = EXCLUDED.pass_threshold,
      min_length_chars = EXCLUDED.min_length_chars,
      max_length_chars = EXCLUDED.max_length_chars,
      rubric_prompt = EXCLUDED.rubric_prompt,
      ai_model = EXCLUDED.ai_model,
      updated_at = NOW()
    RETURNING *
  `) as unknown as BriefingRubric[];
  return rows[0];
}

export async function getRubric(tenantId: string, briefingId: number): Promise<BriefingRubric | null> {
  const rows = (await sql`
    SELECT * FROM workforce_briefing_rubrics
    WHERE tenant_id = ${tenantId} AND briefing_id = ${briefingId}
    LIMIT 1
  `) as unknown as BriefingRubric[];
  return rows[0] ?? null;
}

/** Grade a response, persist, and return the grade. */
export async function gradeResponse(
  tenantId: string,
  completionId: number,
  responseText: string
): Promise<ResponseGrade> {
  const completionRows = (await sql`
    SELECT bc.id, bc.briefing_id, bc.employee_id, b.title, b.text_content, b.interaction_prompt
    FROM workforce_briefing_completions bc
    JOIN workforce_briefings b ON b.id = bc.briefing_id AND b.tenant_id = bc.tenant_id
    WHERE bc.tenant_id = ${tenantId} AND bc.id = ${completionId}
    LIMIT 1
  `) as unknown as Array<{
    id: number;
    briefing_id: number;
    employee_id: number;
    title: string;
    text_content: string | null;
    interaction_prompt: string | null;
  }>;
  if (!completionRows[0]) throw new Error(`Completion ${completionId} not found`);
  const comp = completionRows[0];

  const rubric = await getRubric(tenantId, comp.briefing_id);
  const concepts = rubric?.key_concepts ?? [{ concept: 'Understood the briefing', weight: 1 }];
  const passThreshold = rubric?.pass_threshold ?? 0.7;
  const minLen = rubric?.min_length_chars ?? 20;
  const maxLen = rubric?.max_length_chars ?? 2000;
  const model = rubric?.ai_model ?? 'claude-haiku-4-5-20251001';

  // Short-circuit trivial cases (too short/long)
  if (responseText.length < minLen) {
    return persistGrade(tenantId, comp, responseText, {
      overall_score: 0,
      passed: false,
      concept_scores: concepts.map((c) => ({ concept: c.concept, hit: false, evidence: 'response too short' })),
      ai_feedback: `Please write at least ${minLen} characters explaining what you learned.`,
      ai_coaching_tip: null,
      ai_model: null,
      ai_cost_usd: 0,
    });
  }
  const trimmed = responseText.slice(0, maxLen);

  const conceptsBlock = concepts
    .map((c, i) => `${i + 1}. ${c.concept} (weight ${c.weight}${c.keywords?.length ? `; keywords: ${c.keywords.join(', ')}` : ''})`)
    .join('\n');

  const customPrompt = rubric?.rubric_prompt
    ? `\nAdditional grading guidance: ${rubric.rubric_prompt}`
    : '';

  const result = await callAnthropic({
    feature: 'workforce.response_grading',
    model,
    max_tokens: 600,
    temperature: 0.1,
    system: `You grade a workforce briefing comprehension response. You decide whether the employee has understood the briefing by checking their answer against a list of key concepts. You are fair but not lenient. Safety concepts matter: do not pass a response that misses a safety-critical concept.

Rules:
- For each key concept: mark hit=true only if the response CLEARLY conveys understanding of that concept (not just echoes the prompt).
- Compute an overall weighted score 0.00-1.00 based on hit concepts and their weights.
- passed = overall_score >= pass_threshold.
- Provide ai_feedback (1-2 sentences, what was good / missing; conversational, not harsh).
- If passed=false, provide ai_coaching_tip (1 sentence, what to re-learn).
${customPrompt}

Output strict JSON:
{
  "overall_score": 0.85,
  "passed": true,
  "concept_scores": [{"concept": "...", "hit": true, "evidence": "..."}],
  "ai_feedback": "...",
  "ai_coaching_tip": null
}`,
    messages: [
      {
        role: 'user',
        content: `Briefing: ${comp.title}
Body: ${(comp.text_content ?? '').slice(0, 2000)}
Prompt: ${comp.interaction_prompt ?? '(no prompt)'}

Key concepts to check:
${conceptsBlock}
Pass threshold: ${passThreshold}

Employee response:
${trimmed}`,
      },
    ],
    tenantId,
  });

  let parsed: {
    overall_score: number;
    passed: boolean;
    concept_scores: Array<{ concept: string; hit: boolean; evidence: string }>;
    ai_feedback: string;
    ai_coaching_tip: string | null;
  };
  try {
    const m = result.text.match(/\{[\s\S]*\}/);
    parsed = JSON.parse(m?.[0] ?? result.text);
  } catch {
    // Fallback: neutral grade
    parsed = {
      overall_score: 0.5,
      passed: false,
      concept_scores: concepts.map((c) => ({ concept: c.concept, hit: false, evidence: 'grading unavailable' })),
      ai_feedback: 'Your response was received but could not be graded automatically. A supervisor will review.',
      ai_coaching_tip: null,
    };
  }

  return persistGrade(tenantId, comp, trimmed, {
    ...parsed,
    ai_model: model,
    ai_cost_usd: result.cost_usd,
  });
}

async function persistGrade(
  tenantId: string,
  comp: { id: number; briefing_id: number; employee_id: number },
  responseText: string,
  grade: {
    overall_score: number;
    passed: boolean;
    concept_scores: Array<{ concept: string; hit: boolean; evidence: string }>;
    ai_feedback: string | null;
    ai_coaching_tip: string | null;
    ai_model: string | null;
    ai_cost_usd: number | null;
  }
): Promise<ResponseGrade> {
  const rows = (await sql`
    INSERT INTO workforce_response_grades (
      tenant_id, completion_id, briefing_id, employee_id,
      response_text, overall_score, passed, concept_scores,
      ai_feedback, ai_coaching_tip, ai_model, ai_cost_usd
    ) VALUES (
      ${tenantId}, ${comp.id}, ${comp.briefing_id}, ${comp.employee_id},
      ${responseText}, ${grade.overall_score}, ${grade.passed}, ${JSON.stringify(grade.concept_scores)},
      ${grade.ai_feedback}, ${grade.ai_coaching_tip}, ${grade.ai_model}, ${grade.ai_cost_usd}
    )
    RETURNING *
  `) as unknown as ResponseGrade[];

  // Sync interaction_passed on the completion
  await sql`
    UPDATE workforce_briefing_completions SET
      interaction_passed = ${grade.passed},
      interaction_response = ${JSON.stringify({ response: responseText, grade_id: rows[0].id })},
      completed_at = CASE WHEN ${grade.passed} THEN NOW() ELSE completed_at END,
      updated_at = NOW()
    WHERE id = ${comp.id}
  `;

  return rows[0];
}

/** Admin override of an AI grade. */
export async function overrideGrade(
  tenantId: string,
  gradeId: number,
  reviewerId: number,
  passed: boolean,
  notes?: string
): Promise<ResponseGrade> {
  const rows = (await sql`
    UPDATE workforce_response_grades SET
      reviewed_by = ${reviewerId},
      reviewed_at = NOW(),
      override_passed = ${passed},
      override_notes = ${notes ?? null}
    WHERE tenant_id = ${tenantId} AND id = ${gradeId}
    RETURNING *
  `) as unknown as ResponseGrade[];
  if (rows[0]) {
    await sql`
      UPDATE workforce_briefing_completions SET
        interaction_passed = ${passed},
        completed_at = CASE WHEN ${passed} THEN NOW() ELSE completed_at END,
        updated_at = NOW()
      WHERE id = ${rows[0].completion_id}
    `;
  }
  return rows[0];
}
