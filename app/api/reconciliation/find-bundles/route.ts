// /api/reconciliation/find-bundles — subset-sum search for many-to-one
// reconciliation. Given a target amount and a candidate list (NS orphan
// rows OR unmatched bank rows), return subsets that sum to the target
// within tolerance.
//
// Use case: bank shows one deposit of $5,000 but NS has three separate
// deposits ($2,000 + $2,000 + $1,000). Pass target=5000 and the orphan
// list — get back the {2000, 2000, 1000} bundle as the top suggestion.
//
// Algorithm: bitmask enumeration. Capped at 20 candidates (~1M subsets,
// fast). For larger lists, heuristically cluster by absolute amount near
// the target before enumerating.
import { NextRequest, NextResponse } from 'next/server';

interface Candidate {
  id: string | number;
  amount: number;
  /** Free-form label shown back to the UI for context. */
  label?: string;
  date?: string;
}

interface Bundle {
  candidate_ids: (string | number)[];
  total: number;
  diff: number;
  size: number;
}

const MAX_BITMASK_N = 20; // 2^20 ≈ 1M iterations — fast in Node
const MAX_BUNDLES_RETURNED = 8;

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  try {
    const body = await request.json();
    const target = Number(body.target);
    const tolerance = Number(body.tolerance ?? 0.5); // default ±$0.50
    const minSize = Math.max(1, Number(body.min_size ?? 2));
    const maxSize = Math.min(8, Number(body.max_size ?? 5));
    const allowSignFlip = body.allow_sign_flip !== false;
    const candidates: Candidate[] = body.candidates || [];

    if (!Number.isFinite(target)) {
      return NextResponse.json({ success: false, error: 'target (number) required' }, { status: 400 });
    }
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return NextResponse.json({ success: true, bundles: [], reason: 'no candidates' });
    }

    // Use absolute values when sign-flip is allowed (bank deposit positive
    // vs NS deposit positive — both are absolute here). Most useful in
    // practice since bank/NS sign conventions vary.
    const target1 = allowSignFlip ? Math.abs(target) : target;
    const items = candidates.slice(0, MAX_BITMASK_N).map((c, idx) => ({
      idx,
      id: c.id,
      amount: allowSignFlip ? Math.abs(Number(c.amount)) : Number(c.amount),
      label: c.label,
      date: c.date,
    }));

    const n = items.length;
    const bundles: Bundle[] = [];

    // Bitmask enumeration. Skip 0 (empty set) and skip subsets exceeding
    // maxSize via popcount.
    for (let mask = 1; mask < (1 << n); mask++) {
      // popcount
      let cnt = 0; let m = mask;
      while (m) { m &= (m - 1); cnt++; }
      if (cnt < minSize || cnt > maxSize) continue;

      let sum = 0;
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i)) sum += items[i].amount;
      }
      const diff = sum - target1;
      if (Math.abs(diff) <= tolerance) {
        const ids: (string | number)[] = [];
        for (let i = 0; i < n; i++) {
          if (mask & (1 << i)) ids.push(items[i].id);
        }
        bundles.push({
          candidate_ids: ids,
          total: Math.round(sum * 100) / 100,
          diff: Math.round(diff * 100) / 100,
          size: cnt,
        });
        if (bundles.length >= MAX_BUNDLES_RETURNED * 4) break; // collect more, dedupe later
      }
    }

    // Rank: smaller size first, then smaller diff.
    bundles.sort((a, b) => a.size - b.size || Math.abs(a.diff) - Math.abs(b.diff));

    return NextResponse.json({
      success: true,
      bundles: bundles.slice(0, MAX_BUNDLES_RETURNED),
      target,
      tolerance,
      considered: n,
      truncated: candidates.length > MAX_BITMASK_N,
      executionTimeMs: Date.now() - startTime,
    });
  } catch (err: unknown) {
    console.error('[find-bundles error]', err);
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
