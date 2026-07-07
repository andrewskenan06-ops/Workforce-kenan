// /api/agent/autopilot — Autonomous overnight processor
// Runs via cron: scans processed emails, creates customer cases, tracks bills due
// No human interaction needed — works while you sleep

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';
import { callAnthropic } from '@/lib/anthropic/client';
import { getTenantContext } from '@/lib/tenant';

const sql = neon(process.env.DATABASE_URL!);

// ============================================================
// DB SETUP — customer_cases + bills_due tables
// ============================================================
async function ensureTables() {
  await sql`
    CREATE TABLE IF NOT EXISTS customer_cases (
      id SERIAL PRIMARY KEY,
      case_number TEXT NOT NULL UNIQUE,
      email_agent_log_id INTEGER REFERENCES email_agent_log(id),
      mailbox TEXT NOT NULL,
      message_id TEXT,
      customer_name TEXT,
      customer_email TEXT,
      subject TEXT NOT NULL,
      issue_type TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      summary TEXT NOT NULL,
      key_details TEXT,
      suggested_resolution TEXT,
      assigned_to TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      resolved_at TIMESTAMPTZ,
      resolution_note TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS bills_due (
      id SERIAL PRIMARY KEY,
      email_agent_log_id INTEGER REFERENCES email_agent_log(id),
      mailbox TEXT NOT NULL,
      message_id TEXT,
      vendor_name TEXT NOT NULL,
      vendor_email TEXT,
      invoice_number TEXT,
      po_reference TEXT,
      amount DECIMAL(12,2),
      due_date DATE,
      description TEXT,
      has_attachment BOOLEAN DEFAULT false,
      status TEXT NOT NULL DEFAULT 'pending',
      paid_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(vendor_name, invoice_number)
    )
  `;

  // Add indexes for fast lookups
  await sql`CREATE INDEX IF NOT EXISTS idx_cases_status ON customer_cases(status)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_cases_priority ON customer_cases(priority)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bills_status ON bills_due(status)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_bills_due_date ON bills_due(due_date)`;
}

