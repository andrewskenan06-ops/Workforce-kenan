// /app/api/sync/email/route.ts
// Microsoft Graph API - Check, read, reply, and manage emails for Office 365 mailboxes
// Uses Application permissions (client credentials flow) - no user login required

import { NextRequest, NextResponse } from 'next/server';
import { neon } from '@neondatabase/serverless';

const sql = neon(process.env.DATABASE_URL!);

// Azure AD / Microsoft Graph config
const TENANT_ID = process.env.AZURE_TENANT_ID!;
const CLIENT_ID = process.env.AZURE_CLIENT_ID!;
const CLIENT_SECRET = process.env.AZURE_CLIENT_SECRET!;
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

// Mailboxes to monitor
const MONITORED_MAILBOXES = [
  'info@cumminls.com',
  'agibbs@cumminls.com',
  'donyal@cumminls.com',
  'matthew@cumminls.com',
];

// ============================================================
// AUTH - Get access token using client credentials flow
// ============================================================
let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  // Return cached token if still valid (with 5 min buffer)
  if (cachedToken && cachedToken.expiresAt > Date.now() + 300000) {
    return cachedToken.token;
  }

  const tokenUrl = `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`;

  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(`Auth failed: ${error.error_description || error.error}`);
  }

  const data = await response.json();
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in * 1000),
  };

  return cachedToken.token;
}

// ============================================================
// GRAPH API HELPERS
// ============================================================
async function graphRequest(endpoint: string, method = 'GET', body?: any) {
  const token = await getAccessToken();
  const options: RequestInit = {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  };
  if (body) options.body = JSON.stringify(body);

  const response = await fetch(`${GRAPH_BASE}${endpoint}`, options);

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Graph API error (${response.status}): ${error}`);
  }

  // 202 Accepted (forward/reply/send) and 204 No Content return no body.
  if (response.status === 202 || response.status === 204) return { success: true };
  // Defensive: some endpoints return 200 with empty body.
  const text = await response.text();
  if (!text) return { success: true };
  try {
    return JSON.parse(text);
  } catch {
    return { success: true, raw: text };
  }
}

// ============================================================
// EMAIL OPERATIONS
// ============================================================

// Get recent emails from a mailbox
async function getEmails(mailbox: string, options: {
  top?: number;
  unreadOnly?: boolean;
  search?: string;
  folder?: string;
} = {}) {
  const { top = 25, unreadOnly = false, search, folder } = options;

  let endpoint = `/users/${mailbox}/mailFolders/${folder || 'inbox'}/messages`;
  const params: string[] = [
    `$top=${top}`,
    '$orderby=receivedDateTime desc',
    '$select=id,subject,from,receivedDateTime,isRead,bodyPreview,hasAttachments,importance',
  ];

  if (unreadOnly) params.push('$filter=isRead eq false');
  if (search) params.push(`$search="${search}"`);

  endpoint += '?' + params.join('&');
  return graphRequest(endpoint);
}

// Get full email with body and attachments
async function getEmailDetail(mailbox: string, messageId: string) {
  const endpoint = `/users/${mailbox}/messages/${messageId}?$select=id,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,body,hasAttachments,importance,conversationId`;
  const email = await graphRequest(endpoint);

  // Always try to get attachments (hasAttachments can be false for inline images)
  try {
    const attachments = await graphRequest(`/users/${mailbox}/messages/${messageId}/attachments`);
    email.attachments = (attachments.value || []).filter((a: any) => a.name && a.size > 0);

    // Replace cid: references with base64 data URIs for inline images
    if (email.body?.content && email.attachments) {
      let body = email.body.content as string;
      for (const att of email.attachments) {
        if (att.contentId && att.contentBytes && att.contentType?.startsWith('image/')) {
          const dataUri = `data:${att.contentType};base64,${att.contentBytes}`;
          body = body.replace(new RegExp(`cid:${att.contentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), dataUri);
        }
      }
      email.body.content = body;
    }
  } catch (e) {
    // Attachment fetch failed — continue without attachments
    email.attachments = [];
  }

  return email;
}

