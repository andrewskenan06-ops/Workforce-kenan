import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

/**
 * Guidance API
 * GET - Evaluate data against rules and return recommendations
 */

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const startDate = searchParams.get('startDate') || '2025-01-01';
    const endDate = searchParams.get('endDate') || new Date().toISOString().split('T')[0];

    // Get active rules
    const rules = await sql(`
      SELECT * FROM guidance_rules WHERE is_active = true ORDER BY severity DESC, rule_type
    `, []);

    // Get current metrics
    const metricsQuery = `
      SELECT 
        SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END) as cogs,
        SUM(CASE WHEN account_type = 'Expense' THEN amount ELSE 0 END) as expenses,
        SUM(CASE WHEN account_type = 'Other Expense' THEN amount ELSE 0 END) as other_expense
      FROM general_ledger
      WHERE trandate >= $1 AND trandate <= $2
    `;
    const metricsResult = await sql(metricsQuery, [startDate, endDate]);
    const metrics = metricsResult[0];

    const revenue = parseFloat(metrics.revenue) || 0;
    const cogs = parseFloat(metrics.cogs) || 0;
    const expenses = parseFloat(metrics.expenses) || 0;
    const otherExpense = parseFloat(metrics.other_expense) || 0;
    const grossProfit = revenue - cogs;
    const netIncome = grossProfit - expenses - otherExpense;
    const grossMargin = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
    const netMargin = revenue > 0 ? (netIncome / revenue) * 100 : 0;

    // Get low margin products
    const lowMarginProducts = await sql(`
      SELECT 
        item,
        item_class,
        SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) as revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END) as cogs
      FROM general_ledger
      WHERE trandate >= $1 AND trandate <= $2
        AND item IS NOT NULL AND item != ''
      GROUP BY item, item_class
      HAVING SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) > 1000
      ORDER BY 
        (SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END) - 
         SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN amount ELSE 0 END)) / 
        NULLIF(SUM(CASE WHEN account_type = 'Income' THEN amount ELSE 0 END), 0) ASC
      LIMIT 20
    `, [startDate, endDate]);

    // Get budget variances
    const budgetVariances = await sql(`
      SELECT 
        b.category,
        b.budget_amount,
        COALESCE(a.actual, 0) as actual,
        COALESCE(a.actual, 0) - b.budget_amount as variance,
        CASE WHEN b.budget_amount > 0 
          THEN ((COALESCE(a.actual, 0) - b.budget_amount) / b.budget_amount * 100)
          ELSE 0 
        END as variance_percent
      FROM budgets b
      LEFT JOIN (
        SELECT 
          CASE 
            WHEN account_type = 'Income' THEN 'revenue'
            WHEN account_type = 'Cost of Goods Sold' THEN 'cogs'
            WHEN account_type = 'Expense' THEN 'operating_expenses'
          END as category,
          SUM(amount) as actual
        FROM general_ledger
        WHERE trandate >= $1 AND trandate <= $2
        GROUP BY CASE 
          WHEN account_type = 'Income' THEN 'revenue'
          WHEN account_type = 'Cost of Goods Sold' THEN 'cogs'
          WHEN account_type = 'Expense' THEN 'operating_expenses'
        END
      ) a ON b.category = a.category
      WHERE b.fiscal_year = EXTRACT(YEAR FROM $1::date)
        AND b.period_type = 'annual'
    `, [startDate, endDate]);

    // Generate guidance items
    const guidance: any[] = [];

    // Check net margin rules
    rules.forEach((rule: any) => {
      if (rule.rule_type === 'trend_warning' && rule.condition_field === 'net_margin') {
        const threshold = parseFloat(rule.condition_value);
        if (rule.condition_operator === '<' && netMargin < threshold) {
          guidance.push({
            id: rule.id,
            type: rule.rule_type,
            severity: rule.severity,
            title: rule.rule_name,
            message: rule.message_template.replace('{value}', netMargin.toFixed(1)),
            action: rule.recommended_action,
            metric: 'net_margin',
            currentValue: netMargin,
            threshold,
          });
        }
      }
    });

    // Check product margins
    const marginRules = rules.filter((r: any) => r.rule_type === 'margin_alert');
    lowMarginProducts.forEach((product: any) => {
      const rev = parseFloat(product.revenue) || 0;
      const cost = parseFloat(product.cogs) || 0;
      const margin = rev > 0 ? ((rev - cost) / rev) * 100 : 0;

      marginRules.forEach((rule: any) => {
        const threshold = parseFloat(rule.condition_value);
        if (rule.condition_operator === '<' && margin < threshold) {
          // Only add if not already added at a higher severity
          const existing = guidance.find(g => g.item === product.item && g.type === 'margin_alert');
          if (!existing || (rule.severity === 'critical' && existing.severity !== 'critical')) {
            if (existing) {
              const idx = guidance.indexOf(existing);
              guidance.splice(idx, 1);
            }
            guidance.push({
              id: `product-${product.item}-${rule.id}`,
              type: rule.rule_type,
              severity: rule.severity,
              title: rule.rule_name,
              message: rule.message_template.replace('{item}', product.item).replace('{value}', margin.toFixed(1)),
              action: rule.recommended_action,
              item: product.item,
              itemClass: product.item_class,
              currentValue: margin,
              threshold,
              revenue: rev,
              cogs: cost,
            });
          }
        }
      });
    });

    // Check budget variances
    const budgetRules = rules.filter((r: any) => r.rule_type === 'budget_variance');
    budgetVariances.forEach((bv: any) => {
      const variancePercent = parseFloat(bv.variance_percent) || 0;
      
      budgetRules.forEach((rule: any) => {
        const threshold = parseFloat(rule.condition_value);
        if (rule.condition_operator === '>' && variancePercent > threshold) {
          guidance.push({
            id: `budget-${bv.category}-${rule.id}`,
            type: rule.rule_type,
            severity: rule.severity,
            title: rule.rule_name,
            message: rule.message_template
              .replace('{category}', bv.category)
              .replace('{value}', variancePercent.toFixed(1)),
            action: rule.recommended_action,
            category: bv.category,
            budgetAmount: parseFloat(bv.budget_amount),
            actualAmount: parseFloat(bv.actual),
            variance: parseFloat(bv.variance),
            variancePercent,
          });
        }
      });
    });

    // Sort by severity
    const severityOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
    guidance.sort((a, b) => (severityOrder[a.severity] || 2) - (severityOrder[b.severity] || 2));

    // Get bonus tier status
    const bonusTiers = await sql(`
      SELECT * FROM bonus_tiers 
      WHERE is_active = true AND metric_type = 'net_margin'
      ORDER BY threshold_min
    `, []);

    const currentTier = bonusTiers.find((t: any) => 
      netMargin >= parseFloat(t.threshold_min) && 
      (t.threshold_max === null || netMargin < parseFloat(t.threshold_max))
    );

    const nextTier = bonusTiers.find((t: any) => 
      parseFloat(t.threshold_min) > netMargin
    );

    return NextResponse.json({
      period: { startDate, endDate },
      summary: {
        revenue,
        cogs,
        grossProfit,
        grossMargin,
        expenses,
        netIncome,
        netMargin,
      },
      guidance,
      stats: {
        critical: guidance.filter(g => g.severity === 'critical').length,
        warning: guidance.filter(g => g.severity === 'warning').length,
        info: guidance.filter(g => g.severity === 'info').length,
      },
      bonusStatus: {
        currentTier: currentTier?.tier_name || 'Below Minimum',
        currentBonus: currentTier?.bonus_percent || 0,
        nextTier: nextTier?.tier_name,
        nextThreshold: nextTier?.threshold_min,
        gapToNext: nextTier ? parseFloat(nextTier.threshold_min) - netMargin : null,
        revenueNeededForNext: nextTier && revenue > 0 
          ? (parseFloat(nextTier.threshold_min) / 100 * revenue) - netIncome 
          : null,
      },
    });

  } catch (error) {
    console.error('Guidance API Error:', error);
    return NextResponse.json({ error: 'Failed to generate guidance', details: String(error) }, { status: 500 });
  }
}