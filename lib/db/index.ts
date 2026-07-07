import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL!);
export { sql };

// All CLS business dates are in America/New_York. Server runs in UTC on
// Vercel — naive new Date() produces UTC dates, which shifts "today"
// backwards by 4–5 hours (i.e. late-evening UTC is already "tomorrow" in ET).
const ET_ZONE = 'America/New_York';

function todayInET(): { year: number; month: number; day: number; iso: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ET_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const m = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const year = Number(m.year);
  const month = Number(m.month);
  const day = Number(m.day);
  const iso = `${m.year}-${m.month}-${m.day}`;
  return { year, month, day, iso };
}

function isoET(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getDateRange(period: string): { startDate: string; endDate: string } {
  const { year, month, day, iso: today } = todayInET();

  switch (period) {
    case 'today':
      return { startDate: today, endDate: today };
    case 'wtd': {
      // Day-of-week in ET for "today"
      const dow = new Date(today + 'T12:00:00-05:00').getUTCDay();
      const d = new Date(today + 'T12:00:00-05:00');
      d.setUTCDate(d.getUTCDate() - dow);
      const start = isoET(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      return { startDate: start, endDate: today };
    }
    case 'mtd':
      return { startDate: isoET(year, month, 1), endDate: today };
    case 'qtd': {
      const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      return { startDate: isoET(year, quarterStartMonth, 1), endDate: today };
    }
    case 'ytd':
      return { startDate: `${year}-01-01`, endDate: today };
    case 'last30': {
      const d = new Date(today + 'T12:00:00-05:00');
      d.setUTCDate(d.getUTCDate() - 30);
      return { startDate: isoET(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), endDate: today };
    }
    case 'last90': {
      const d = new Date(today + 'T12:00:00-05:00');
      d.setUTCDate(d.getUTCDate() - 90);
      return { startDate: isoET(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), endDate: today };
    }
    case 'lastYear':
      return { startDate: `${year - 1}-01-01`, endDate: `${year - 1}-12-31` };
    case 'last12months': {
      const d = new Date(today + 'T12:00:00-05:00');
      d.setUTCFullYear(d.getUTCFullYear() - 1);
      return { startDate: isoET(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()), endDate: today };
    }
    default:
      return { startDate: `${year}-01-01`, endDate: today };
  }
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value);
}

export function formatPercent(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value / 100);
}

export function calcPercentChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}