// Mark email as read/unread
async function markAsRead(mailbox: string, messageId: string, isRead = true) {
  return graphRequest(`/users/${mailbox}/messages/${messageId}`, 'PATCH', { isRead });
}

// Reply to an email
async function replyToEmail(mailbox: string, messageId: string, replyBody: string) {
  return graphRequest(`/users/${mailbox}/messages/${messageId}/reply`, 'POST', {
    message: {},
    comment: replyBody,
  });
}

// Forward an email
async function forwardEmail(mailbox: string, messageId: string, toAddress: string, comment: string) {
  return graphRequest(`/users/${mailbox}/messages/${messageId}/forward`, 'POST', {
    comment,
    toRecipients: [{ emailAddress: { address: toAddress } }],
  });
}

// Send a new email
async function sendEmail(mailbox: string, to: string, subject: string, body: string) {
  return graphRequest(`/users/${mailbox}/sendMail`, 'POST', {
    message: {
      subject,
      body: { contentType: 'HTML', content: body },
      toRecipients: [{ emailAddress: { address: to } }],
    },
  });
}

// Move email to a folder
async function moveEmail(mailbox: string, messageId: string, destinationFolder: string) {
  // Common folder names: 'archive', 'deleteditems', 'drafts', 'junkemail', 'sentitems'
  return graphRequest(`/users/${mailbox}/messages/${messageId}/move`, 'POST', {
    destinationId: destinationFolder,
  });
}

