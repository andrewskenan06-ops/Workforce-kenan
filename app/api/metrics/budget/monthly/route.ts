import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';

// ─── 2026 Budget Data ────────────────────────────────────────────────────────
// Source: 2026 Projections test.csv + Labor_Budget_2026_Full_Year.xlsx
// Seasonal spread based on 2025 actual monthly revenue percentages

const REV_PCT_RAW = [3.89, 6.98, 10.67, 13.20, 10.45, 10.39, 10.34, 7.98, 9.06, 7.24, 5.08, 4.73];
const TOTAL_PCT   = REV_PCT_RAW.reduce((a, b) => a + b, 0); // ~100.01
const REV_PCT     = REV_PCT_RAW.map(p => p / TOTAL_PCT);

const ANN = {
  retailSales:          5_311_758.00,
  delivery:               732_612.10,
  dirtReceiving:           34_475.00,
  cogs:                 2_930_939.41,
  payrollExclTruckers:    548_180.21,
  payrollTaxes:            69_696.88,
  healthInsurance:         54_594.16,
  workersComp:             11_700.15,
  humanResources:          14_591.47,
  uniforms:                12_664.00,
  erp:                     85_290.56,
  salesMarketing:         135_201.85,
  propertyLease:          365_128.82,
  loaderCost:             218_803.17,
  truckingExpense:        475_016.53,
  truckPayroll:           314_331.33,
  landedCost:            -197_670.00,
  creditCardProcessing:   164_128.82,
  utilities:               67_571.00,
  autoExpense:             19_119.80,
  office:                  23_230.00,
  glInsurance:             17_846.94,
  bankFees:                15_913.80,
  grounds:                 10_383.00,
  registration:             5_649.00,
  badDebt:                  5_927.90,
  depreciation:            43_460.58,
  professionalFees:        32_459.00,
  inventoryAdjustments:     6_946.00,
  other:                   10_062.00,
  interestExpense:        162_950.54,
};

// Monthly labor totals from XLSX (gross + employer taxes/burden at 14.45%)
const LAB_TOTAL = [59503.01, 66285.03, 82860.14, 83334.49, 80120.06, 83551.59, 87865.53, 81089.46, 83860.62, 80681.99, 77009.43, 82901.16];
const LAB_GROSS = [51990.40, 57916.15, 72398.55, 72813.01, 70004.43, 73002.70, 76771.98, 70851.43, 73272.71, 70495.40, 67286.53, 72434.39];

// Dept annual gross (for payroll monthly allocation)
const DEPT_ANN       = { Loaders: 206_298.41, Office: 143_812.62, Drivers: 363_802.50, Management: 235_148.97 };
const deptTotal      = Object.values(DEPT_ANN).reduce((a, b) => a + b, 0);
const NON_TRUCK_FRAC = (DEPT_ANN.Loaders + DEPT_ANN.Office + DEPT_ANN.Management) / deptTotal;
const TRUCK_FRAC     = DEPT_ANN.Drivers / deptTotal;

// Helper: spread helpers
const spreadRev   = (annual: number) => REV_PCT.map(p => annual * p);
const spreadFixed = (annual: number) => Array(12).fill(annual / 12);
const spreadVar   = (annual: number, totalM: number[]) => {
  const totalRev = ANN.retailSales + ANN.delivery + ANN.dirtReceiving;
  return totalM.map(m => annual * (m / totalRev));
};

