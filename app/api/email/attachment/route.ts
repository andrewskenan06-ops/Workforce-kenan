// /api/email/attachment — Download email attachment content
// Returns the raw file so it can be viewed/downloaded in the browser.
// Handles fileAttachment (uses /$value to stream raw bytes, works for all sizes),
// itemAttachment (nested email, returned as .eml), and referenceAttachment (redirects to source).

import { NextRequest, NextResponse } from 'next/server';

const TENANT_ID = process.env.AZURE_TENANT_ID!;
const CLIENT_ID = process.env.AZURE_CLIENT_ID!;
const CLIENT_SECRET = process.env.AZURE_CLIENT_SECRET!;
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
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
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return cachedToken.token;
}

// RFC 5987 encoded filename for Content-Disposition — handles unicode / special chars
function encodeContentDispositionFilename(name: string): string {
  const asciiSafe = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(name);
  return `filename="${asciiSafe}"; filename*=UTF-8''${utf8}`;
}

function errorHtml(title: string, detail: string, status: number) {
  const html = `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font:14px system-ui;padding:2rem;max-width:640px;margin:auto;color:#222}
h1{color:#b91c1c;font-size:1.25rem}code{background:#f3f4f6;padding:2px 6px;border-radius:4px;font-size:12px;display:block;white-space:pre-wrap;word-break:break-all;margin-top:.5rem}</style>
<h1>${title}</h1><p>${detail}</p>`;
  return new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mailbox = searchParams.get('mailbox');
  const messageId = searchParams.get('messageId');
  const attachmentId = searchParams.get('attachmentId');
  const attachmentName = searchParams.get('name') || undefined;

  if (!mailbox || !messageId || !attachmentId) {
    return errorHtml('Missing parameters', 'mailbox, messageId, and attachmentId are required', 400);
  }

  try {
    const token = await getAccessToken();
    const baseUrl = `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;

    // Step 1: fetch metadata only to determine attachment type + filename.
    const metaRes = await fetch(`${baseUrl}?$select=id,name,contentType,size,isInline`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!metaRes.ok) {
      const body = await metaRes.text();
      return errorHtml(
        'Could not load attachment',
        `Graph API returned ${metaRes.status}. The attachment may have been deleted, moved, or belong to a mailbox you do not have access to.<code>${body.slice(0, 500)}</code>`,
        metaRes.status
      );
    }

    const meta = await metaRes.json();
    const odataType: string = meta['@odata.type'] || '';
    const fileName = attachmentName || meta.name || 'attachment';
    const contentType: string = meta.contentType || 'application/octet-stream';

    // ── referenceAttachment: link to cloud-hosted file (OneDrive / SharePoint)
    if (odataType.includes('referenceAttachment')) {
      const sourceUrl = meta.sourceUrl;
      if (sourceUrl) {
        return NextResponse.redirect(sourceUrl);
      }
      return errorHtml(
        'Reference attachment',
        'This attachment is a link to a cloud-hosted file, but no source URL was returned by the mail server.',
        404
      );
    }

    // ── itemAttachment: a nested email. Fetch with $expand and return as .eml
    if (odataType.includes('itemAttachment')) {
      const itemRes = await fetch(`${baseUrl}?$expand=microsoft.graph.itemAttachment/item`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!itemRes.ok) {
        return errorHtml('Could not load nested email', `Graph API returned ${itemRes.status}.`, itemRes.status);
      }
      const itemData = await itemRes.json();
      const item = itemData.item;
      // Best-effort: serialize as simple .eml-ish text
      const subject = item?.subject || fileName;
      const from = item?.from?.emailAddress?.address || '';
      const to = (item?.toRecipients || []).map((r: any) => r.emailAddress?.address).join(', ');
      const bodyContent = item?.body?.content || '';
      const isHtml = item?.body?.contentType?.toLowerCase() === 'html';
      const emlBody =
        `Subject: ${subject}\r\nFrom: ${from}\r\nTo: ${to}\r\nContent-Type: ${isHtml ? 'text/html' : 'text/plain'}; charset=utf-8\r\n\r\n${bodyContent}`;
      const emlName = /\.eml$/i.test(fileName) ? fileName : `${fileName}.eml`;
      return new NextResponse(emlBody, {
        headers: {
          'Content-Type': 'message/rfc822',
          'Content-Disposition': `attachment; ${encodeContentDispositionFilename(emlName)}`,
        },
      });
    }

    // ── fileAttachment (default): stream raw bytes via /$value.
    // $value works for all sizes and bypasses the base64 JSON envelope.
    const valueRes = await fetch(`${baseUrl}/$value`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (valueRes.ok) {
      const arrayBuf = await valueRes.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const isViewable = contentType === 'application/pdf' || contentType.startsWith('image/') || contentType.startsWith('text/');
      return new NextResponse(buffer, {
        headers: {
          'Content-Type': contentType,
          'Content-Disposition': `${isViewable ? 'inline' : 'attachment'}; ${encodeContentDispositionFilename(fileName)}`,
          'Content-Length': buffer.length.toString(),
        },
      });
    }

    // ── Fallback: older Graph behavior — fetch full attachment JSON and decode contentBytes.
    const fullRes = await fetch(baseUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (!fullRes.ok) {
      const body = await fullRes.text();
      return errorHtml(
        'Could not download attachment',
        `Graph API returned ${fullRes.status}. <code>${body.slice(0, 500)}</code>`,
        fullRes.status
      );
    }
    const fullData = await fullRes.json();
    if (!fullData.contentBytes) {
      return errorHtml(
        'Attachment has no content',
        `The mail server returned this attachment (type: ${odataType || 'unknown'}) without any content bytes. This can happen for inline/encrypted attachments or attachments that were removed from the message.`,
        404
      );
    }
    const buffer = Buffer.from(fullData.contentBytes, 'base64');
    const isViewable = contentType === 'application/pdf' || contentType.startsWith('image/') || contentType.startsWith('text/');
    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `${isViewable ? 'inline' : 'attachment'}; ${encodeContentDispositionFilename(fileName)}`,
        'Content-Length': buffer.length.toString(),
      },
    });
  } catch (error) {
    console.error('Attachment download error:', error);
    const msg = error instanceof Error ? error.message : 'Failed to download attachment';
    return errorHtml('Attachment download failed', msg, 500);
  }
}
