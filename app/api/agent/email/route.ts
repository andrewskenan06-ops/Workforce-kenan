// /api/agent/email — AI Email Agent
// Reads unread emails, categorizes with Claude, summarizes, and dispatches to team
import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

// ─── Config ──────────────────────────────────────────────────────
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY!;
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Internal API base (same deployment)
const BASE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : 'http://localhost:3000';

const EMAIL_API = `${BASE_URL}/api/sync/email`;

// Dispatch routing
// Note: Treasury Navigator and emails from donyal should NOT be dispatched to Matthew
const DISPATCH_RULES: Record<string, { to: string; name: string }> = {
  operations:           { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  sales:                { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  customer_inquiry:     { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  weight_ticket:        { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  invoice:              { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  bill:                 { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  inventory:            { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  purchase_order:       { to: 'agibbs@cumminls.com',   name: 'Ariel' },
  po_confirmation:      { to: 'donyal@cumminls.com',   name: 'Donyal' },
  order_confirmation:   { to: 'donyal@cumminls.com',   name: 'Donyal' },
  pickup_confirmation:  { to: 'donyal@cumminls.com',   name: 'Donyal' },
};

// Senders that should never be dispatched (automated notifications)
const NO_DISPATCH_SENDERS = ['treasurynavigator'];

const MONITORED_MAILBOXES = ['info@cumminls.com', 'agibbs@cumminls.com', 'donyal@cumminls.com', 'matthew@cumminls.com'];

// ─── DB table for agent results ──────────────────────────────────
async function ensureAgentTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS email_agent_log (
      id SERIAL PRIMARY KEY,
      mailbox TEXT NOT NULL,
      message_id TEXT NOT NULL,
      subject TEXT,
      sender_email TEXT,
      sender_name TEXT,
      received_at TIMESTAMPTZ,
      category TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      summary TEXT NOT NULL,
      key_details TEXT,
      action_taken TEXT,
      dispatched_to TEXT,
      draft_response TEXT,
      has_attachments BOOLEAN DEFAULT false,
      processed_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(mailbox, message_id)
    )
  `;
  // Add resolved tracking columns (idempotent)
  await sql`ALTER TABLE email_agent_log ADD COLUMN IF NOT EXISTS resolved BOOLEAN DEFAULT false`;
  await sql`ALTER TABLE email_agent_log ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ`;
  await sql`ALTER TABLE email_agent_log ADD COLUMN IF NOT EXISTS resolved_note TEXT`;
}

// ─── DB table for email action items ─────────────────────────────
async function ensureActionTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS email_actions (
      id SERIAL PRIMARY KEY,
      mailbox TEXT NOT NULL,
      message_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      subject TEXT,
      sender_name TEXT,
      sender_email TEXT,
      note TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      completed BOOLEAN DEFAULT false,
      completed_at TIMESTAMPTZ,
      UNIQUE(mailbox, message_id, action_type)
    )
  `;
}

// ─── DB table for email flags ────────────────────────────────────
async function ensureFlagTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS email_flags (
      id SERIAL PRIMARY KEY,
      mailbox TEXT NOT NULL,
      message_id TEXT NOT NULL,
      flag TEXT NOT NULL DEFAULT 'flagged',
      flagged_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(mailbox, message_id)
    )
  `;
}

// ─── Claude API call ─────────────────────────────────────────────
async function askClaude(systemPrompt: string, userMessage: string): Promise<string> {
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 1500,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Claude API error (${res.status}): ${err}`);
  }

  const data = await res.json();
  return data.content?.[0]?.text || '';
}

// ─── Strip HTML for Claude ───────────────────────────────────────
function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .substring(0, 3000); // limit to 3000 chars for Claude
}

// ─── Categorize & Summarize an email ─────────────────────────────
interface EmailAnalysis {
  category: string;
  priority: 'critical' | 'high' | 'normal' | 'low';
  summary: string;
  keyDetails: string;
  suggestedAction: string;
  draftResponse: string | null;
  dispatchTo: string | null;
}

async function analyzeEmail(email: {
  subject: string;
  from: { name?: string; address?: string };
  to: { address: string }[];
  body: string;
  hasAttachments: boolean;
  attachments?: { name: string; contentType: string; size: number }[];
}): Promise<EmailAnalysis> {
  const systemPrompt = `You are an AI email assistant for Cummin Landscape Supply, a landscape materials company.
Analyze the email and return a JSON object with these fields:

- category: one of "weight_ticket", "invoice", "bill", "po_confirmation", "order_confirmation", "pickup_confirmation", "purchase_order", "inventory", "operations", "sales", "customer_inquiry", "voicemail", "bounce", "marketing", "spam", "internal", "vendor", "other"
- priority: "critical" (needs immediate action, money/customer at risk), "high" (needs action today), "normal" (routine), "low" (informational/can wait)
- summary: 1-2 sentence summary of what the email is about
- keyDetails: bullet points of important details (amounts, dates, names, order numbers)
- suggestedAction: what should be done with this email
- draftResponse: if a response is appropriate, write a professional draft reply. null if no response needed (bounces, spam, marketing, voicemails)
- dispatchTo: which team should handle this — "operations", "sales", "customer_inquiry", "invoice", "bill", "inventory", "purchase_order", or null if no dispatch needed

IMPORTANT classification rules for vendor documents:
- "weight_ticket": weight tickets, scale tickets, delivery tickets showing gross/tare/net weights — these are RECEIVING documents
- "invoice" or "bill": vendor invoices requesting payment for materials delivered — these are BILLING documents
- "po_confirmation": vendor confirming they received our PO, confirming pricing/quantities
- "order_confirmation": vendor confirming an order has been placed or scheduled
- "pickup_confirmation": vendor confirming material is ready for pickup

Our process: We create POs → receive with item receipts (from tickets) → bill from PO (from invoices). Tickets come first, invoices come later.

This is a landscape supply company — they buy/sell mulch, stone, soil, aggregates, pavers, etc.
Return ONLY valid JSON, no markdown fences.`;

  const attachmentInfo = email.attachments?.length
    ? `\nAttachments: ${email.attachments.map(a => `${a.name} (${a.contentType})`).join(', ')}`
    : '';

  const userMessage = `From: ${email.from?.name || ''} <${email.from?.address || 'unknown'}>
To: ${email.to?.map(t => t.address).join(', ') || 'unknown'}
Subject: ${email.subject || '(no subject)'}
Has Attachments: ${email.hasAttachments}${attachmentInfo}

Body:
${stripHtml(email.body || '')}`;

  const response = await askClaude(systemPrompt, userMessage);

  try {
    // Try to parse JSON, handling possible markdown code fences
    const cleaned = response.replace(/```json\s*\n?/g, '').replace(/```\s*$/g, '').trim();
    return JSON.parse(cleaned);
  } catch {
    // Fallback if Claude doesn't return valid JSON
    return {
      category: 'other',
      priority: 'normal',
      summary: response.substring(0, 200),
      keyDetails: '',
      suggestedAction: 'Review manually',
      draftResponse: null,
      dispatchTo: null,
    };
  }
}

// ─── Dispatch email to team member ───────────────────────────────
async function dispatchEmail(
  mailbox: string,
  messageId: string,
  dispatchTo: string,
  summary: string,
  priority: string,
) {
  const rule = DISPATCH_RULES[dispatchTo];
  if (!rule) return null;

  const comment = `[AI Agent] Priority: ${priority.toUpperCase()}\n\n${summary}\n\n— Forwarded by CAO AI Agent`;

  try {
    const res = await fetch(EMAIL_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'forward',
        mailbox,
        messageId,
        to: rule.to,
        comment,
      }),
    });
    const data = await res.json();
    return { success: data.success, to: rule.to, name: rule.name };
  } catch (err: any) {
    return { success: false, error: err.message, to: rule.to };
  }
}

