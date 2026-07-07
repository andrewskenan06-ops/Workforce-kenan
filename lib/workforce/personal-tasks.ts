import { sql } from '@/lib/db';

// ── Types ───────────────────────────────────────────────────────────

export type TaskCategory = 'culture' | 'safety' | 'operational' | 'equipment' | 'compliance' | 'custom';
export type TaskContentType = 'text' | 'video' | 'audio' | 'mixed';
export type TaskInteractionType = 'acknowledge' | 'quiz' | 'checklist' | 'response';

export interface PersonalTask {
  id: number;
  tenant_id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
  // ── Briefing-style rich content (mirrors workforce_briefings) ──
  briefing_category: TaskCategory;
  content_type: TaskContentType;
  text_content: string | null;
  video_url: string | null;
  video_playback_id: string | null;
  video_duration_sec: number | null;
  thumbnail_url: string | null;
  audio_url: string | null;
  interaction_type: TaskInteractionType;
  interaction_prompt: string | null;
  checklist_items: string[] | null;
  min_watch_pct: number;
  gates_clock_in: boolean;
  gates_clock_out: boolean;
}

export interface PersonalTaskWithCounts extends PersonalTask {
  assigned_count: number;
  completed_count: number;
}

export interface PersonalTaskAssignment {
  id: number;
  task_id: number;
  tenant_id: string;
  employee_id: number;
  assigned_at: string;
  completed_at: string | null;
  completion_note: string | null;
}

export interface AssigneeStatus {
  assignment_id: number;
  employee_id: number;
  first_name: string;
  last_name: string;
  preferred_name: string | null;
  employee_number: string;
  completed_at: string | null;
  completion_note: string | null;
  assigned_at: string;
}

export interface EmployeeTask {
  assignment_id: number;
  task_id: number;
  title: string;
  description: string | null;
  due_date: string | null;
  assigned_at: string;
  completed_at: string | null;
  completion_note: string | null;
  // Rich content the employee sees (mirrors briefings).
  briefing_category: TaskCategory;
  content_type: TaskContentType;
  text_content: string | null;
  video_url: string | null;
  video_playback_id: string | null;
  audio_url: string | null;
  interaction_type: TaskInteractionType;
  interaction_prompt: string | null;
  checklist_items: string[] | null;
  gates_clock_in: boolean;
}

// ── Queries ─────────────────────────────────────────────────────────

export async function listPersonalTasks(tenantId: string): Promise<PersonalTaskWithCounts[]> {
  return (await sql`
    SELECT t.*,
      COALESCE(a.assigned_count, 0)::int  AS assigned_count,
      COALESCE(a.completed_count, 0)::int AS completed_count
    FROM workforce_personal_tasks t
    LEFT JOIN (
      SELECT task_id,
        COUNT(*)                                   AS assigned_count,
        COUNT(*) FILTER (WHERE completed_at IS NOT NULL) AS completed_count
      FROM workforce_personal_task_assignments
      WHERE tenant_id = ${tenantId}
      GROUP BY task_id
    ) a ON a.task_id = t.id
    WHERE t.tenant_id = ${tenantId}
    ORDER BY t.created_at DESC
  `) as unknown as PersonalTaskWithCounts[];
}

export async function getPersonalTask(tenantId: string, taskId: number): Promise<PersonalTask | null> {
  const rows = (await sql`
    SELECT * FROM workforce_personal_tasks
    WHERE tenant_id = ${tenantId} AND id = ${taskId}
    LIMIT 1
  `) as unknown as PersonalTask[];
  return rows[0] ?? null;
}

export async function getAssigneeStatus(tenantId: string, taskId: number): Promise<AssigneeStatus[]> {
  return (await sql`
    SELECT a.id AS assignment_id,
           a.employee_id,
           a.assigned_at,
           a.completed_at,
           a.completion_note,
           e.first_name, e.last_name, e.preferred_name, e.employee_number
    FROM workforce_personal_task_assignments a
    JOIN workforce_employees e ON e.id = a.employee_id
    WHERE a.task_id = ${taskId} AND a.tenant_id = ${tenantId}
    ORDER BY e.last_name, e.first_name
  `) as unknown as AssigneeStatus[];
}

export interface RichTaskFields {
  briefing_category?: TaskCategory;
  content_type?: TaskContentType;
  text_content?: string | null;
  video_url?: string | null;
  video_playback_id?: string | null;
  video_duration_sec?: number | null;
  thumbnail_url?: string | null;
  audio_url?: string | null;
  interaction_type?: TaskInteractionType;
  interaction_prompt?: string | null;
  checklist_items?: string[] | null;
  min_watch_pct?: number;
  gates_clock_in?: boolean;
  gates_clock_out?: boolean;
}

