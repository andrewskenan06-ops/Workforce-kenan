import { PDFDocument, PDFFont, PDFImage, PDFPage, StandardFonts, rgb } from 'pdf-lib';

export interface PacketData {
  application: Record<string, any>;
  offer: Record<string, any>;
  submissions: Array<Record<string, any>>;
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 50;
const BRAND = rgb(0.01, 0.25, 0.38);
const MUTED = rgb(0.4, 0.4, 0.4);

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return new Uint8Array(await r.arrayBuffer());
  } catch {
    return null;
  }
}

async function embedAnyImage(pdf: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  // Sniff magic bytes
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  try {
    if (isPng) return await pdf.embedPng(bytes);
    if (isJpg) return await pdf.embedJpg(bytes);
    // Fallback: try both
    try {
      return await pdf.embedPng(bytes);
    } catch {
      return await pdf.embedJpg(bytes);
    }
  } catch {
    return null;
  }
}

function titleCase(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatValue(value: any): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map((v) => formatValue(v)).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (font.widthOfTextAtSize(test, size) > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

interface PageCursor {
  page: PDFPage;
  y: number;
}

function newPage(pdf: PDFDocument): PageCursor {
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  return { page, y: PAGE_H - MARGIN };
}

function ensureSpace(pdf: PDFDocument, cursor: PageCursor, needed: number): PageCursor {
  if (cursor.y - needed < MARGIN) {
    return newPage(pdf);
  }
  return cursor;
}

function drawHeader(page: PDFPage, y: number, text: string, font: PDFFont, size = 16): number {
  page.drawText(text, { x: MARGIN, y, font, size, color: BRAND });
  return y - size - 8;
}

function drawKeyValue(
  pdf: PDFDocument,
  cursor: PageCursor,
  label: string,
  value: string,
  font: PDFFont,
  bold: PDFFont,
): PageCursor {
  if (!value) return cursor;
  const labelWidth = 160;
  const valueMaxWidth = PAGE_W - MARGIN * 2 - labelWidth;
  const lines = wrapText(value, font, 9, valueMaxWidth);
  const needed = Math.max(14, lines.length * 11 + 3);
  cursor = ensureSpace(pdf, cursor, needed);
  cursor.page.drawText(`${label}:`, { x: MARGIN, y: cursor.y, font: bold, size: 9 });
  lines.forEach((line, i) => {
    cursor.page.drawText(line, { x: MARGIN + labelWidth, y: cursor.y - i * 11, font, size: 9 });
  });
  cursor.y -= needed;
  return cursor;
}

export async function buildHiringPacketPdf(data: PacketData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { application, offer, submissions } = data;

  // ========== COVER PAGE ==========
  let cursor = newPage(pdf);
  cursor.page.drawText('New Hire Document Packet', {
    x: MARGIN,
    y: cursor.y,
    font: bold,
    size: 20,
    color: BRAND,
  });
  cursor.y -= 26;
  cursor.page.drawText('Cummin Landscape Supply', { x: MARGIN, y: cursor.y, font, size: 11, color: MUTED });
  cursor.y -= 14;
  cursor.page.drawText(`Generated ${new Date().toLocaleString()}`, {
    x: MARGIN,
    y: cursor.y,
    font,
    size: 9,
    color: MUTED,
  });
  cursor.y -= 26;

  cursor.y = drawHeader(cursor.page, cursor.y, 'Applicant', bold, 14);

  const fullAddress = [
    application.address,
    [application.city, application.state].filter(Boolean).join(', '),
    application.zip_code,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const coverFields: Array<[string, string]> = [
    ['Name', `${application.first_name || ''} ${application.last_name || ''}`.trim()],
    ['Position', offer.position_title || ''],
    ['Email', application.email || ''],
    ['Phone', application.phone || ''],
    ['Address', fullAddress],
    ['Date of Birth', application.date_of_birth ? new Date(application.date_of_birth).toLocaleDateString() : ''],
    ['SSN (last 4)', application.ssn_last_four ? `XXX-XX-${application.ssn_last_four}` : ''],
    ['Marital Status', application.marital_status || ''],
    [
      'Emergency Contact',
      [application.emergency_contact_name, application.emergency_contact_phone].filter(Boolean).join(' — '),
    ],
    ['DL Number', application.drivers_license_number || ''],
    ['DL State', application.drivers_license_state || ''],
    [
      'DL Expiration',
      application.drivers_license_expiration
        ? new Date(application.drivers_license_expiration).toLocaleDateString()
        : '',
    ],
  ];
  for (const [label, value] of coverFields) {
    cursor = drawKeyValue(pdf, cursor, label, value, font, bold);
  }

  cursor.y -= 12;
  cursor.y = drawHeader(cursor.page, cursor.y, 'Offer Details', bold, 14);
  const offerFields: Array<[string, string]> = [
    ['Position Title', offer.position_title || ''],
    ['Department', offer.department || ''],
    ['Pay Rate', offer.pay_rate ? `${offer.pay_rate} (${offer.pay_type || 'hourly'})` : ''],
    ['Start Date', offer.start_date ? new Date(offer.start_date).toLocaleDateString() : ''],
    ['Schedule', offer.schedule || ''],
    ['Accepted At', offer.accepted_at ? new Date(offer.accepted_at).toLocaleString() : ''],
    ['Signed By', offer.candidate_signed_name || ''],
  ];
  for (const [label, value] of offerFields) {
    cursor = drawKeyValue(pdf, cursor, label, value, font, bold);
  }

  // Document completion summary
  cursor.y -= 12;
  cursor.y = drawHeader(cursor.page, cursor.y, 'Documents Included', bold, 14);
  for (const sub of submissions) {
    const statusLabel = sub.status === 'reviewed' ? '[REVIEWED]' : sub.status === 'completed' ? '[SIGNED]' : '[PENDING]';
    const line = `${statusLabel} ${sub.template_name || 'Document'}`;
    cursor = ensureSpace(pdf, cursor, 14);
    cursor.page.drawText(line, { x: MARGIN, y: cursor.y, font, size: 9 });
    cursor.y -= 14;
  }

  // ========== ONE PAGE PER SUBMITTED DOCUMENT ==========
  for (const sub of submissions) {
    if (sub.status !== 'completed' && sub.status !== 'reviewed') continue;

    cursor = newPage(pdf);
    cursor.y = drawHeader(cursor.page, cursor.y, sub.template_name || 'Document', bold, 16);
    if (sub.signed_at) {
      cursor.page.drawText(`Signed ${new Date(sub.signed_at).toLocaleString()} by ${sub.signed_name || ''}`, {
        x: MARGIN,
        y: cursor.y,
        font,
        size: 9,
        color: MUTED,
      });
      cursor.y -= 18;
    }

    const formData: Record<string, any> =
      typeof sub.form_data === 'string' ? safeJson(sub.form_data) : sub.form_data || {};

    for (const [key, value] of Object.entries(formData)) {
      const str = formatValue(value);
      if (!str) continue;
      cursor = drawKeyValue(pdf, cursor, titleCase(key), str, font, bold);
    }

    // Signature
    if (sub.signature_url) {
      const sigBytes = await fetchBytes(sub.signature_url);
      if (sigBytes) {
        const img = await embedAnyImage(pdf, sigBytes);
        if (img) {
          cursor = ensureSpace(pdf, cursor, 110);
          cursor.y -= 6;
          cursor.page.drawText('Signature:', { x: MARGIN, y: cursor.y, font: bold, size: 9 });
          cursor.y -= 8;
          const maxW = 240;
          const scale = Math.min(1, maxW / img.width, 80 / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          cursor.y -= h;
          cursor.page.drawImage(img, { x: MARGIN, y: cursor.y, width: w, height: h });
          cursor.y -= 10;
        }
      }
    }
  }

  // ========== DRIVER'S LICENSE PHOTO ==========
  if (application.drivers_license_photo_url) {
    const bytes = await fetchBytes(application.drivers_license_photo_url);
    if (bytes) {
      const img = await embedAnyImage(pdf, bytes);
      if (img) {
        const page = pdf.addPage([PAGE_W, PAGE_H]);
        page.drawText("Driver's License", {
          x: MARGIN,
          y: PAGE_H - MARGIN,
          font: bold,
          size: 16,
          color: BRAND,
        });
        const maxW = PAGE_W - MARGIN * 2;
        const maxH = PAGE_H - MARGIN * 2 - 40;
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = img.width * scale;
        const h = img.height * scale;
        page.drawImage(img, {
          x: (PAGE_W - w) / 2,
          y: (PAGE_H - h) / 2 - 20,
          width: w,
          height: h,
        });
      }
    }
  }

  return await pdf.save();
}

function safeJson(s: string): Record<string, any> {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

export async function fetchResumeAttachment(
  resumeUrl: string,
): Promise<{ filename: string; content: Buffer } | null> {
  try {
    const r = await fetch(resumeUrl);
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    let name = 'resume';
    try {
      const u = new URL(resumeUrl);
      const last = u.pathname.split('/').pop();
      if (last) name = last;
    } catch {
      // ignore
    }
    if (!/\.[a-z0-9]+$/i.test(name)) {
      const ct = r.headers.get('content-type') || '';
      if (ct.includes('pdf')) name += '.pdf';
      else if (ct.includes('word')) name += '.docx';
      else if (ct.includes('png')) name += '.png';
      else if (ct.includes('jpeg') || ct.includes('jpg')) name += '.jpg';
    }
    return { filename: name, content: buf };
  } catch {
    return null;
  }
}