function buildBudget() {
  const totalRev = ANN.retailSales + ANN.delivery + ANN.dirtReceiving;

  // Revenue
  const retailM = spreadRev(ANN.retailSales);
  const delivM  = spreadRev(ANN.delivery);
  const dirtM   = spreadFixed(ANN.dirtReceiving);
  const totalM  = retailM.map((v, i) => v + delivM[i] + dirtM[i]);

  // COGS
  const cogsM = spreadVar(ANN.cogs, totalM);
  const gpM   = totalM.map((v, i) => v - cogsM[i]);

  // Payroll allocation
  const xlsxGrossTotal = LAB_GROSS.reduce((a, b) => a + b, 0);
  const taxRaw         = LAB_TOTAL.map((t, i) => t - LAB_GROSS[i]);
  const taxTotal       = taxRaw.reduce((a, b) => a + b, 0);
  const ntScale        = ANN.payrollExclTruckers / (xlsxGrossTotal * NON_TRUCK_FRAC);
  const tkScale        = ANN.truckPayroll        / (xlsxGrossTotal * TRUCK_FRAC);
  const taxScale       = ANN.payrollTaxes        / taxTotal;

  const payrollNtM = LAB_GROSS.map(g => g * NON_TRUCK_FRAC * ntScale);
  const payrollTkM = LAB_GROSS.map(g => g * TRUCK_FRAC * tkScale);
  const taxM       = taxRaw.map(t => t * taxScale);

  // All expenses monthly
  const expLines: { label: string; monthly: number[]; annual: number }[] = [
    { label: 'Payroll — Non-Truck Staff',    monthly: payrollNtM,                         annual: ANN.payrollExclTruckers },
    { label: 'Payroll — Drivers',            monthly: payrollTkM,                         annual: ANN.truckPayroll },
    { label: 'Payroll Taxes & Burden',       monthly: taxM,                               annual: ANN.payrollTaxes },
    { label: 'Health Insurance',             monthly: spreadFixed(ANN.healthInsurance),   annual: ANN.healthInsurance },
    { label: 'Workers Comp',                 monthly: spreadFixed(ANN.workersComp),       annual: ANN.workersComp },
    { label: 'Human Resources',              monthly: spreadFixed(ANN.humanResources),    annual: ANN.humanResources },
    { label: 'Uniforms',                     monthly: spreadFixed(ANN.uniforms),          annual: ANN.uniforms },
    { label: 'ERP / Software',               monthly: spreadFixed(ANN.erp),               annual: ANN.erp },
    { label: 'Sales & Marketing',            monthly: spreadVar(ANN.salesMarketing, totalM), annual: ANN.salesMarketing },
    { label: 'Property Lease',               monthly: spreadFixed(ANN.propertyLease),     annual: ANN.propertyLease },
    { label: 'Loader Cost',                  monthly: spreadVar(ANN.loaderCost, totalM),  annual: ANN.loaderCost },
    { label: 'Trucking Expense',             monthly: spreadVar(ANN.truckingExpense, totalM), annual: ANN.truckingExpense },
    { label: 'Landed Cost (COGS offset)',    monthly: spreadVar(ANN.landedCost, totalM),  annual: ANN.landedCost },
    { label: 'Credit Card Processing',       monthly: spreadVar(ANN.creditCardProcessing, totalM), annual: ANN.creditCardProcessing },
    { label: 'Utilities',                    monthly: spreadFixed(ANN.utilities),         annual: ANN.utilities },
    { label: 'Auto Expense',                 monthly: spreadVar(ANN.autoExpense, totalM), annual: ANN.autoExpense },
    { label: 'Office Expense',               monthly: spreadFixed(ANN.office),            annual: ANN.office },
    { label: 'GL & Property Insurance',      monthly: spreadFixed(ANN.glInsurance),       annual: ANN.glInsurance },
    { label: 'Bank & Finance Fees',          monthly: spreadFixed(ANN.bankFees),          annual: ANN.bankFees },
    { label: 'Grounds & Upkeep',             monthly: spreadFixed(ANN.grounds),           annual: ANN.grounds },
    { label: 'Registration & Fees',          monthly: spreadFixed(ANN.registration),      annual: ANN.registration },
    { label: 'Bad Debt',                     monthly: spreadVar(ANN.badDebt, totalM),     annual: ANN.badDebt },
    { label: 'Depreciation',                 monthly: spreadFixed(ANN.depreciation),      annual: ANN.depreciation },
    { label: 'Professional Fees',            monthly: spreadFixed(ANN.professionalFees),  annual: ANN.professionalFees },
    { label: 'Inventory Adjustments',        monthly: spreadVar(ANN.inventoryAdjustments, totalM), annual: ANN.inventoryAdjustments },
    { label: 'Other Expense',                monthly: spreadFixed(ANN.other),             annual: ANN.other },
  ];

  const totalExpM = Array(12).fill(0);
  for (const line of expLines) line.monthly.forEach((v, i) => { totalExpM[i] += v; });
  const totalExpAnn = expLines.reduce((a, l) => a + l.annual, 0);

  const oiM   = gpM.map((v, i) => v - totalExpM[i]);
  const intM  = spreadFixed(ANN.interestExpense);
  const niM   = oiM.map((v, i) => v - intM[i]);

  const oiAnn = ANN.retailSales + ANN.delivery + ANN.dirtReceiving - ANN.cogs - totalExpAnn;
  const niAnn = oiAnn - ANN.interestExpense;
  const gpAnn = totalRev - ANN.cogs;

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  const monthly = months.map((month, i) => ({
    month,
    monthNum: i + 1,
    revenue:         totalM[i],
    retailSales:     retailM[i],
    delivery:        delivM[i],
    dirtReceiving:   dirtM[i],
    cogs:            cogsM[i],
    grossProfit:     gpM[i],
    grossMarginPct:  totalM[i] > 0 ? gpM[i] / totalM[i] : 0,
    totalExpenses:   totalExpM[i],
    operatingIncome: oiM[i],
    interestExpense: intM[i],
    netIncome:       niM[i],
    netMarginPct:    totalM[i] > 0 ? niM[i] / totalM[i] : 0,
    laborTotal:      LAB_TOTAL[i],
    laborGross:      LAB_GROSS[i],
    laborPct:        totalM[i] > 0 ? LAB_TOTAL[i] / totalM[i] : 0,
    expenseLines:    expLines.map(l => ({ label: l.label, budget: l.monthly[i] })),
  }));

  const annualTotals = {
    revenue:         totalRev,
    retailSales:     ANN.retailSales,
    delivery:        ANN.delivery,
    dirtReceiving:   ANN.dirtReceiving,
    cogs:            ANN.cogs,
    grossProfit:     gpAnn,
    grossMarginPct:  gpAnn / totalRev,
    totalExpenses:   totalExpAnn,
    operatingIncome: oiAnn,
    interestExpense: ANN.interestExpense,
    netIncome:       niAnn,
    netMarginPct:    niAnn / totalRev,
    laborTotal:      LAB_TOTAL.reduce((a, b) => a + b, 0),
    laborGross:      LAB_GROSS.reduce((a, b) => a + b, 0),
    laborPct:        LAB_TOTAL.reduce((a, b) => a + b, 0) / totalRev,
    expenseLines:    expLines.map(l => ({ label: l.label, budget: l.annual })),
  };

  return { monthly, annualTotals };
}