export interface CreatePersonalTaskInput extends RichTaskFields {
  title: string;
  description?: string | null;
  due_date?: string | null;
  employee_ids: number[];
  created_by_user_id?: number | null;
}

export async function createPersonalTask(
  tenantId: string,
  input: CreatePersonalTaskInput,
): Promise<PersonalTask> {
  const rows = (await sql`
    INSERT INTO workforce_personal_tasks (
      tenant_id, title, description, due_date, created_by_user_id,
      briefing_category, content_type, text_content,
      video_url, video_playback_id, video_duration_sec, thumbnail_url, audio_url,
      interaction_type, interaction_prompt, checklist_items,
      min_watch_pct, gates_clock_in, gates_clock_out
    ) VALUES (
      ${tenantId}, ${input.title}, ${input.description ?? null}, ${input.due_date ?? null}, ${input.created_by_user_id ?? null},
      ${input.briefing_category ?? 'custom'}, ${input.content_type ?? 'text'}, ${input.text_content ?? null},
      ${input.video_url ?? null}, ${input.video_playback_id ?? null}, ${input.video_duration_sec ?? null}, ${input.thumbnail_url ?? null}, ${input.audio_url ?? null},
      ${input.interaction_type ?? 'acknowledge'}, ${input.interaction_prompt ?? null}, ${input.checklist_items ? JSON.stringify(input.checklist_items) : null},
      ${input.min_watch_pct ?? 80}, ${input.gates_clock_in ?? true}, ${input.gates_clock_out ?? false}
    )
    RETURNING *
  `) as unknown as PersonalTask[];
  const task = rows[0];

  if (input.employee_ids.length > 0) {
    await assignEmployees(tenantId, task.id, input.employee_ids);
  }

  return task;
}

export interface UpdatePersonalTaskInput extends RichTaskFields {
  title?: string;
  description?: string | null;
  due_date?: string | null;
  employee_ids?: number[];
}

export async function updatePersonalTask(
  tenantId: string,
  taskId: number,
  input: UpdatePersonalTaskInput,
): Promise<PersonalTask | null> {
  const current = await getPersonalTask(tenantId, taskId);
  if (!current) return null;

  const rows = (await sql`
    UPDATE workforce_personal_tasks SET
      title              = ${input.title              ?? current.title},
      description        = ${input.description        !== undefined ? input.description        : current.description},
      due_date           = ${input.due_date           !== undefined ? input.due_date           : current.due_date},
      briefing_category  = ${input.briefing_category  ?? current.briefing_category},
      content_type       = ${input.content_type       ?? current.content_type},
      text_content       = ${input.text_content       !== undefined ? input.text_content       : current.text_content},
      video_url          = ${input.video_url          !== undefined ? input.video_url          : current.video_url},
      video_playback_id  = ${input.video_playback_id  !== undefined ? input.video_playback_id  : current.video_playback_id},
      video_duration_sec = ${input.video_duration_sec !== undefined ? input.video_duration_sec : current.video_duration_sec},
      thumbnail_url      = ${input.thumbnail_url      !== undefined ? input.thumbnail_url      : current.thumbnail_url},
      audio_url          = ${input.audio_url          !== undefined ? input.audio_url          : current.audio_url},
      interaction_type   = ${input.interaction_type   ?? current.interaction_type},
      interaction_prompt = ${input.interaction_prompt !== undefined ? input.interaction_prompt : current.interaction_prompt},
      checklist_items    = ${input.checklist_items !== undefined
                              ? (input.checklist_items ? JSON.stringify(input.checklist_items) : null)
                              : (current.checklist_items ? JSON.stringify(current.checklist_items) : null)},
      min_watch_pct      = ${input.min_watch_pct      ?? current.min_watch_pct},
      gates_clock_in     = ${input.gates_clock_in     ?? current.gates_clock_in},
      gates_clock_out    = ${input.gates_clock_out    ?? current.gates_clock_out},
      updated_at         = NOW()
    WHERE tenant_id = ${tenantId} AND id = ${taskId}
    RETURNING *
  `) as unknown as PersonalTask[];

  if (input.employee_ids) {
    await syncAssignees(tenantId, taskId, input.employee_ids);
  }

  return rows[0] ?? null;
}

export async function deletePersonalTask(tenantId: string, taskId: number): Promise<boolean> {
  const rows = await sql`
    DELETE FROM workforce_personal_tasks
    WHERE tenant_id = ${tenantId} AND id = ${taskId}
    RETURNING id
  `;
  return rows.length > 0;
}

// ── Assignments ─────────────────────────────────────────────────────

