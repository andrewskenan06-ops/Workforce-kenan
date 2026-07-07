// Per-tenant filter for schedule SMS notifications. Admin-only.

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { requireTenantContext } from '@/lib/tenant';
import {
  getScheduleSmsSettings,
  upsertScheduleSmsSettings,
  type ScheduleSmsSettings,
} from '@/lib/workforce/schedule-sms-settings';

async function guard() {
  const session = await getSession();
  if (!session || (session.role !== 'owner' && session.role !== 'admin')) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  const ctx = await requireTenantContext();
  if (!ctx.modules.has('workforce')) {
    return {
      error: NextResponse.json(
        { error: `Workforce module is not enabled for "${ctx.tenant.name}".` },
        { status: 403 },
      ),
    };
  }
  return { session, ctx };
}

export async function GET() {
  const g = await guard();
  if ('error' in g) return g.error;
  const settings = await getScheduleSmsSettings(g.ctx.tenant.id);
  return NextResponse.json({ settings });
}

function parseDays(v: unknown): number[] | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return null;
  const out = v
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return out.length === 0 ? null : Array.from(new Set(out)).sort();
}

function parseDepts(v: unknown): number[] | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return null;
  const out = v.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
  return out.length === 0 ? null : Array.from(new Set(out));
}

function parseEmployees(v: unknown): number[] | null {
  if (v == null) return null;
  if (!Array.isArray(v)) return null;
  const out = v.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
  return out.length === 0 ? null : Array.from(new Set(out));
}

export async function PUT(req: NextRequest) {
  const g = await guard();
  if ('error' in g) return g.error;
  const body = await req.json();

  const settings: ScheduleSmsSettings = {
    daysOfWeek: parseDays(body.daysOfWeek),
    departmentIds: parseDepts(body.departmentIds),
    employeeIds: parseEmployees(body.employeeIds),
    onPublish: body.onPublish !== false,
    onUpdate:  body.onUpdate  !== false,
    onCancel:  body.onCancel  !== false,
  };

  await upsertScheduleSmsSettings(g.ctx.tenant.id, settings, null);
  return NextResponse.json({ settings });
}
