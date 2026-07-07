// Employee CRUD API (admin only)
//
// GET  → list employees
// POST → create employee
// PUT  → update employee (id in body)

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import { listEmployees, createEmployee, countEmployees, updateEmployee } from '@/lib/workforce/employees';

// Phone is required so SMS notifications (PTO decisions, shift reminders) can reach the employee.
// Accepts any input; normalizes to E.164 (+1XXXXXXXXXX) for Twilio.
function phoneDigits(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\D/g, '').replace(/^1/, '');
}
function validatePhone(v: unknown): string | null {
  const d = phoneDigits(v);
  if (d.length === 0) return 'Phone number is required';
  if (d.length !== 10) return 'Phone number must be 10 digits';
  return null;
}
function normalizePhone(v: unknown): string {
  return `+1${phoneDigits(v)}`;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }
  const { searchParams } = new URL(req.url);

  const status = searchParams.get('status') ?? 'active';
  const departmentId = searchParams.get('department_id') ? parseInt(searchParams.get('department_id')!) : undefined;
  const limit = parseInt(searchParams.get('limit') ?? '100');
  const offset = parseInt(searchParams.get('offset') ?? '0');

  const [employees, total] = await Promise.all([
    listEmployees(ctx.tenant.id, { status, departmentId, limit, offset }),
    countEmployees(ctx.tenant.id, status),
  ]);

  return NextResponse.json({ employees, total, limit, offset });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }
  const body = await req.json();

  if (!body.employee_number || !body.first_name || !body.last_name || !body.hire_date) {
    return NextResponse.json(
      { error: 'employee_number, first_name, last_name, and hire_date are required' },
      { status: 400 }
    );
  }

  const phoneError = validatePhone(body.phone);
  if (phoneError) return NextResponse.json({ error: phoneError }, { status: 400 });
  body.phone = normalizePhone(body.phone);

  try {
    const employee = await createEmployee(ctx.tenant.id, body);
    return NextResponse.json({ employee }, { status: 201 });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('unique constraint')) {
      return NextResponse.json({ error: 'Employee number already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return NextResponse.json(
      { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
      { status: 403 },
    );
  }

  const body = await req.json();
  const id = Number(body.id);
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }

  // Strip the id so it can't accidentally land in the SET clause.
  const { id: _omit, ...updates } = body;

  // Only validate phone if it's being changed in this PUT; partial updates may omit it.
  if ('phone' in updates) {
    const phoneError = validatePhone(updates.phone);
    if (phoneError) return NextResponse.json({ error: phoneError }, { status: 400 });
    updates.phone = normalizePhone(updates.phone);
  }

  try {
    const employee = await updateEmployee(ctx.tenant.id, id, updates);
    if (!employee) return NextResponse.json({ error: 'Employee not found' }, { status: 404 });
    return NextResponse.json({ employee });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('unique constraint')) {
      return NextResponse.json({ error: 'Employee number already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
