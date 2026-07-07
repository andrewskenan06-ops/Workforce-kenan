// Workforce module — TAINDOS extractable module
//
// All queries are tenant-scoped. Every function takes tenantId as the first
// parameter. Employee-facing functions additionally filter by employeeId.
//
// Sub-modules:
//   - employees: CRUD, search, status management
//   - briefings: CRUD, completions, AI generation hooks
//   - clock: clock in/out, geo verification, anomaly flagging
//   - schedules: CRUD, publish, dispatch, shift swaps
//   - time-off: requests, approvals, accruals, ledger
//   - timesheets: generation from clock events, approval workflow

export * from './employees';
export * from './briefings';
export * from './clock';
export * from './schedules';
export * from './time-off';
export * from './timesheets';
export * from './notifications';
export * from './ai-briefings';
export * from './payroll';
export * from './agent-tools';
export * from './pin-auth';
export * from './config';
// World-class extensions
export * from './translations';
export * from './transcripts';
export * from './tts';
export * from './terminal-cache';
export * from './certificates';
export * from './grading';
export * from './knowledge';
export * from './incidents';
export * from './smart-targeting';
export * from './cases';
export * from './coaching';
export * from './goals';
export * from './reviews';
export * from './recognition';
export * from './incentives';
