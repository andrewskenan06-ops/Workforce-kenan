// Server-side renderer for an individual NetSuite paycheck → PDF.
// Used by /api/workforce/my-pay-history/stub for both the download and the
// email-to-self actions on the employee pay-history modal.

export interface PaycheckLine {
  payroll_item: string | null;
  payroll_item_type: string | null;
  hours: string | number | null;
  amount: string | number | null;
  account: string | null;
}

export interface PaycheckHeader {
  batch_number: string | null;
  check_date: string;
  period_start: string | null;
  period_end: string | null;
  employee_name: string;
  employee_id: string | null;
  /** Authoritative net pay from NetSuite's "Net Pay" line. Preferred over
   *  the renderer's own earnings-minus-taxes subtotal. */
  net_pay?: number;
}

const EMPLOYER_NAME = 'Cummin Landscape Supply';
const EMPLOYER_ADDRESS = 'Cummin Landscape Supply Inc.';

const money = (n: unknown) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n) || 0);

const fmtDate = (d: string | null) => {
  if (!d) return '—';
  const ymd = String(d).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '—';
  const [y, m, day] = ymd.split('-').map(Number);
  return new Date(y, m - 1, day, 12).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

function bucketLines(lines: PaycheckLine[]) {
  const earnings: PaycheckLine[] = [];
  const taxes: PaycheckLine[] = [];
  const deductions: PaycheckLine[] = [];
  for (const l of lines) {
    const type = (l.payroll_item_type ?? '').toLowerCase();
    const item = (l.payroll_item ?? '').toLowerCase();
    const acct = (l.account ?? '').toLowerCase();
    const amt = Number(l.amount ?? 0);
    if (item === 'net pay') continue;
    if (type === 'earning') {
      if (amt !== 0) earnings.push(l);
    } else if (type === 'tax') {
      if (amt < 0 && acct.includes('payroll liabilities')) taxes.push(l);
    } else if (type === 'deduction') {
      if (amt !== 0) deductions.push(l);
    }
  }
  return { earnings, taxes, deductions };
}

export async function buildPayStubPdf(
  check: PaycheckHeader,
  lines: PaycheckLine[],
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]); // US Letter
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const body = await pdf.embedFont(StandardFonts.Helvetica);

  const left = 50;
  const right = 562;
  let y = 750;
  const ink = rgb(0.1, 0.1, 0.12);
  const muted = rgb(0.4, 0.4, 0.45);
  const rule = rgb(0.15, 0.15, 0.18);

  const draw = (text: string, x: number, yy: number, opts: { size?: number; font?: typeof body; color?: typeof ink } = {}) => {
    page.drawText(text, { x, y: yy, size: opts.size ?? 10, font: opts.font ?? body, color: opts.color ?? ink });
  };
  const drawRight = (text: string, xRight: number, yy: number, opts: { size?: number; font?: typeof body; color?: typeof ink } = {}) => {
    const size = opts.size ?? 10;
    const font = opts.font ?? body;
    const w = font.widthOfTextAtSize(text, size);
    draw(text, xRight - w, yy, opts);
  };

  // Header
  draw(EMPLOYER_NAME.toUpperCase(), left, y, { size: 14, font: bold });
  drawRight('EARNINGS STATEMENT', right, y, { size: 9, font: bold, color: muted });
  y -= 14;
  draw(EMPLOYER_ADDRESS, left, y, { size: 9, color: muted });
  drawRight(`Check #${check.batch_number ?? '—'}`, right, y, { size: 9, color: muted });
  y -= 12;
  drawRight(`Pay Date: ${fmtDate(check.check_date)}`, right, y, { size: 9, color: muted });
  y -= 10;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 1.2, color: rule });
  y -= 18;

  // Employee + pay period block
  draw('EMPLOYEE', left, y, { size: 8, font: bold, color: muted });
  drawRight('PAY PERIOD', right, y, { size: 8, font: bold, color: muted });
  y -= 13;
  draw(check.employee_name || '—', left, y, { size: 11, font: bold });
  drawRight(`${fmtDate(check.period_start)} – ${fmtDate(check.period_end)}`, right, y, { size: 11, font: bold });
  y -= 12;
  if (check.employee_id) draw(`ID #${check.employee_id}`, left, y, { size: 9, color: muted });
  y -= 18;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.5, color: muted });
  y -= 16;

  const { earnings, taxes, deductions } = bucketLines(lines);
  const totalEarnings = earnings.reduce((s, l) => s + Number(l.amount ?? 0), 0);
  const totalTaxes = taxes.reduce((s, l) => s + Math.abs(Number(l.amount ?? 0)), 0);
  const totalDeductions = deductions.reduce((s, l) => s + Math.abs(Number(l.amount ?? 0)), 0);
  const totalHours = earnings.reduce((s, l) => s + Number(l.hours ?? 0), 0);
  const netPay = totalEarnings - totalTaxes - totalDeductions;

  const section = (title: string, rows: Array<[string, string, string]>, total: [string, string, string]) => {
    draw(title.toUpperCase(), left, y, { size: 9, font: bold, color: muted });
    y -= 12;
    // Column headers
    draw('Description', left, y, { size: 8, font: bold, color: muted });
    drawRight('Hours', right - 110, y, { size: 8, font: bold, color: muted });
    drawRight('Amount', right, y, { size: 8, font: bold, color: muted });
    y -= 10;
    page.drawLine({ start: { x: left, y: y + 2 }, end: { x: right, y: y + 2 }, thickness: 0.4, color: muted });
    y -= 4;
    for (const [label, hours, amount] of rows) {
      draw(label, left, y, { size: 10 });
      drawRight(hours, right - 110, y, { size: 10 });
      drawRight(amount, right, y, { size: 10 });
      y -= 14;
    }
    page.drawLine({ start: { x: left, y: y + 4 }, end: { x: right, y: y + 4 }, thickness: 0.4, color: rule });
    draw(total[0], left, y - 4, { size: 10, font: bold });
    drawRight(total[1], right - 110, y - 4, { size: 10, font: bold });
    drawRight(total[2], right, y - 4, { size: 10, font: bold });
    y -= 24;
  };

  section(
    'Earnings',
    earnings.map((l) => [
      l.payroll_item ?? '—',
      l.hours ? Number(l.hours).toFixed(2) : '—',
      money(l.amount),
    ]),
    ['Gross Pay', totalHours.toFixed(2), money(totalEarnings)],
  );

  if (taxes.length > 0) {
    section(
      'Taxes Withheld',
      taxes.map((l) => [l.payroll_item ?? '—', '', money(Math.abs(Number(l.amount ?? 0)))]),
      ['Total Taxes', '', money(totalTaxes)],
    );
  }

  if (deductions.length > 0) {
    section(
      'Deductions',
      deductions.map((l) => [l.payroll_item ?? '—', '', money(Math.abs(Number(l.amount ?? 0)))]),
      ['Total Deductions', '', money(totalDeductions)],
    );
  }

  // Net pay band
  y -= 4;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 1.2, color: rule });
  y -= 18;
  draw('NET PAY', left, y, { size: 12, font: bold });
  drawRight(money(check.net_pay ?? netPay), right, y, { size: 14, font: bold });
  y -= 22;

  draw(
    'This earnings statement is for the pay period shown above. Keep this stub for your records.',
    left, 40, { size: 8, color: muted },
  );

  return await pdf.save();
}
