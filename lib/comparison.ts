// lib/comparison.ts - Re-exports from dates.ts for backwards compatibility
// DELETE this file once all imports are updated to use @/lib/dates

export type { ComparisonPeriod, ComparisonResult, DateRange } from './dates';

export {
  getComparisonDateRange,
  calculateChange,
  getComparisonLabel,
  COMPARISON_OPTIONS,
} from './dates';