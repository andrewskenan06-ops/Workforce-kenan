'use client';

import { useEffect, useState } from 'react';
import { MetricCard } from '@/components/ui/MetricCard';
import { DataTable } from '@/components/ui/DataTable';
import { LineChartComponent, BarChartComponent, PieChartComponent } from '@/components/charts/Charts';
import { SalesMetrics, SalesBySource, SalesByCustomer, TopProduct } from '@/types';
import { ShoppingCart, Users, DollarSign, TrendingUp } from 'lucide-react';

interface SalesDashboardProps {
  period?: string;
}

// Format currency
const formatCurrency = (value: number) => 
  new Intl.NumberFormat('en-US', { 
    style: 'currency', 
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0 
  }).format(value);

// Format number with commas
const formatNumber = (value: number) => 
  new Intl.NumberFormat('en-US').format(Math.round(value));

export function SalesDashboard({ period = 'ytd' }: SalesDashboardProps) {
  const [monthlyData, setMonthlyData] = useState<SalesMetrics[]>([]);
  const [sourceData, setSourceData] = useState<SalesBySource[]>([]);
  const [customerData, setCustomerData] = useState<SalesByCustomer[]>([]);
  const [productData, setProductData] = useState<TopProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      setError(null);
      
      try {
        // Fetch monthly summary
        const monthlyRes = await fetch(`/api/metrics/sales?period=${period}&groupBy=summary`);
        const monthlyJson = await monthlyRes.json();
        if (monthlyJson.success) setMonthlyData(monthlyJson.data);

        // Fetch by source
        const sourceRes = await fetch(`/api/metrics/sales?period=${period}&groupBy=source`);
        const sourceJson = await sourceRes.json();
        if (sourceJson.success) setSourceData(sourceJson.data);

        // Fetch top customers
        const customerRes = await fetch(`/api/metrics/sales?period=${period}&groupBy=customer&limit=15`);
        const customerJson = await customerRes.json();
        if (customerJson.success) setCustomerData(customerJson.data);

        // Fetch top products
        const productRes = await fetch(`/api/metrics/sales?period=${period}&groupBy=product&limit=15`);
        const productJson = await productRes.json();
        if (productJson.success) setProductData(productJson.data);

      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch data');
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [period]);

  // Calculate totals
  const totals = monthlyData.reduce(
    (acc, month) => ({
      totalSales: acc.totalSales + month.totalSales,
      orderCount: acc.orderCount + month.orderCount,
    }),
    { totalSales: 0, orderCount: 0 }
  );

  const avgOrderValue = totals.orderCount > 0 
    ? totals.totalSales / totals.orderCount 
    : 0;

  // Calculate month-over-month growth
  const latestMonth = monthlyData[monthlyData.length - 1];
  const previousMonth = monthlyData[monthlyData.length - 2];
  const salesGrowth = latestMonth && previousMonth && previousMonth.totalSales > 0
    ? ((latestMonth.totalSales - previousMonth.totalSales) / previousMonth.totalSales) * 100
    : 0;

  // Customer concentration - top 10 customers % of revenue
  const top10Revenue = customerData.slice(0, 10).reduce((sum, c) => sum + c.totalRevenue, 0);
  const customerConcentration = totals.totalSales > 0 
    ? (top10Revenue / totals.totalSales) * 100 
    : 0;

  if (error) {
    return (
      <div className="p-6 bg-red-50 rounded-lg border border-red-200">
        <h3 className="text-red-800 font-medium">Error loading data</h3>
        <p className="text-red-600 text-sm mt-1">{error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-2xl font-bold text-cls-navy">Sales Analytics</h2>
        <p className="text-gray-600 text-sm mt-1">
          Revenue, customers, and product performance
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="Total Sales"
          value={formatCurrency(totals.totalSales)}
          trend={salesGrowth}
          trendLabel="vs last month"
          icon={<DollarSign className="w-5 h-5" />}
          variant="default"
        />
        <MetricCard
          title="Orders"
          value={formatNumber(totals.orderCount)}
          subtitle="Total transactions"
          icon={<ShoppingCart className="w-5 h-5" />}
          variant="default"
        />
        <MetricCard
          title="Avg Order Value"
          value={formatCurrency(avgOrderValue)}
          subtitle="Revenue ÷ Orders"
          icon={<TrendingUp className="w-5 h-5" />}
          variant="default"
        />
        <MetricCard
          title="Active Customers"
          value={formatNumber(customerData.length)}
          subtitle={`Top 10 = ${customerConcentration.toFixed(0)}% of revenue`}
          icon={<Users className="w-5 h-5" />}
          variant={customerConcentration > 50 ? 'warning' : 'default'}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Monthly Sales Trend */}
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <h3 className="text-lg font-semibold text-cls-navy mb-4">Monthly Sales Trend</h3>
          <LineChartComponent
            data={monthlyData.map(m => ({
              period: m.period.slice(5),
              Sales: m.totalSales,
              Orders: m.orderCount * 100, // Scale for visibility
            }))}
            xKey="period"
            lines={[
              { key: 'Sales', name: 'Revenue ($)', color: '#0082CA' },
            ]}
            formatY={(v) => `$${(v / 1000).toFixed(0)}K`}
            height={250}
          />
        </div>

        {/* Sales by Source */}
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <h3 className="text-lg font-semibold text-cls-navy mb-4">Revenue by Source</h3>
          {sourceData.length > 0 ? (
            <PieChartComponent
              data={sourceData.filter(s => s.revenue > 0)}
              dataKey="revenue"
              nameKey="source"
              height={250}
              innerRadius={50}
            />
          ) : (
            <div className="h-[250px] flex items-center justify-center text-gray-500">
              No source data available
            </div>
          )}
        </div>
      </div>

      {/* Average Order Value Trend */}
      <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
        <h3 className="text-lg font-semibold text-cls-navy mb-4">Average Order Value Trend</h3>
        <BarChartComponent
          data={monthlyData.map(m => ({
            period: m.period.slice(5),
            AOV: m.avgOrderValue,
          }))}
          xKey="period"
          bars={[
            { key: 'AOV', name: 'Avg Order Value', color: '#00CE7C' },
          ]}
          formatY={(v) => `$${v.toFixed(0)}`}
          height={200}
        />
      </div>

      {/* Two Column Layout - Customers & Products */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Customers */}
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <h3 className="text-lg font-semibold text-cls-navy mb-4">Top Customers</h3>
          <DataTable
            columns={[
              { 
                key: 'customerName', 
                header: 'Customer', 
                sortable: true,
                render: (row) => (
                  <div>
                    <div className="font-medium">{row.customerName}</div>
                    <div className="text-xs text-gray-500">
                      {row.isIndividual ? 'Individual' : 'Business'}
                    </div>
                  </div>
                )
              },
              { 
                key: 'totalRevenue', 
                header: 'Revenue', 
                align: 'right',
                sortable: true,
                render: (row) => formatCurrency(row.totalRevenue)
              },
              { 
                key: 'orderCount', 
                header: 'Orders', 
                align: 'right',
                sortable: true
              },
              { 
                key: 'avgOrderValue', 
                header: 'AOV', 
                align: 'right',
                render: (row) => formatCurrency(row.avgOrderValue)
              },
            ]}
            data={customerData.slice(0, 10)}
            keyField="customerId"
            loading={loading}
            compact
          />
        </div>

        {/* Top Products */}
        <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-sm">
          <h3 className="text-lg font-semibold text-cls-navy mb-4">Top Products</h3>
          <DataTable
            columns={[
              { 
                key: 'item', 
                header: 'Product', 
                sortable: true,
                render: (row) => (
                  <div>
                    <div className="font-medium truncate max-w-[150px]">{row.item}</div>
                    <div className="text-xs text-gray-500">{row.itemClass}</div>
                  </div>
                )
              },
              { 
                key: 'revenue', 
                header: 'Revenue', 
                align: 'right',
                sortable: true,
                render: (row) => formatCurrency(row.revenue)
              },
              { 
                key: 'profit', 
                header: 'Profit', 
                align: 'right',
                sortable: true,
                render: (row) => (
                  <span className={row.profit >= 0 ? 'text-cls-green' : 'text-red-500'}>
                    {formatCurrency(row.profit)}
                  </span>
                )
              },
              { 
                key: 'marginPercent', 
                header: 'Margin', 
                align: 'right',
                render: (row) => `${row.marginPercent.toFixed(1)}%`
              },
            ]}
            data={productData.slice(0, 10)}
            keyField="item"
            loading={loading}
            compact
          />
        </div>
      </div>

      {/* Customer Concentration Warning */}
      {customerConcentration > 40 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
          <h4 className="font-semibold text-amber-800 mb-2">
            ⚠️ Customer Concentration Risk
          </h4>
          <p className="text-amber-700 text-sm">
            Your top 10 customers represent <strong>{customerConcentration.toFixed(1)}%</strong> of total revenue.
            Consider strategies to diversify your customer base to reduce dependency.
          </p>
        </div>
      )}
    </div>
  );
}
