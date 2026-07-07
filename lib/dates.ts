// lib/dates.ts - SINGLE SOURCE OF TRUTH for all date handling
// Replaces: dateUtils.ts and comparison.ts

// ============================================
// TYPES
// ============================================

export type PeriodType = 
  | 'today'
  | 'wtd'           // Week to date
  | 'mtd'           // Month to date
  | 'qtd'           // Quarter to date
  | 'ytd'           // Year to date
  | 'last30'
  | 'last90'
  | 'last12months'
  | 'lastMonth'
  | 'lastQuarter'
  | 'lastYear'
  | 'custom';

// Backwards compatible with comparison.ts
export type ComparisonPeriod = 
  | 'previousPeriod'
  | 'previousYear'
  | 'previousMonth'
  | 'previousQuarter'
  | 'none'
  | 'custom';

export interface DateRange {
  startDate: string;
  endDate: string;
}

export interface DateRangeWithLabel extends DateRange {
  label: string;
}

export interface ComparisonResult {
  current: number;
  previous: number;
  change: number;
  changePercent: number;
  trend: 'up' | 'down' | 'flat';
}

// ============================================
// PERIOD OPTIONS (for UI dropdowns)
// ============================================

export const PERIOD_OPTIONS = [
  { value: 'ytd', label: 'Year to Date' },
  { value: 'mtd', label: 'Month to Date' },
  { value: 'qtd', label: 'Quarter to Date' },
  { value: 'wtd', label: 'Week to Date' },
  { value: 'today', label: 'Today' },
  { value: 'last30', label: 'Last 30 Days' },
  { value: 'last90', label: 'Last 90 Days' },
  { value: 'last12months', label: 'Last 12 Months' },
  { value: 'lastMonth', label: 'Last Month' },
  { value: 'lastQuarter', label: 'Last Quarter' },
  { value: 'lastYear', label: 'Last Year' },
] as const;

export const COMPARISON_OPTIONS = [
  { value: 'none', label: 'No Comparison' },
  { value: 'previousYear', label: 'Year over Year' },
  { value: 'previousPeriod', label: 'Prior Period' },
  { value: 'previousMonth', label: 'Month over Month' },
  { value: 'previousQuarter', label: 'Quarter over Quarter' },
] as const;

// ============================================
// DATE RANGE CALCULATION
// ============================================

/**
 * Get date range for a period
 * Backwards compatible with dateUtils.ts getDateRange()
 */