// ─── Save analysis to DB ─────────────────────────────────────────
async function saveAnalysis(
  mailbox: string,
  messageId: string,
  email: any,
  analysis: EmailAnalysis,
  dispatchedTo: string | null,
) {
  await sql`
    INSERT INTO email_agent_log (
      mailbox, message_id, subject, sender_email, sender_name,
      received_at, category, priority, summary, key_details,
      action_taken, dispatched_to, draft_response, has_attachments
    ) VALUES (
      ${mailbox},
      ${messageId},
      ${email.subject || '(no subject)'},
      ${email.from?.address || ''},
      ${email.from?.name || ''},
      ${email.received || new Date().toISOString()},
      ${analysis.category},
      ${analysis.priority},
      ${analysis.summary},
      ${analysis.keyDetails || ''},
      ${analysis.suggestedAction || ''},
      ${dispatchedTo},
      ${analysis.draftResponse},
      ${email.hasAttachments || false}
    )
    ON CONFLICT (mailbox, message_id) DO UPDATE SET
      category = EXCLUDED.category,
      priority = EXCLUDED.priority,
      summary = EXCLUDED.summary,
      key_details = EXCLUDED.key_details,
      action_taken = EXCLUDED.action_taken,
      dispatched_to = EXCLUDED.dispatched_to,
      draft_response = EXCLUDED.draft_response,
      processed_at = NOW()
  `;
}

