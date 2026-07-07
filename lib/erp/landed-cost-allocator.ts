// Landed cost allocator.
//
// Given a set of receipt lines (item, qty, weight, cost) and a set of
// landed cost rows (freight / fuel / duty / etc., each with an
// allocation method), compute the per-line allocation amounts so that
// each landed cost row's total is fully distributed across the lines.
//
// Why this matters: capitalizing landed cost into Inventory at receive
// time is what makes COGS reflect the *real* cost of goods. The Cummin
// pain point is that today freight hits a freight expense account
// (676) instead of being baked into inventory cost via a Landed Cost
// Accrual account (2016). The receipts module fixes that — but only if
// the allocation math is right.
//
// Allocation methods:
//   - 'weight' — proportional to (qty_received * weight_per_unit). Falls
//                back to 'qty' if no line has a weight (so allocation
//                doesn't silently produce zeros for lines without weight
//                data). This is the default for Cummin: rock and dirt
//                are dense, freight scales with tonnage.
//   - 'qty'    — proportional to qty_received only.
//   - 'value'  — proportional to (qty_received * unit_cost). Useful when
//                freight rate scales with declared value.
//
// Rounding: each allocation is rounded to 2 decimal places. The
// rounding remainder (sum of rounded - original total) is added to the
// largest-basis line so the per-cost totals match exactly. This avoids
// 0.01 drift causing the GL not to balance.

export type AllocationMethod = 'weight' | 'qty' | 'value';

export interface ReceiptLineForAllocation {
  /** Index in the receipt_lines array — used to reference back without DB ids. */
  index: number;
  qty_received: number;
  unit_cost: number;
  /** Snapshot of the item's weight_per_unit at receive time. May be null. */
  weight_per_unit: number | null;
}

export interface LandedCostForAllocation {
  /** Index in the receipt_landed_costs array. */
  index: number;
  amount: number;
  method: AllocationMethod;
}

export interface LandedCostAllocation {
  landed_cost_index: number;
  receipt_line_index: number;
  amount: number;
  basis: number;
}

export interface AllocationResult {
  allocations: LandedCostAllocation[];
  /** Roll-up: total landed cost allocated per receipt line index. */
  per_line_totals: Map<number, number>;
  /** Non-fatal warnings (e.g., method fell back). */
  warnings: string[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Compute the basis value for a single line under a given allocation method.
 * Returns null if the method cannot be applied to this line (e.g., weight
 * method on a line with no weight). Callers handle the null by either
 * skipping the line or falling back to a different method.
 */
function basisForLine(line: ReceiptLineForAllocation, method: AllocationMethod): number | null {
  switch (method) {
    case 'weight':
      if (line.weight_per_unit == null || line.weight_per_unit <= 0) return null;
      return line.qty_received * line.weight_per_unit;
    case 'qty':
      return line.qty_received;
    case 'value':
      return line.qty_received * line.unit_cost;
  }
}

/**
 * Decide which method to actually use for a given landed cost row.
 * If the requested method is 'weight' but no line has a weight, fall
 * back to 'qty' so allocation doesn't produce all zeros. Returns the
 * effective method and an optional warning.
 */
function effectiveMethod(
  requested: AllocationMethod,
  lines: ReceiptLineForAllocation[]
): { method: AllocationMethod; warning?: string } {
  if (requested !== 'weight') return { method: requested };
  const anyHasWeight = lines.some((l) => l.weight_per_unit != null && l.weight_per_unit > 0);
  if (anyHasWeight) return { method: 'weight' };
  return {
    method: 'qty',
    warning:
      'No line has a weight_per_unit set; falling back to qty allocation. ' +
      'Set weight_per_unit on items for accurate by-weight allocation.',
  };
}

export function allocateLandedCosts(
  lines: ReceiptLineForAllocation[],
  costs: LandedCostForAllocation[]
): AllocationResult {
  const allocations: LandedCostAllocation[] = [];
  const perLineTotals = new Map<number, number>();
  const warnings: string[] = [];

  if (lines.length === 0 || costs.length === 0) {
    return { allocations, per_line_totals: perLineTotals, warnings };
  }

  for (const line of lines) {
    perLineTotals.set(line.index, 0);
  }

  for (const cost of costs) {
    if (cost.amount === 0) continue;

    const { method, warning } = effectiveMethod(cost.method, lines);
    if (warning) warnings.push(`landed cost #${cost.index + 1}: ${warning}`);

    // Compute basis per line; lines that can't participate (e.g., weight
    // method on a no-weight line) get basis 0 and receive 0 allocation.
    const lineBasis = lines.map((line) => ({
      line,
      basis: basisForLine(line, method) ?? 0,
    }));

    const totalBasis = lineBasis.reduce((s, x) => s + x.basis, 0);

    if (totalBasis === 0) {
      // Degenerate case: no line can absorb this cost under the chosen
      // method. Spread it equally across all lines as a last resort so
      // the GL still balances and the cost is captured somewhere.
      warnings.push(
        `landed cost #${cost.index + 1}: total basis is zero (no line has ${method}); ` +
          `spreading equally across ${lines.length} line(s).`
      );
      const perLine = round2(cost.amount / lines.length);
      let allocated = 0;
      for (let i = 0; i < lines.length; i++) {
        const isLast = i === lines.length - 1;
        const amount = isLast ? round2(cost.amount - allocated) : perLine;
        allocated += amount;
        const ln = lines[i];
        allocations.push({
          landed_cost_index: cost.index,
          receipt_line_index: ln.index,
          amount,
          basis: 0,
        });
        perLineTotals.set(ln.index, (perLineTotals.get(ln.index) ?? 0) + amount);
      }
      continue;
    }

    // Normal allocation: pro-rate by basis.
    const rawAmounts: { line_index: number; basis: number; amount: number }[] = lineBasis.map(
      (x) => ({
        line_index: x.line.index,
        basis: x.basis,
        amount: round2((x.basis / totalBasis) * cost.amount),
      })
    );

    // Distribute rounding remainder to the line with the largest basis
    // so the per-cost total matches the input exactly.
    const totalRounded = rawAmounts.reduce((s, a) => s + a.amount, 0);
    const remainder = round2(cost.amount - totalRounded);
    if (remainder !== 0) {
      let largestIdx = 0;
      let largestBasis = -Infinity;
      for (let i = 0; i < rawAmounts.length; i++) {
        if (rawAmounts[i].basis > largestBasis) {
          largestBasis = rawAmounts[i].basis;
          largestIdx = i;
        }
      }
      rawAmounts[largestIdx].amount = round2(rawAmounts[largestIdx].amount + remainder);
    }

    for (const a of rawAmounts) {
      // Skip 0-basis lines under non-degenerate path: they shouldn't get
      // allocations because they didn't contribute to the basis.
      if (a.basis === 0) continue;
      allocations.push({
        landed_cost_index: cost.index,
        receipt_line_index: a.line_index,
        amount: a.amount,
        basis: a.basis,
      });
      perLineTotals.set(a.line_index, (perLineTotals.get(a.line_index) ?? 0) + a.amount);
    }
  }

  return { allocations, per_line_totals: perLineTotals, warnings };
}