async function assignEmployees(tenantId: string, taskId: number, employeeIds: number[]): Promise<void> {
  for (const employeeId of employeeIds) {
    await sql`
      INSERT INTO workforce_personal_task_assignments (task_id, tenant_id, employee_id)
      VALUES (${taskId}, ${tenantId}, ${employeeId})
      ON CONFLICT (task_id, employee_id) DO NOTHING
    `;
  }
}

// Replace the assignee set: insert any new ids, drop any that were removed.
// Existing completion rows for kept employees are preserved.
async function syncAssignees(tenantId: string, taskId: number, employeeIds: number[]): Promise<void> {
  const existing = (await sql`
    SELECT employee_id FROM workforce_personal_task_assignments
    WHERE task_id = ${taskId} AND tenant_id = ${tenantId}
  `) as Array<{ employee_id: number }>;

  const existingSet = new Set(existing.map((r) => r.employee_id));
  const targetSet = new Set(employeeIds);

  const toAdd = employeeIds.filter((id) => !existingSet.has(id));
  const toRemove = [...existingSet].filter((id) => !targetSet.has(id));

  if (toAdd.length) await assignEmployees(tenantId, taskId, toAdd);

  for (const employeeId of toRemove) {
    await sql`
      DELETE FROM workforce_personal_task_assignments
      WHERE task_id = ${taskId} AND tenant_id = ${tenantId} AND employee_id = ${employeeId}
    `;
  }
}

// ── Employee-side ───────────────────────────────────────────────────

export async function listTasksForEmployee(tenantId: string, employeeId: number): Promise<EmployeeTask[]> {
  return (await sql`
    SELECT a.id AS assignment_id,
           a.task_id,
           t.title, t.description, t.due_date,
           a.assigned_at, a.completed_at, a.completion_note,
           t.briefing_category, t.content_type, t.text_content,
           t.video_url, t.video_playback_id, t.audio_url,
           t.interaction_type, t.interaction_prompt, t.checklist_items,
           t.gates_clock_in
    FROM workforce_personal_task_assignments a
    JOIN workforce_personal_tasks t ON t.id = a.task_id
    WHERE a.tenant_id = ${tenantId} AND a.employee_id = ${employeeId}
    ORDER BY a.completed_at IS NULL DESC,
             COALESCE(t.due_date, t.created_at::date),
             t.created_at DESC
  `) as unknown as EmployeeTask[];
}

export async function completeAssignment(
  tenantId: string,
  employeeId: number,
  assignmentId: number,
  note: string | null,
): Promise<PersonalTaskAssignment | null> {
  const rows = (await sql`
    UPDATE workforce_personal_task_assignments
    SET completed_at = NOW(),
        completion_note = ${note}
    WHERE id = ${assignmentId}
      AND tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND completed_at IS NULL
    RETURNING *
  `) as unknown as PersonalTaskAssignment[];
  return rows[0] ?? null;
}

export async function reopenAssignment(
  tenantId: string,
  employeeId: number,
  assignmentId: number,
): Promise<PersonalTaskAssignment | null> {
  const rows = (await sql`
    UPDATE workforce_personal_task_assignments
    SET completed_at = NULL,
        completion_note = NULL
    WHERE id = ${assignmentId}
      AND tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
    RETURNING *
  `) as unknown as PersonalTaskAssignment[];
  return rows[0] ?? null;
}

// Pending (uncompleted) tasks for an employee, ordered by due date then by
// when they were assigned. Used by the clock terminal to gate clock-in the
// same way briefings do.
export async function listPendingTasksForEmployee(
  tenantId: string,
  employeeId: number,
): Promise<EmployeeTask[]> {
  return (await sql`
    SELECT a.id AS assignment_id,
           a.task_id,
           t.title, t.description, t.due_date,
           a.assigned_at, a.completed_at, a.completion_note,
           t.briefing_category, t.content_type, t.text_content,
           t.video_url, t.video_playback_id, t.audio_url,
           t.interaction_type, t.interaction_prompt, t.checklist_items,
           t.gates_clock_in
    FROM workforce_personal_task_assignments a
    JOIN workforce_personal_tasks t ON t.id = a.task_id
    WHERE a.tenant_id = ${tenantId}
      AND a.employee_id = ${employeeId}
      AND a.completed_at IS NULL
      AND t.gates_clock_in = TRUE
    ORDER BY COALESCE(t.due_date, t.created_at::date), t.created_at
  `) as unknown as EmployeeTask[];
}

export async function countOpenTasksForEmployee(tenantId: string, employeeId: number): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS n
    FROM workforce_personal_task_assignments
    WHERE tenant_id = ${tenantId}
      AND employee_id = ${employeeId}
      AND completed_at IS NULL
  `) as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}