// Delete an email
async function deleteEmail(mailbox: string, messageId: string) {
  const token = await getAccessToken();
  const response = await fetch(`${GRAPH_BASE}/users/${mailbox}/messages/${messageId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok && response.status !== 204) {
    throw new Error(`Delete failed (${response.status}): ${await response.text()}`);
  }
  return { success: true };
}

// Get mail folders for a mailbox
async function getMailFolders(mailbox: string) {
  return graphRequest(`/users/${mailbox}/mailFolders?$top=50`);
}

// ============================================================
// DATABASE - Store email sync log
// ============================================================
async function ensureEmailTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS email_sync_log (
      id SERIAL PRIMARY KEY,
      mailbox TEXT NOT NULL,
      message_id TEXT NOT NULL,
      subject TEXT,
      sender_email TEXT,
      sender_name TEXT,
      received_at TIMESTAMPTZ,
      is_read BOOLEAN DEFAULT false,
      has_attachments BOOLEAN DEFAULT false,
      importance TEXT DEFAULT 'normal',
      body_preview TEXT,
      category TEXT,
      processed BOOLEAN DEFAULT false,
      processed_at TIMESTAMPTZ,
      synced_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(mailbox, message_id)
    )
  `;
}

async function syncEmailsToDb(mailbox: string, emails: any[]) {
  let synced = 0;
  for (const email of emails) {
    try {
      await sql`
        INSERT INTO email_sync_log (
          mailbox, message_id, subject, sender_email, sender_name,
          received_at, is_read, has_attachments, importance, body_preview
        ) VALUES (
          ${mailbox},
          ${email.id},
          ${email.subject || '(no subject)'},
          ${email.from?.emailAddress?.address || ''},
          ${email.from?.emailAddress?.name || ''},
          ${email.receivedDateTime},
          ${email.isRead},
          ${email.hasAttachments},
          ${email.importance || 'normal'},
          ${email.bodyPreview || ''}
        )
        ON CONFLICT (mailbox, message_id) DO UPDATE SET
          is_read = EXCLUDED.is_read,
          synced_at = NOW()
      `;
      synced++;
    } catch (err: any) {
      console.error(`Error syncing email ${email.id}:`, err.message);
    }
  }
  return synced;
}

// ============================================================
// API ROUTE HANDLER
// ============================================================
export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const { searchParams } = new URL(request.url);
  const action = searchParams.get('action') || 'check';
  const mailbox = searchParams.get('mailbox') || '';
  const messageId = searchParams.get('messageId') || '';

  // Validate Azure credentials
  if (!TENANT_ID || !CLIENT_ID || !CLIENT_SECRET) {
    return NextResponse.json({ error: 'Azure credentials not configured. Set AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET.' }, { status: 500 });
  }

  try {
    switch (action) {
      // ---- CHECK: Get unread emails across all monitored mailboxes ----
      case 'check': {
        await ensureEmailTable();
        const results: any[] = [];

        for (const mb of MONITORED_MAILBOXES) {
          const data = await getEmails(mb, {
            top: parseInt(searchParams.get('top') || '25'),
            unreadOnly: searchParams.get('unread') === 'true',
            search: searchParams.get('search') || undefined,
          });

          const emails = data.value || [];
          const synced = await syncEmailsToDb(mb, emails);

          results.push({
            mailbox: mb,
            total: emails.length,
            unread: emails.filter((e: any) => !e.isRead).length,
            synced,
            emails: emails.map((e: any) => ({
              id: e.id,
              subject: e.subject,
              from: e.from?.emailAddress?.address,
              fromName: e.from?.emailAddress?.name,
              received: e.receivedDateTime,
              isRead: e.isRead,
              hasAttachments: e.hasAttachments,
              importance: e.importance,
              preview: e.bodyPreview?.substring(0, 150),
            })),
          });
        }

        return NextResponse.json({
          success: true,
          action: 'check',
          timestamp: new Date().toISOString(),
          duration: `${Date.now() - startTime}ms`,
          mailboxes: results,
        });
      }

      // ---- INBOX: Get emails for a specific mailbox ----
      case 'inbox': {
        if (!mailbox) return NextResponse.json({ error: 'mailbox param required' }, { status: 400 });

        const data = await getEmails(mailbox, {
          top: parseInt(searchParams.get('top') || '25'),
          unreadOnly: searchParams.get('unread') === 'true',
          search: searchParams.get('search') || undefined,
          folder: searchParams.get('folder') || undefined,
        });

        return NextResponse.json({
          success: true,
          action: 'inbox',
          mailbox,
          total: data.value?.length || 0,
          emails: (data.value || []).map((e: any) => ({
            id: e.id,
            subject: e.subject,
            from: e.from?.emailAddress?.address,
            fromName: e.from?.emailAddress?.name,
            received: e.receivedDateTime,
            isRead: e.isRead,
            hasAttachments: e.hasAttachments,
            importance: e.importance,
            preview: e.bodyPreview?.substring(0, 150),
          })),
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- READ: Get full email detail ----
      case 'read': {
        if (!mailbox || !messageId) {
          return NextResponse.json({ error: 'mailbox and messageId params required' }, { status: 400 });
        }

        const email = await getEmailDetail(mailbox, messageId);

        return NextResponse.json({
          success: true,
          action: 'read',
          email: {
            id: email.id,
            subject: email.subject,
            from: email.from?.emailAddress,
            to: email.toRecipients?.map((r: any) => r.emailAddress),
            cc: email.ccRecipients?.map((r: any) => r.emailAddress),
            received: email.receivedDateTime,
            isRead: email.isRead,
            body: email.body?.content,
            hasAttachments: email.hasAttachments,
            attachments: (email.attachments || [])
              .filter((a: any) => {
                // Skip tiny inline images (logos, tracking pixels)
                if (a.isInline && a.contentType?.startsWith('image/') && a.size < 20000) return false;
                return a.id && a.name;
              })
              .map((a: any) => ({
                id: a.id,
                name: a.name,
                contentType: a.contentType,
                size: a.size,
                isInline: a.isInline || false,
              })),
          },
          duration: `${Date.now() - startTime}ms`,
        });
      }

      // ---- MARK READ ----
      case 'markRead': {
        if (!mailbox || !messageId) {
          return NextResponse.json({ error: 'mailbox and messageId params required' }, { status: 400 });
        }

        await markAsRead(mailbox, messageId, true);
        return NextResponse.json({ success: true, action: 'markRead', mailbox, messageId, duration: `${Date.now() - startTime}ms` });
      }

      // ---- MARK UNREAD ----
      case 'markUnread': {
        if (!mailbox || !messageId) {
          return NextResponse.json({ error: 'mailbox and messageId params required' }, { status: 400 });
        }

        await markAsRead(mailbox, messageId, false);
        return NextResponse.json({ success: true, action: 'markUnread', mailbox, messageId, duration: `${Date.now() - startTime}ms` });
      }

      // ---- FOLDERS: List mail folders ----
      case 'folders': {
        if (!mailbox) return NextResponse.json({ error: 'mailbox param required' }, { status: 400 });

        const folders = await getMailFolders(mailbox);
        return NextResponse.json({
          success: true,
          action: 'folders',
          mailbox,
          folders: (folders.value || []).map((f: any) => ({
            id: f.id,
            name: f.displayName,
            unreadCount: f.unreadItemCount,
            totalCount: f.totalItemCount,
          })),
          duration: `${Date.now() - startTime}ms`,
        });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}. Valid: check, inbox, read, markRead, markUnread, folders` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Email sync error:', error);
    return NextResponse.json({
      error: 'Email operation failed',
      message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}

// ============================================================
// POST handler - for reply, forward, send, move actions
// ============================================================
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  if (!TENANT_ID || !CLIENT_ID || !CLIENT_SECRET) {
    return NextResponse.json({ error: 'Azure credentials not configured' }, { status: 500 });
  }

  try {
    const body = await request.json();
    const { action, mailbox, messageId, to, subject, content, folder, comment } = body;

    if (!action || !mailbox) {
      return NextResponse.json({ error: 'action and mailbox required in body' }, { status: 400 });
    }

    switch (action) {
      case 'reply': {
        if (!messageId || !content) {
          return NextResponse.json({ error: 'messageId and content required' }, { status: 400 });
        }
        await replyToEmail(mailbox, messageId, content);
        // Mark as read after replying
        await markAsRead(mailbox, messageId, true);
        return NextResponse.json({ success: true, action: 'reply', mailbox, messageId, duration: `${Date.now() - startTime}ms` });
      }

      case 'forward': {
        if (!messageId || !to) {
          return NextResponse.json({ error: 'messageId and to required' }, { status: 400 });
        }
        await forwardEmail(mailbox, messageId, to, comment || '');
        return NextResponse.json({ success: true, action: 'forward', mailbox, messageId, to, duration: `${Date.now() - startTime}ms` });
      }

      case 'send': {
        if (!to || !subject || !content) {
          return NextResponse.json({ error: 'to, subject, and content required' }, { status: 400 });
        }
        await sendEmail(mailbox, to, subject, content);
        return NextResponse.json({ success: true, action: 'send', mailbox, to, subject, duration: `${Date.now() - startTime}ms` });
      }

      case 'move': {
        if (!messageId || !folder) {
          return NextResponse.json({ error: 'messageId and folder required' }, { status: 400 });
        }
        await moveEmail(mailbox, messageId, folder);
        return NextResponse.json({ success: true, action: 'move', mailbox, messageId, folder, duration: `${Date.now() - startTime}ms` });
      }

      case 'delete': {
        if (!messageId) {
          return NextResponse.json({ error: 'messageId required' }, { status: 400 });
        }
        await deleteEmail(mailbox, messageId);
        return NextResponse.json({ success: true, action: 'delete', mailbox, messageId, duration: `${Date.now() - startTime}ms` });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}. Valid: reply, forward, send, move, delete` }, { status: 400 });
    }
  } catch (error: any) {
    console.error('Email action error:', error);
    return NextResponse.json({
      error: 'Email action failed',
      message: error.message,
      duration: `${Date.now() - startTime}ms`,
    }, { status: 500 });
  }
}