export function getDateRange(period: string, customStart?: string, customEnd?: string): DateRange {
  const now = new Date();
  const today = now.toISOString().split('T')[0];
  
  switch (period) {
    case 'today':
      return { startDate: today, endDate: today };
      
    case 'wtd': {
      const startOfWeek = new Date(now);
      startOfWeek.setDate(now.getDate() - now.getDay());
      return { startDate: startOfWeek.toISOString().split('T')[0], endDate: today };
    }
    
    case 'mtd':
      return { startDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`, endDate: today };
      
    case 'qtd': {
      const quarter = Math.floor(now.getMonth() / 3);
      const quarterStart = new Date(now.getFullYear(), quarter * 3, 1);
      return { startDate: quarterStart.toISOString().split('T')[0], endDate: today };
    }
    
    case 'ytd':
      return { startDate: `${now.getFullYear()}-01-01`, endDate: today };
      
    case 'last30': {
      const last30 = new Date(now);
      last30.setDate(now.getDate() - 30);
      return { startDate: last30.toISOString().split('T')[0], endDate: today };
    }
    
    case 'last90': {
      const last90 = new Date(now);
      last90.setDate(now.getDate() - 90);
      return { startDate: last90.toISOString().split('T')[0], endDate: today };
    }
    
    case 'last12months': {
      const last12 = new Date(now);
      last12.setFullYear(now.getFullYear() - 1);
      return { startDate: last12.toISOString().split('T')[0], endDate: today };
    }
    
    case 'lastMonth': {
      const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
      return { 
        startDate: lastMonth.toISOString().split('T')[0], 
        endDate: lastMonthEnd.toISOString().split('T')[0] 
      };
    }
    
    case 'lastQuarter': {
      const currentQuarter = Math.floor(now.getMonth() / 3);
      const lastQuarterStart = new Date(now.getFullYear(), (currentQuarter - 1) * 3, 1);
      const lastQuarterEnd = new Date(now.getFullYear(), currentQuarter * 3, 0);
      // Handle Q1 -> Q4 of previous year
      if (currentQuarter === 0) {
        lastQuarterStart.setFullYear(now.getFullYear() - 1);
        lastQuarterStart.setMonth(9); // October
        lastQuarterEnd.setFullYear(now.getFullYear() - 1);
        lastQuarterEnd.setMonth(11);
        lastQuarterEnd.setDate(31);
      }
      return { 
        startDate: lastQuarterStart.toISOString().split('T')[0], 
        endDate: lastQuarterEnd.toISOString().split('T')[0] 
      };
    }
    
    case 'lastYear': {
      const lastYear = now.getFullYear() - 1;
      return { startDate: `${lastYear}-01-01`, endDate: `${lastYear}-12-31` };
    }
    
    case 'custom':
      if (customStart && customEnd) {
        return { startDate: customStart, endDate: customEnd };
      }
      // Fall through to default
      
    default:
      return { startDate: `${now.getFullYear()}-01-01`, endDate: today };
  }
}

/**
 * Get date range with human-readable label
 */
export function getDateRangeWithLabel(period: string, customStart?: string, customEnd?: string): DateRangeWithLabel {
  const range = getDateRange(period, customStart, customEnd);
  const label = PERIOD_OPTIONS.find(p => p.value === period)?.label || 
    (period === 'custom' && customStart && customEnd ? `${customStart} to ${customEnd}` : 'Custom');
  
  return { ...range, label };
}

// ============================================
// COMPARISON DATE RANGE
// ============================================

/**
 * Get comparison date range
 * Backwards compatible with comparison.ts getComparisonDateRange()
 */
export function getComparisonDateRange(
  currentStart: string,
  currentEnd: string,
  comparisonType: ComparisonPeriod | null
): DateRange | null {
  if (!comparisonType || comparisonType === 'none') {
    return null;
  }
  
  const start = new Date(currentStart);
  const end = new Date(currentEnd);
  const daysDiff = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

  switch (comparisonType) {
    case 'previousPeriod': {
      const prevEnd = new Date(start);
      prevEnd.setDate(prevEnd.getDate() - 1);
      const prevStart = new Date(prevEnd);
      prevStart.setDate(prevStart.getDate() - daysDiff);
      return {
        startDate: prevStart.toISOString().split('T')[0],
        endDate: prevEnd.toISOString().split('T')[0],
      };
    }
    
    case 'previousYear': {
      const prevStart = new Date(start);
      prevStart.setFullYear(prevStart.getFullYear() - 1);
      const prevEnd = new Date(end);
      prevEnd.setFullYear(prevEnd.getFullYear() - 1);
      return {
        startDate: prevStart.toISOString().split('T')[0],
        endDate: prevEnd.toISOString().split('T')[0],
      };
    }
    
    case 'previousMonth': {
      const prevStart = new Date(start);
      prevStart.setMonth(prevStart.getMonth() - 1);
      const prevEnd = new Date(end);
      prevEnd.setMonth(prevEnd.getMonth() - 1);
      return {
        startDate: prevStart.toISOString().split('T')[0],
        endDate: prevEnd.toISOString().split('T')[0],
      };
    }
    
    case 'previousQuarter': {
      const prevStart = new Date(start);
      prevStart.setMonth(prevStart.getMonth() - 3);
      const prevEnd = new Date(end);
      prevEnd.setMonth(prevEnd.getMonth() - 3);
      return {
        startDate: prevStart.toISOString().split('T')[0],
        endDate: prevEnd.toISOString().split('T')[0],
      };
    }
    
    default:
      return null;
  }
}

/**
 * Get both current and comparison ranges in one call
 */
export function getDateRanges(
  period: string,
  comparison: ComparisonPeriod | null = 'previousYear',
  customStart?: string,
  customEnd?: string
): { current: DateRangeWithLabel; comparison: DateRangeWithLabel | null } {
  const current = getDateRangeWithLabel(period, customStart, customEnd);
  
  if (!comparison || comparison === 'none') {
    return { current, comparison: null };
  }
  
  const compRange = getComparisonDateRange(current.startDate, current.endDate, comparison);
  
  if (!compRange) {
    return { current, comparison: null };
  }
  
  const compLabel = getComparisonLabel(comparison);
  
  return {
    current,
    comparison: { ...compRange, label: compLabel },
  };
}

// ============================================
// CHANGE CALCULATION
// ============================================

/**
 * Calculate change between current and previous values
 * Backwards compatible with comparison.ts calculateChange()
 */
export function calculateChange(current: number, previous: number): ComparisonResult {
  const change = current - previous;
  const changePercent = previous !== 0 
    ? (change / Math.abs(previous)) * 100 
    : (current > 0 ? 100 : 0);
  
  return {
    current,
    previous,
    change,
    changePercent,
    trend: change > 0.01 ? 'up' : change < -0.01 ? 'down' : 'flat',
  };
}

/**
 * Get human-readable comparison label
 * Backwards compatible with comparison.ts getComparisonLabel()
 */
export function getComparisonLabel(type: ComparisonPeriod | null): string {
  if (!type || type === 'none') return '';
  
  const labels: Record<ComparisonPeriod, string> = {
    previousPeriod: 'vs Prior Period',
    previousYear: 'vs Last Year',
    previousMonth: 'vs Last Month',
    previousQuarter: 'vs Last Quarter',
    none: '',
    custom: 'vs Custom',
  };
  return labels[type] || '';
}

// ============================================
// FORMATTERS (from dateUtils.ts)
// ============================================

export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || isNaN(value)) return '$0';
  return new Intl.NumberFormat('en-US', { 
    style: 'currency', 
    currency: 'USD', 
    minimumFractionDigits: 0, 
    maximumFractionDigits: 0 
  }).format(value);
}

export function formatCurrencyCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || isNaN(value)) return '$0';
  if (Math.abs(value) >= 1000000) return `$${(value / 1000000).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `$${(value / 1000).toFixed(0)}K`;
  return formatCurrency(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || isNaN(value)) return '0%';
  return `${value.toFixed(1)}%`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || isNaN(value)) return '0';
  return new Intl.NumberFormat('en-US').format(Math.round(value));
}

// ============================================
// API HELPERS
// ============================================

/**
 * Parse URL search params into date parameters
 * Use in API routes: const params = parseDateParams(request.nextUrl.searchParams)
 */
export function parseDateParams(searchParams: URLSearchParams): {
  period: string;
  comparison: ComparisonPeriod | null;
  startDate?: string;
  endDate?: string;
} {
  const period = searchParams.get('period') || 'ytd';
  const comparisonParam = searchParams.get('comparison');
  const comparison = comparisonParam === 'none' || comparisonParam === null 
    ? (comparisonParam === 'none' ? 'none' : 'previousYear')
    : comparisonParam as ComparisonPeriod;
  const startDate = searchParams.get('startDate') || undefined;
  const endDate = searchParams.get('endDate') || undefined;
  
  return {
    period: startDate && endDate ? 'custom' : period,
    comparison: comparison === 'none' ? null : comparison,
    startDate,
    endDate,
  };
}

// ============================================
// SAFE DATE-ONLY PARSING
// ============================================

/**
 * Parse a date-only value that may arrive in any of these shapes:
 *   - bare YYYY-MM-DD string         (form inputs, server-side date math)
 *   - full ISO timestamp string      ("2026-05-09T04:00:00.000Z" — what
 *                                     Postgres DATE columns become after the
 *                                     Neon driver returns a JS Date and the
 *                                     API JSON-encodes it)
 *   - JS Date object
 *   - null / undefined / ''
 *
 * The bug this fixes: code that did `new Date(value + 'T00:00:00')` produced
 * "2026-05-09T04:00:00.000ZT00:00:00" → Invalid Date. Use parseDate() instead.
 *
 * Returns a Date set to local noon of that calendar day so toLocaleDateString
 * shows the right day in any timezone.
 */
export function parseDate(value: unknown): Date | null {
  if (!value && value !== 0) return null;

  let datePart: string | null = null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    datePart = value.toISOString().slice(0, 10);
  } else if (typeof value === 'string') {
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) datePart = `${m[1]}-${m[2]}-${m[3]}`;
  } else if (typeof value === 'number') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) datePart = d.toISOString().slice(0, 10);
  }

  if (!datePart) return null;
  const [y, mo, d] = datePart.split('-').map(Number);
  return new Date(y, mo - 1, d, 12);
}

const DEFAULT_DATE_OPTS: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };

/** Format a date-only value with a friendly default. Returns fallback on bad input. */
export function formatDateSafe(
  value: unknown,
  opts: Intl.DateTimeFormatOptions = DEFAULT_DATE_OPTS,
  fallback = '—',
): string {
  const d = parseDate(value);
  return d ? d.toLocaleDateString('en-US', opts) : fallback;
}

/** Pull just the YYYY-MM-DD portion out of any date-like value. Useful for
 *  round-tripping into a <input type="date"> value or a query string. */
export function toDateString(value: unknown): string {
  const d = parseDate(value);
  if (!d) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Build standard API date response object
 */
export function buildDateResponse(ranges: { current: DateRangeWithLabel; comparison: DateRangeWithLabel | null }) {
  return {
    period: {
      current: {
        startDate: ranges.current.startDate,
        endDate: ranges.current.endDate,
        label: ranges.current.label,
      },
      comparison: ranges.comparison ? {
        startDate: ranges.comparison.startDate,
        endDate: ranges.comparison.endDate,
        label: ranges.comparison.label,
      } : null,
    },
  };
}