// ─── Actuals from GL ─────────────────────────────────────────────────────────
async function fetchActuals() {
  try {
    const rows = await sql`
      SELECT
        EXTRACT(MONTH FROM trandate)::int AS month_num,
        SUM(CASE WHEN account_type = 'Income'            THEN amount     ELSE 0 END) AS revenue,
        SUM(CASE WHEN account_type = 'Cost of Goods Sold' THEN ABS(amount) ELSE 0 END) AS cogs,
        SUM(CASE WHEN account_type = 'Expense'           THEN ABS(amount) ELSE 0 END) AS operating_expenses
      FROM general_ledger
      WHERE EXTRACT(YEAR FROM trandate) = 2026
      GROUP BY EXTRACT(MONTH FROM trandate)
      ORDER BY month_num
    `;
    return rows as { month_num: number; revenue: number; cogs: number; operating_expenses: number }[];
  } catch {
    return [];
  }
}

export async function GET(_request: NextRequest) {
  try {
    const { monthly, annualTotals } = buildBudget();
    const actualsRaw = await fetchActuals();

    // Merge actuals into monthly
    const actualsMap = new Map(actualsRaw.map(r => [r.month_num, r]));

    const monthlyWithActuals = monthly.map(m => {
      const act = actualsMap.get(m.monthNum);
      if (!act) return { ...m, actual: null };
      const actRev = Number(act.revenue)             || 0;
      const actCogs = Number(act.cogs)               || 0;
      const actExp  = Number(act.operating_expenses) || 0;
      const actGP   = actRev - actCogs;
      const actOI   = actGP - actExp;
      return {
        ...m,
        actual: {
          revenue:         actRev,
          cogs:            actCogs,
          grossProfit:     actGP,
          grossMarginPct:  actRev > 0 ? actGP / actRev : 0,
          totalExpenses:   actExp,
          operatingIncome: actOI,
          netIncome:       actOI, // simplified (no interest split in GL)
          netMarginPct:    actRev > 0 ? actOI / actRev : 0,
        },
        variance: {
          revenue:         actRev - m.revenue,
          grossProfit:     actGP  - m.grossProfit,
          operatingIncome: actOI  - m.operatingIncome,
        },
      };
    });

    return NextResponse.json({
      success: true,
      budget:  { monthly: monthlyWithActuals, annualTotals },
      year:    2026,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Budget monthly API error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch budget data' },
      { status: 500 },
    );
  }
}