// ═══════════════════════════════════════════════════════════════════
// GET — Process unread emails or get recent summaries
// ═══════════════════════════════════════════════════════════════════
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'process';

  if (!ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
  }

  try {
    await ensureAgentTable();

    switch (action) {
      // ── PROCESS: Analyze recent emails with AI ──
      case 'process': {
        const maxEmails = parseInt(searchParams.get('max') || '10');
        const results: any[] = [];

        for (const mailbox of MONITORED_MAILBOXES) {
          // Get all recent inbox emails (not just unread — catches emails read before agent ran)
          const checkRes = await fetch(`${EMAIL_API}?action=inbox&mailbox=${encodeURIComponent(mailbox)}&top=${maxEmails}`);
          const checkData = await checkRes.json();

          if (!checkData.success || !checkData.emails?.length) {
            results.push({ mailbox, processed: 0, message: 'No emails to process' });
            continue;
          }

          const mailboxResults: any[] = [];

          for (const email of checkData.emails) {
            // Check if already processed
            const existing = await sql`
              SELECT id FROM email_agent_log
              WHERE mailbox = ${mailbox} AND message_id = ${email.id}
            `;
            if (existing.length > 0) continue;

            // Get full email detail
            const detailRes = await fetch(
              `${EMAIL_API}?action=read&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(email.id)}`
            );
            const detailData = await detailRes.json();

            if (!detailData.success) continue;

            const fullEmail = detailData.email;

            // Analyze with Claude
            const analysis = await analyzeEmail({
              subject: fullEmail.subject,
              from: fullEmail.from || {},
              to: fullEmail.to || [],
              body: fullEmail.body || '',
              hasAttachments: fullEmail.hasAttachments,
              attachments: fullEmail.attachments,
            });

            // Dispatch if needed (skip spam, bounce, marketing, and blocked senders)
            const senderEmail = (email.from || '').toLowerCase();
            const isBlockedSender = NO_DISPATCH_SENDERS.some(s => senderEmail.includes(s.toLowerCase()));
            let dispatchResult = null;
            if (analysis.dispatchTo && !['spam', 'bounce', 'marketing'].includes(analysis.category) && !isBlockedSender) {
              dispatchResult = await dispatchEmail(
                mailbox,
                email.id,
                analysis.dispatchTo,
                analysis.summary,
                analysis.priority,
              );
            }

            // Save to DB
            await saveAnalysis(
              mailbox,
              email.id,
              fullEmail,
              analysis,
              dispatchResult?.to || null,
            );

            // Mark as read
            await fetch(`${EMAIL_API}?action=markRead&mailbox=${encodeURIComponent(mailbox)}&messageId=${encodeURIComponent(email.id)}`);

            mailboxResults.push({
              subject: fullEmail.subject,
              from: fullEmail.from?.address,
              category: analysis.category,
              priority: analysis.priority,
              summary: analysis.summary,
              dispatched: dispatchResult?.to || null,
              draftResponse: analysis.draftResponse ? true : false,
            });
          }

          results.push({
            mailbox,
            processed: mailboxResults.length,
            emails: mailboxResults,
          });
        }

        return NextResponse.json({
          success: true,
          action: 'process',
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - startTime}ms`,
          results,
        });
      }

      // ── SUMMARIES: Get recent AI-processed email summaries ──
      case 'summaries': {
        const limit = parseInt(searchParams.get('limit') || '50');
        const priorityFilter = searchParams.get('priority'); // critical, high, normal, low

        let rows;
        if (priorityFilter) {
          rows = await sql`
            SELECT * FROM email_agent_log
            WHERE priority = ${priorityFilter}
            ORDER BY processed_at DESC
            LIMIT ${limit}
          `;
        } else {
          rows = await sql`
            SELECT * FROM email_agent_log
            ORDER BY processed_at DESC
            LIMIT ${limit}
          `;
        }

        // Group by priority for quick overview
        const critical = rows.filter(r => r.priority === 'critical');
        const high = rows.filter(r => r.priority === 'high');

        return NextResponse.json({
          success: true,
          action: 'summaries',
          timestamp: new Date().toISOString(),
          overview: {
            total: rows.length,
            critical: critical.length,
            high: high.length,
            categories: rows.reduce((acc: Record<string, number>, r) => {
              acc[r.category] = (acc[r.category] || 0) + 1;
              return acc;
            }, {}),
          },
          alerts: [...critical, ...high].map(r => ({
            id: r.id,
            mailbox: r.mailbox,
            subject: r.subject,
            from: r.sender_email,
            fromName: r.sender_name,
            category: r.category,
            priority: r.priority,
            summary: r.summary,
            keyDetails: r.key_details,
            actionTaken: r.action_taken,
            dispatchedTo: r.dispatched_to,
            draftResponse: r.draft_response,
            processedAt: r.processed_at,
          })),
          emails: rows.map(r => ({
            id: r.id,
            mailbox: r.mailbox,
            messageId: r.message_id,
            subject: r.subject,
            from: r.sender_email,
            fromName: r.sender_name,
            receivedAt: r.received_at,
            category: r.category,
            priority: r.priority,
            summary: r.summary,
            keyDetails: r.key_details,
            actionTaken: r.action_taken,
            dispatchedTo: r.dispatched_to,
            draftResponse: r.draft_response,
            hasAttachments: r.has_attachments,
            processedAt: r.processed_at,
          })),
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── CHECKLIST: All emails as to-do items with resolved status ──
      case 'checklist': {
        const limit = parseInt(searchParams.get('limit') || '200');
        const filter = searchParams.get('filter') || 'all'; // all, pending, resolved
        const categoryFilter = searchParams.get('category'); // single category
        const groupFilter = searchParams.get('group'); // bills, logistics, cases, other

        // Category groups
        const GROUPS: Record<string, string[]> = {
          bills:     ['invoice', 'bill', 'weight_ticket'],
          logistics: ['pickup_confirmation', 'order_confirmation', 'po_confirmation', 'purchase_order', 'inventory', 'operations'],
          cases:     ['customer_inquiry', 'sales', 'vendor'],
        };

        // Build category list
        let categories: string[] | null = null;
        if (categoryFilter) {
          categories = [categoryFilter];
        } else if (groupFilter && GROUPS[groupFilter]) {
          categories = GROUPS[groupFilter];
        }

        const excludeCategories = ['spam', 'marketing', 'bounce'];

        let rows;

        if (filter === 'pending') {
          rows = categories
            ? await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE (resolved = false OR resolved IS NULL)
                  AND category = ANY(${categories})
                ORDER BY
                  CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  processed_at DESC
                LIMIT ${limit}
              `
            : await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE (resolved = false OR resolved IS NULL)
                  AND category NOT IN ('spam', 'marketing', 'bounce')
                ORDER BY
                  CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  processed_at DESC
                LIMIT ${limit}
              `;
        } else if (filter === 'resolved') {
          rows = categories
            ? await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE resolved = true
                  AND category = ANY(${categories})
                ORDER BY resolved_at DESC
                LIMIT ${limit}
              `
            : await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE resolved = true
                  AND category NOT IN ('spam', 'marketing', 'bounce')
                ORDER BY resolved_at DESC
                LIMIT ${limit}
              `;
        } else {
          rows = categories
            ? await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE category = ANY(${categories})
                ORDER BY
                  CASE WHEN resolved = true THEN 1 ELSE 0 END,
                  CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  processed_at DESC
                LIMIT ${limit}
              `
            : await sql`
                SELECT id, mailbox, message_id, subject, sender_email, sender_name,
                       received_at, category, priority, summary, key_details,
                       action_taken, dispatched_to, draft_response, has_attachments, processed_at,
                       resolved, resolved_at, resolved_note
                FROM email_agent_log
                WHERE category NOT IN ('spam', 'marketing', 'bounce')
                ORDER BY
                  CASE WHEN resolved = true THEN 1 ELSE 0 END,
                  CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                  processed_at DESC
                LIMIT ${limit}
              `;
        }

        // For bill-group items, cross-reference with vendor_bills in NetSuite
        let netsuiteMatches: Record<number, { bill_number: string; status: string; amount: string }> = {};
        const billItems = rows.filter((r: any) => ['invoice', 'bill', 'weight_ticket'].includes(r.category));
        if (billItems.length > 0) {
          try {
            // Extract vendor names from bill items for cross-reference
            const vendorNames = [...new Set(billItems.map((r: any) => {
              // Try to extract vendor from sender or key_details
              return r.sender_name || r.sender_email?.split('@')[0] || '';
            }).filter(Boolean))];

            if (vendorNames.length > 0) {
              const matchRows = await sql`
                SELECT DISTINCT ON (vendor_name)
                  vendor_name, document_number, status, amount
                FROM netsuite_vendor_bills
                WHERE LOWER(vendor_name) = ANY(${vendorNames.map((n: string) => n.toLowerCase())})
                ORDER BY vendor_name, trandate DESC
              `;
              // Build a lookup by lowercase vendor name
              const vendorLookup: Record<string, any> = {};
              for (const m of matchRows) {
                vendorLookup[(m.vendor_name || '').toLowerCase()] = m;
              }
              // Match bill items to vendor_bills
              for (const item of billItems) {
                const name = (item.sender_name || item.sender_email?.split('@')[0] || '').toLowerCase();
                if (vendorLookup[name]) {
                  netsuiteMatches[item.id] = {
                    bill_number: vendorLookup[name].document_number,
                    status: vendorLookup[name].status,
                    amount: vendorLookup[name].amount,
                  };
                }
              }
            }
          } catch (e) {
            // vendor_bills table may not exist — that's OK
          }
        }

        // Count totals per group (for badge counts)
        let groupCounts: Record<string, { total: number; pending: number }> = {};
        try {
          const countRows = await sql`
            SELECT category,
                   COUNT(*) as total,
                   COUNT(*) FILTER (WHERE resolved = false OR resolved IS NULL) as pending
            FROM email_agent_log
            WHERE category NOT IN ('spam', 'marketing', 'bounce')
            GROUP BY category
          `;
          for (const [groupName, cats] of Object.entries(GROUPS)) {
            const matching = countRows.filter((r: any) => cats.includes(r.category));
            groupCounts[groupName] = {
              total: matching.reduce((s: number, r: any) => s + parseInt(r.total), 0),
              pending: matching.reduce((s: number, r: any) => s + parseInt(r.pending), 0),
            };
          }
          // "all" group
          const allTotal = countRows.reduce((s: number, r: any) => s + parseInt(r.total), 0);
          const allPending = countRows.reduce((s: number, r: any) => s + parseInt(r.pending), 0);
          groupCounts['all'] = { total: allTotal, pending: allPending };
        } catch (e) {}

        const resolvedCount = rows.filter((r: any) => r.resolved).length;
        return NextResponse.json({
          success: true,
          action: 'checklist',
          total: rows.length,
          resolved: resolvedCount,
          pending: rows.length - resolvedCount,
          groupCounts,
          netsuiteMatches,
          items: rows,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── INBOX-STATUS: Live inbox with handling status overlay ──
      case 'inbox-status': {
        const mailbox = searchParams.get('mailbox');
        if (!mailbox) {
          return NextResponse.json({ error: 'mailbox param required' }, { status: 400 });
        }
        const top = parseInt(searchParams.get('top') || '30');

        // Fetch live inbox from Graph API
        const inboxRes = await fetch(`${EMAIL_API}?action=inbox&mailbox=${encodeURIComponent(mailbox)}&top=${top}`);
        const inboxData = await inboxRes.json();
        if (!inboxData.success) {
          return NextResponse.json({ error: 'Failed to fetch inbox', detail: inboxData }, { status: 500 });
        }

        const emails = inboxData.emails || [];
        const messageIds = emails.map((e: any) => e.id);

        // Cross-reference with email_agent_log
        let statusMap: Record<string, { id: number; resolved: boolean; category: string; summary: string }> = {};
        if (messageIds.length > 0) {
          const logRows = await sql`
            SELECT id, message_id, resolved, category, summary
            FROM email_agent_log
            WHERE mailbox = ${mailbox}
              AND message_id = ANY(${messageIds})
          `;
          for (const row of logRows) {
            statusMap[row.message_id] = {
              id: row.id,
              resolved: !!row.resolved,
              category: row.category,
              summary: row.summary,
            };
          }
        }

        // Build combined list
        const combined = emails.map((e: any) => {
          const tracked = statusMap[e.id];
          return {
            messageId: e.id,
            subject: e.subject,
            from: e.from,
            fromName: e.fromName,
            received: e.received,
            isRead: e.isRead,
            hasAttachments: e.hasAttachments,
            importance: e.importance,
            preview: e.preview,
            // Tracking status
            tracking: tracked ? {
              todoId: tracked.id,
              resolved: tracked.resolved,
              category: tracked.category,
              summary: tracked.summary,
            } : null,
          };
        });

        const handled = combined.filter((e: any) => e.tracking?.resolved).length;
        const pending = combined.filter((e: any) => e.tracking && !e.tracking.resolved).length;
        const untracked = combined.filter((e: any) => !e.tracking).length;

        return NextResponse.json({
          success: true,
          action: 'inbox-status',
          mailbox,
          total: combined.length,
          handled,
          pending,
          untracked,
          emails: combined,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}. Valid: process, summaries, checklist, inbox-status` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Email agent error:', error);
    return NextResponse.json({
      error: 'Email agent failed',
      message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}

// ═══════════════════════════════════════════════════════════════════
// POST — Send a draft response or re-process an email
// ═══════════════════════════════════════════════════════════════════
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await request.json();
    const { action, mailbox, messageId, content } = body;

    switch (action) {
      // Send the AI-drafted response
      case 'send-draft': {
        if (!mailbox || !messageId || !content) {
          return NextResponse.json({ error: 'mailbox, messageId, content required' }, { status: 400 });
        }

        const res = await fetch(EMAIL_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reply', mailbox, messageId, content }),
        });
        const data = await res.json();

        if (data.success) {
          await sql`
            UPDATE email_agent_log
            SET action_taken = 'Response sent'
            WHERE mailbox = ${mailbox} AND message_id = ${messageId}
          `;
        }

        return NextResponse.json({
          success: data.success,
          action: 'send-draft',
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── RESOLVE: Mark an email checklist item as resolved/unresolved ──
      case 'resolve': {
        const { id: resolveId, resolved, note } = body;
        if (!resolveId) {
          return NextResponse.json({ error: 'id required' }, { status: 400 });
        }
        await sql`
          UPDATE email_agent_log
          SET resolved = ${resolved !== false},
              resolved_at = ${resolved !== false ? new Date().toISOString() : null},
              resolved_note = ${note || null}
          WHERE id = ${resolveId}
        `;
        return NextResponse.json({
          success: true,
          action: 'resolve',
          id: resolveId,
          resolved: resolved !== false,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── RESOLVE-BY-MESSAGE: Resolve by mailbox + messageId (for inbox actions) ──
      case 'resolve-by-message': {
        const { mailbox: rmMailbox, messageId: rmMessageId, resolved: rmResolved } = body;
        if (!rmMailbox || !rmMessageId) {
          return NextResponse.json({ error: 'mailbox and messageId required' }, { status: 400 });
        }
        const result = await sql`
          UPDATE email_agent_log
          SET resolved = ${rmResolved !== false},
              resolved_at = ${rmResolved !== false ? new Date().toISOString() : null}
          WHERE mailbox = ${rmMailbox} AND message_id = ${rmMessageId}
        `;
        return NextResponse.json({
          success: true,
          action: 'resolve-by-message',
          updated: result.length ?? 0,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── BULK-RESOLVE: Mark multiple items at once ──
      case 'bulk-resolve': {
        const { ids, resolved: bulkResolved } = body;
        if (!ids?.length) {
          return NextResponse.json({ error: 'ids array required' }, { status: 400 });
        }
        await sql`
          UPDATE email_agent_log
          SET resolved = ${bulkResolved !== false},
              resolved_at = ${bulkResolved !== false ? new Date().toISOString() : null}
          WHERE id = ANY(${ids})
        `;
        return NextResponse.json({
          success: true,
          action: 'bulk-resolve',
          count: ids.length,
          resolved: bulkResolved !== false,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── FLAG: Toggle flag on an email ──
      case 'flag': {
        const { mailbox: fMailbox, messageId: fMessageId, flagged } = body;
        if (!fMailbox || !fMessageId) {
          return NextResponse.json({ error: 'mailbox and messageId required' }, { status: 400 });
        }
        await ensureFlagTable();
        if (flagged === false) {
          await sql`DELETE FROM email_flags WHERE mailbox = ${fMailbox} AND message_id = ${fMessageId}`;
        } else {
          await sql`
            INSERT INTO email_flags (mailbox, message_id)
            VALUES (${fMailbox}, ${fMessageId})
            ON CONFLICT (mailbox, message_id) DO NOTHING
          `;
        }
        return NextResponse.json({
          success: true,
          action: 'flag',
          flagged: flagged !== false,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── LIST-FLAGS: Get all flagged email IDs ──
      case 'list-flags': {
        await ensureFlagTable();
        const flags = await sql`SELECT mailbox, message_id FROM email_flags ORDER BY flagged_at DESC`;
        return NextResponse.json({
          success: true,
          action: 'list-flags',
          flags: flags.map((f: any) => ({ mailbox: f.mailbox, messageId: f.message_id })),
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── ASSIGN-ACTION: Create an action item from an email ──
      case 'assign-action': {
        const { mailbox: aMailbox, messageId: aMessageId, actionType, subject: aSubject, senderName, senderEmail, note: aNote } = body;
        if (!aMailbox || !aMessageId || !actionType) {
          return NextResponse.json({ error: 'mailbox, messageId, and actionType required' }, { status: 400 });
        }
        await ensureActionTable();
        await sql`
          INSERT INTO email_actions (mailbox, message_id, action_type, subject, sender_name, sender_email, note)
          VALUES (${aMailbox}, ${aMessageId}, ${actionType}, ${aSubject || ''}, ${senderName || ''}, ${senderEmail || ''}, ${aNote || null})
          ON CONFLICT (mailbox, message_id, action_type) DO UPDATE SET
            note = COALESCE(${aNote || null}, email_actions.note),
            completed = false,
            completed_at = null
        `;
        return NextResponse.json({
          success: true,
          action: 'assign-action',
          actionType,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── COMPLETE-ACTION: Mark an action item as done ──
      case 'complete-action': {
        const { id: actionId, completed: actionCompleted } = body;
        if (!actionId) {
          return NextResponse.json({ error: 'id required' }, { status: 400 });
        }
        await sql`
          UPDATE email_actions
          SET completed = ${actionCompleted !== false},
              completed_at = ${actionCompleted !== false ? new Date().toISOString() : null}
          WHERE id = ${actionId}
        `;
        return NextResponse.json({
          success: true,
          action: 'complete-action',
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── LIST-ACTIONS: Get action items ──
      case 'list-actions': {
        const { filter: actionFilter, actionType: filterType } = body;
        await ensureActionTable();
        let actionRows;
        if (actionFilter === 'completed') {
          actionRows = filterType
            ? await sql`SELECT * FROM email_actions WHERE completed = true AND action_type = ${filterType} ORDER BY completed_at DESC LIMIT 200`
            : await sql`SELECT * FROM email_actions WHERE completed = true ORDER BY completed_at DESC LIMIT 200`;
        } else {
          actionRows = filterType
            ? await sql`SELECT * FROM email_actions WHERE (completed = false OR completed IS NULL) AND action_type = ${filterType} ORDER BY created_at DESC LIMIT 200`
            : await sql`SELECT * FROM email_actions WHERE (completed = false OR completed IS NULL) ORDER BY created_at DESC LIMIT 200`;
        }

        // Count by type
        const countRows = await sql`
          SELECT action_type,
                 COUNT(*) as total,
                 COUNT(*) FILTER (WHERE completed = false OR completed IS NULL) as pending
          FROM email_actions
          GROUP BY action_type
        `;
        const actionCounts: Record<string, { total: number; pending: number }> = {};
        for (const row of countRows) {
          actionCounts[row.action_type] = { total: parseInt(row.total), pending: parseInt(row.pending) };
        }

        return NextResponse.json({
          success: true,
          action: 'list-actions',
          items: actionRows,
          counts: actionCounts,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ── GENERATE-REPLY: Use AI to draft a reply based on email context ──
      case 'generate-reply': {
        const { subject: grSubject, senderName: grSender, summary: grSummary, keyDetails: grDetails, instruction: grInstruction } = body;

        if (!ANTHROPIC_API_KEY) {
          return NextResponse.json({ error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 });
        }

        const systemPrompt = `You are a professional email assistant for Cummin Landscape Supply, a landscape materials company in Conley, GA.
Write a clear, professional reply email. Be concise but thorough. Sign off as the Cummin Landscape Supply team.
If the email is about an invoice or bill, acknowledge receipt and mention it's being processed.
If the email is about a delivery or order, provide a helpful response about the status.
Only output the reply body text — no subject line, no "Dear" unless appropriate.`;

        const userPrompt = `Write a reply to this email:

Subject: ${grSubject || 'No subject'}
From: ${grSender || 'Unknown'}
Summary: ${grSummary || 'No summary available'}
${grDetails ? `Key Details: ${grDetails}` : ''}
${grInstruction ? `\nSpecial instruction: ${grInstruction}` : ''}

Write a professional reply:`;

        const aiRes = await fetch(ANTHROPIC_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: 'claude-sonnet-4-20250514',
            max_tokens: 500,
            messages: [{ role: 'user', content: userPrompt }],
            system: systemPrompt,
          }),
        });

        const aiData = await aiRes.json();
        const draft = aiData.content?.[0]?.text || '';

        return NextResponse.json({
          success: true,
          action: 'generate-reply',
          draft,
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Email agent POST error:', error);
    return NextResponse.json({ error: error.message, duration: `${Date.now() - startTime}ms` }, { status: 500 });
  }
}
