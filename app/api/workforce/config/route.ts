// Workforce configuration API — CRUD for all setup entities
//
// GET  ?entity=departments|positions|shift_templates|holidays|ot_rules|break_rules|accrual_policies|earning_types|deduction_types
// POST { entity, action: "create"|"update"|"delete", ...data }

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import {
  listDepartments, createDepartment, updateDepartment, deleteDepartment,
  listPositions, createPosition, updatePosition,
  listShiftTemplatesConfig, createShiftTemplate, updateShiftTemplate,
  listHolidays, createHoliday, deleteHoliday,
  listOvertimeRules, createOvertimeRule,
  listBreakRules, createBreakRule,
  listAccrualPolicies, createAccrualPolicy,
  listEarningTypes, createEarningType,
  listDeductionTypes, createDeductionType,
} from '@/lib/workforce/config';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role === 'employee') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const { searchParams } = new URL(req.url);
  const entity = searchParams.get('entity');

  switch (entity) {
    case 'departments': return NextResponse.json({ data: await listDepartments(ctx.tenant.id) });
    case 'positions': return NextResponse.json({ data: await listPositions(ctx.tenant.id) });
    case 'shift_templates': return NextResponse.json({ data: await listShiftTemplatesConfig(ctx.tenant.id) });
    case 'holidays': {
      const year = searchParams.get('year') ? parseInt(searchParams.get('year')!) : undefined;
      return NextResponse.json({ data: await listHolidays(ctx.tenant.id, year) });
    }
    case 'ot_rules': return NextResponse.json({ data: await listOvertimeRules(ctx.tenant.id) });
    case 'break_rules': return NextResponse.json({ data: await listBreakRules(ctx.tenant.id) });
    case 'accrual_policies': return NextResponse.json({ data: await listAccrualPolicies(ctx.tenant.id) });
    case 'earning_types': return NextResponse.json({ data: await listEarningTypes(ctx.tenant.id) });
    case 'deduction_types': return NextResponse.json({ data: await listDeductionTypes(ctx.tenant.id) });
    case 'all': {
      const [departments, positions, shiftTemplates, holidays, otRules, breakRules, accrualPolicies, earningTypes, deductionTypes] = await Promise.all([
        listDepartments(ctx.tenant.id), listPositions(ctx.tenant.id), listShiftTemplatesConfig(ctx.tenant.id),
        listHolidays(ctx.tenant.id, new Date().getFullYear()), listOvertimeRules(ctx.tenant.id),
        listBreakRules(ctx.tenant.id), listAccrualPolicies(ctx.tenant.id),
        listEarningTypes(ctx.tenant.id), listDeductionTypes(ctx.tenant.id),
      ]);
      return NextResponse.json({ departments, positions, shiftTemplates, holidays, otRules, breakRules, accrualPolicies, earningTypes, deductionTypes });
    }
    default: return NextResponse.json({ error: 'entity param required: departments, positions, shift_templates, holidays, ot_rules, break_rules, accrual_policies, earning_types, deduction_types, or all' }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const ctx = await requireTenantContext();
  const body = await req.json();
  const { entity, action = 'create', id, ...data } = body;

  try {
    switch (entity) {
      case 'departments':
        if (action === 'create') return NextResponse.json({ data: await createDepartment(ctx.tenant.id, data) }, { status: 201 });
        if (action === 'update') return NextResponse.json({ data: await updateDepartment(ctx.tenant.id, id, data) });
        if (action === 'delete') return NextResponse.json({ deleted: await deleteDepartment(ctx.tenant.id, id) });
        break;
      case 'positions':
        if (action === 'create') return NextResponse.json({ data: await createPosition(ctx.tenant.id, data) }, { status: 201 });
        if (action === 'update') return NextResponse.json({ data: await updatePosition(ctx.tenant.id, id, data) });
        break;
      case 'shift_templates':
        if (action === 'create') return NextResponse.json({ data: await createShiftTemplate(ctx.tenant.id, data) }, { status: 201 });
        if (action === 'update') return NextResponse.json({ data: await updateShiftTemplate(ctx.tenant.id, id, data) });
        break;
      case 'holidays':
        if (action === 'create') return NextResponse.json({ data: await createHoliday(ctx.tenant.id, data) }, { status: 201 });
        if (action === 'delete') return NextResponse.json({ deleted: await deleteHoliday(ctx.tenant.id, id) });
        break;
      case 'ot_rules':
        if (action === 'create') return NextResponse.json({ data: await createOvertimeRule(ctx.tenant.id, data) }, { status: 201 });
        break;
      case 'break_rules':
        if (action === 'create') return NextResponse.json({ data: await createBreakRule(ctx.tenant.id, data) }, { status: 201 });
        break;
      case 'accrual_policies':
        if (action === 'create') return NextResponse.json({ data: await createAccrualPolicy(ctx.tenant.id, data) }, { status: 201 });
        break;
      case 'earning_types':
        if (action === 'create') return NextResponse.json({ data: await createEarningType(ctx.tenant.id, data) }, { status: 201 });
        break;
      case 'deduction_types':
        if (action === 'create') return NextResponse.json({ data: await createDeductionType(ctx.tenant.id, data) }, { status: 201 });
        break;
      default:
        return NextResponse.json({ error: 'Unknown entity' }, { status: 400 });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('unique constraint') || message.includes('duplicate key')) {
      return NextResponse.json({ error: 'Code already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}
