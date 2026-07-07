// Helpers for rendering dispute reasons.
//
// Old dispute rows embedded raw ISO timestamps in the reason string (e.g.
// "[Claimed — In: 2026-06-03T16:03:21.000Z / Out: 2026-06-03T20:32:00.000Z]"),
// which displays in UTC and confuses users in Eastern. We normalise on the
// way out so both legacy rows and any future raw-ISO embeds render cleanly.

const ISO_RE = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})\b/g;
// JS Date.toString form, e.g. "Wed Jun 03 2026 12:03:21 GMT+0000 (Coordinated Universal Time)"
const JS_DATESTRING_RE = /\b[A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4}(?: \([^)]+\))?/g;

export function formatEasternTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
    hour12: true,
  }).format(d);
}

/** Replace any embedded ISO / JS-Date timestamps in a free-text dispute
 *  reason with their Eastern-time equivalents. Safe for old and new rows. */
export function prettifyDisputeReason(reason: string | null | undefined): string {
  if (!reason) return '';
  return reason
    .replace(ISO_RE, (m) => formatEasternTime(m))
    .replace(JS_DATESTRING_RE, (m) => formatEasternTime(m));
}