// ============================================================
// CASE NUMBER GENERATOR
// ============================================================
async function nextCaseNumber(): Promise<string> {
  const now = new Date();
  const prefix = `CS-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const existing = await sql`
    SELECT COUNT(*) as cnt FROM customer_cases
    WHERE case_number LIKE ${prefix + '%'}
  `;
  const seq = (parseInt(existing[0]?.cnt || '0') + 1).toString().padStart(4, '0');
  return `${prefix}-${seq}`;
}

// ============================================================
// CLAUDE — Extract bill details from email
// ============================================================
async function extractBillDetails(subject: string, summary: string, keyDetails: string, senderName: string, tenantId?: string | null, userId?: number | null): Promise<{
  vendor_name: string;
  invoice_number: string | null;
  po_reference: string | null;
  amount: number | null;
  due_date: string | null;
  description: string;
}> {
  const result = await callAnthropic({
    feature: 'agent.autopilot.extract_bill',
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    system: `Extract bill/invoice details from this email summary. Return ONLY valid JSON with these fields:
- vendor_name: string (company name, not person)
- invoice_number: string or null
- po_reference: string or null (our PO number if mentioned)
- amount: number or null (dollar amount)
- due_date: string or null (YYYY-MM-DD format)
- description: string (brief description of what the bill is for)

This is a landscape supply company — vendors sell mulch, stone, soil, aggregates, pavers, fuel, trucking services, etc.`,
    messages: [{ role: 'user', content: `Subject: ${subject}\nFrom: ${senderName}\nSummary: ${summary}\nDetails: ${keyDetails}` }],
    tenantId,
    userId,
  });
  const text = result.text || '{}';
  try {
    return JSON.parse(text.replace(/```json\s*\n?/g, '').replace(/```\s*$/g, '').trim());
  } catch {
    return { vendor_name: senderName || 'Unknown', invoice_number: null, po_reference: null, amount: null, due_date: null, description: summary || subject };
  }
}

// ============================================================
// CLAUDE — Extract customer case details
// ============================================================
async function extractCaseDetails(subject: string, summary: string, keyDetails: string, senderName: string, senderEmail: string, tenantId?: string | null, userId?: number | null): Promise<{
  customer_name: string;
  issue_type: string;
  suggested_resolution: string;
}> {
  const result = await callAnthropic({
    feature: 'agent.autopilot.extract_case',
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    system: `Extract customer case details from this email about a customer issue at a landscape supply company. Return ONLY valid JSON:
- customer_name: string (person or company name)
- issue_type: one of "complaint", "delivery_issue", "product_quality", "pricing_dispute", "order_problem", "return_request", "damage_claim", "billing_question", "general_inquiry"
- suggested_resolution: string (1-2 sentence suggested next step)`,
    messages: [{ role: 'user', content: `Subject: ${subject}\nFrom: ${senderName} <${senderEmail}>\nSummary: ${summary}\nDetails: ${keyDetails}` }],
    tenantId,
    userId,
  });
  const text = result.text || '{}';
  try {
    return JSON.parse(text.replace(/```json\s*\n?/g, '').replace(/```\s*$/g, '').trim());
  } catch {
    return { customer_name: senderName || senderEmail, issue_type: 'general_inquiry', suggested_resolution: 'Review email and respond to customer.' };
  }
}

// ============================================================
// CORE: Process emails into cases and bills
// ============================================================
async function runAutopilot() {
  const results = { cases_created: 0, bills_tracked: 0, errors: [] as string[] };
  const ctx = await getTenantContext();
  const tenantId = ctx?.tenant.id ?? null;
  const userId = ctx?.userId ?? null;

  // --- 1. Create cases from customer-related emails ---
  const customerEmails = await sql`
    SELECT e.id, e.mailbox, e.message_id, e.subject, e.sender_email, e.sender_name,
           e.received_at, e.category, e.priority, e.summary, e.key_details,
           e.action_taken, e.dispatched_to, e.has_attachments
    FROM email_agent_log e
    LEFT JOIN customer_cases c ON c.email_agent_log_id = e.id
    WHERE e.category IN ('customer_inquiry', 'operations', 'sales')
      AND e.priority IN ('critical', 'high', 'normal')
      AND c.id IS NULL
      AND e.processed_at > NOW() - INTERVAL '7 days'
    ORDER BY
      CASE e.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
      e.processed_at DESC
    LIMIT 50
  `;

  for (const email of customerEmails) {
    try {
      const caseDetails = await extractCaseDetails(
        email.subject, email.summary, email.key_details || '',
        email.sender_name || '', email.sender_email || '',
        tenantId, userId
      );

      const caseNumber = await nextCaseNumber();

      await sql`
        INSERT INTO customer_cases (
          case_number, email_agent_log_id, mailbox, message_id,
          customer_name, customer_email, subject, issue_type,
          priority, summary, key_details, suggested_resolution,
          assigned_to, status
        ) VALUES (
          ${caseNumber}, ${email.id}, ${email.mailbox}, ${email.message_id},
          ${caseDetails.customer_name}, ${email.sender_email}, ${email.subject},
          ${caseDetails.issue_type}, ${email.priority}, ${email.summary},
          ${email.key_details || ''}, ${caseDetails.suggested_resolution},
          ${email.dispatched_to || null}, 'open'
        )
      `;
      results.cases_created++;
    } catch (err: any) {
      results.errors.push(`Case error (${email.subject}): ${err.message}`);
    }
  }

  // --- 2. Track bills from invoice/bill emails ---
  const billEmails = await sql`
    SELECT e.id, e.mailbox, e.message_id, e.subject, e.sender_email, e.sender_name,
           e.received_at, e.category, e.priority, e.summary, e.key_details,
           e.has_attachments
    FROM email_agent_log e
    LEFT JOIN bills_due b ON b.email_agent_log_id = e.id
    WHERE e.category IN ('bill', 'invoice')
      AND b.id IS NULL
      AND e.processed_at > NOW() - INTERVAL '7 days'
    ORDER BY e.processed_at DESC
    LIMIT 50
  `;

  for (const email of billEmails) {
    try {
      const billDetails = await extractBillDetails(
        email.subject, email.summary, email.key_details || '',
        email.sender_name || '',
        tenantId, userId
      );

      await sql`
        INSERT INTO bills_due (
          email_agent_log_id, mailbox, message_id,
          vendor_name, vendor_email, invoice_number, po_reference,
          amount, due_date, description, has_attachment, status
        ) VALUES (
          ${email.id}, ${email.mailbox}, ${email.message_id},
          ${billDetails.vendor_name}, ${email.sender_email},
          ${billDetails.invoice_number}, ${billDetails.po_reference},
          ${billDetails.amount}, ${billDetails.due_date},
          ${billDetails.description}, ${email.has_attachments || false},
          'pending'
        )
        ON CONFLICT (vendor_name, invoice_number) DO NOTHING
      `;
      results.bills_tracked++;
    } catch (err: any) {
      results.errors.push(`Bill error (${email.subject}): ${err.message}`);
    }
  }

  return results;
}

// ============================================================
// GET — Run autopilot or query cases/bills
// ============================================================
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'run';

  try {
    await ensureTables();

    switch (action) {
      // ---- RUN: Execute the full autopilot cycle ----
      case 'run': {
        const results = await runAutopilot();
        return NextResponse.json({
          success: true,
          action: 'run',
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - startTime}ms`,
          ...results,
        });
      }

      // ---- CASES: List open customer cases ----
      case 'cases': {
        const status = searchParams.get('status') || 'open';
        const limit = parseInt(searchParams.get('limit') || '50');

        const cases = status === 'all'
          ? await sql`SELECT * FROM customer_cases ORDER BY created_at DESC LIMIT ${limit}`
          : await sql`SELECT * FROM customer_cases WHERE status = ${status} ORDER BY
              CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
              created_at DESC LIMIT ${limit}`;

        const summary = await sql`
          SELECT status, priority, COUNT(*) as cnt
          FROM customer_cases GROUP BY status, priority
        `;

        return NextResponse.json({
          success: true,
          action: 'cases',
          total: cases.length,
          summary: summary.reduce((acc: any, r: any) => {
            if (!acc[r.status]) acc[r.status] = {};
            acc[r.status][r.priority] = parseInt(r.cnt);
            return acc;
          }, {}),
          cases,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- BILLS: List bills due ----
      case 'bills': {
        const status = searchParams.get('status') || 'pending';
        const limit = parseInt(searchParams.get('limit') || '50');

        const bills = status === 'all'
          ? await sql`SELECT * FROM bills_due ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT ${limit}`
          : await sql`SELECT * FROM bills_due WHERE status = ${status} ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT ${limit}`;

        // Overdue bills
        const overdue = await sql`
          SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as total
          FROM bills_due WHERE status = 'pending' AND due_date < CURRENT_DATE
        `;

        // Due this week
        const dueThisWeek = await sql`
          SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as total
          FROM bills_due WHERE status = 'pending'
          AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days'
        `;

        // Total pending
        const totalPending = await sql`
          SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as total
          FROM bills_due WHERE status = 'pending'
        `;

        return NextResponse.json({
          success: true,
          action: 'bills',
          overview: {
            overdue: { count: parseInt(overdue[0]?.cnt || '0'), total: parseFloat(overdue[0]?.total || '0') },
            dueThisWeek: { count: parseInt(dueThisWeek[0]?.cnt || '0'), total: parseFloat(dueThisWeek[0]?.total || '0') },
            totalPending: { count: parseInt(totalPending[0]?.cnt || '0'), total: parseFloat(totalPending[0]?.total || '0') },
          },
          bills,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- DASHBOARD: Combined overview ----
      case 'dashboard': {
        const openCases = await sql`
          SELECT priority, COUNT(*) as cnt FROM customer_cases
          WHERE status = 'open' GROUP BY priority
        `;
        const recentCases = await sql`
          SELECT case_number, subject, customer_name, issue_type, priority, status, created_at
          FROM customer_cases WHERE status = 'open'
          ORDER BY CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          created_at DESC LIMIT 10
        `;

        const overdueBills = await sql`
          SELECT * FROM bills_due
          WHERE status = 'pending' AND due_date < CURRENT_DATE
          ORDER BY due_date ASC
        `;
        const upcomingBills = await sql`
          SELECT * FROM bills_due
          WHERE status = 'pending' AND (due_date >= CURRENT_DATE OR due_date IS NULL)
          ORDER BY due_date ASC NULLS LAST LIMIT 10
        `;

        const totalBillsPending = await sql`
          SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as total
          FROM bills_due WHERE status = 'pending'
        `;

        return NextResponse.json({
          success: true,
          action: 'dashboard',
          cases: {
            open: openCases.reduce((acc: any, r: any) => { acc[r.priority] = parseInt(r.cnt); return acc; }, {}),
            recent: recentCases,
          },
          bills: {
            pending: { count: parseInt(totalBillsPending[0]?.cnt || '0'), total: parseFloat(totalBillsPending[0]?.total || '0') },
            overdue: overdueBills,
            upcoming: upcomingBills,
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({
          error: `Unknown action: ${action}. Valid: run, cases, bills, dashboard`,
        }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Autopilot error:', error);
    return NextResponse.json({
      error: 'Autopilot failed',
      message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}

// ============================================================
// POST — Update cases and bills
// ============================================================
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    await ensureTables();
    const body = await request.json();
    const { action } = body;

    switch (action) {
      // ---- Update case status ----
      case 'update-case': {
        const { id, status, resolution_note, assigned_to } = body;
        if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

        const updates: any = { updated_at: new Date().toISOString() };
        if (status) updates.status = status;
        if (resolution_note) updates.resolution_note = resolution_note;
        if (assigned_to) updates.assigned_to = assigned_to;
        if (status === 'resolved') updates.resolved_at = new Date().toISOString();

        await sql`
          UPDATE customer_cases SET
            status = COALESCE(${status || null}, status),
            assigned_to = COALESCE(${assigned_to || null}, assigned_to),
            resolution_note = COALESCE(${resolution_note || null}, resolution_note),
            resolved_at = ${status === 'resolved' ? new Date().toISOString() : null},
            updated_at = NOW()
          WHERE id = ${id}
        `;

        return NextResponse.json({ success: true, action: 'update-case', id, duration: `${Date.now() - startTime}ms` });
      }

      // ---- Update bill status ----
      case 'update-bill': {
        const { id, status: billStatus } = body;
        if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

        await sql`
          UPDATE bills_due SET
            status = ${billStatus || 'pending'},
            paid_at = ${billStatus === 'paid' ? new Date().toISOString() : null}
          WHERE id = ${id}
        `;

        return NextResponse.json({ success: true, action: 'update-bill', id, duration: `${Date.now() - startTime}ms` });
      }

      // ---- Bulk update bills ----
      case 'bulk-update-bills': {
        const { ids, status: bulkStatus } = body;
        if (!ids?.length) return NextResponse.json({ error: 'ids array required' }, { status: 400 });

        await sql`
          UPDATE bills_due SET
            status = ${bulkStatus || 'paid'},
            paid_at = ${bulkStatus === 'paid' ? new Date().toISOString() : null}
          WHERE id = ANY(${ids})
        `;

        return NextResponse.json({ success: true, action: 'bulk-update-bills', count: ids.length, duration: `${Date.now() - startTime}ms` });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}. Valid: update-case, update-bill, bulk-update-bills` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Autopilot POST error:', error);
    return NextResponse.json({ error: error.message, duration: `${Date.now() - startTime}ms` }, { status: 500 });
  }
}
