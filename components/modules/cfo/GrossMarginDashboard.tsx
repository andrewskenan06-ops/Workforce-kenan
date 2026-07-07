'use client';
import { useEffect, useState } from 'react';
import { MetricCard } from '@/components/ui/MetricCard';
import { LineChartComponent, BarChartComponent } from '@/components/charts/Charts';
import { ComparisonBarChart } from '@/components/charts/ComparisonCharts';
import { ComparisonSelector } from '@/components/ui/ComparisonSelector';
import { ComparisonPeriod, getComparisonDateRange } from '@/lib/comparison';
import { getDateRange, formatCurrency, formatPercent } from '@/lib/dateUtils';
import { DollarSign, TrendingUp, TrendingDown, Package, Target, X, Minus } from 'lucide-react';

interface GrossMarginData {
  period: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPercent: number;
}

interface CategoryData {
  category: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

interface ProductData {
  item: string;
  category: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

interface GrossMarginDashboardProps {
  period?: string;
}

export function GrossMarginDashboard({ period = 'ytd' }: GrossMarginDashboardProps) {
  const [monthlyData, setMonthlyData] = useState<GrossMarginData[]>([]);
  const [categoryData, setCategoryData] = useState<CategoryData[]>([]);
  const [productData, setProductData] = useState<ProductData[]>([]);
  const [allProducts, setAllProducts] = useState<ProductData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Comparison state
  const [comparisonType, setComparisonType] = useState<ComparisonPeriod | null>('previousYear');
  const [prevMonthlyData, setPrevMonthlyData] = useState<GrossMarginData[]>([]);
  const [prevCategoryData, setPrevCategoryData] = useState<CategoryData[]>([]);
  const [prevProductData, setPrevProductData] = useState<ProductData[]>([]);

  // Filters
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedItem, setSelectedItem] = useState<ProductData | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const TARGET_MARGIN = 35;

  useEffect(() => {
    async function fetchData() {
      setLoading(true);
      setError(null);
      try {
        // Fetch current period data
        const [monthlyRes, categoryRes, productRes] = await Promise.all([
          fetch(`/api/metrics/gross-margin?period=${period}&groupBy=monthly`),
          fetch(`/api/metrics/gross-margin?period=${period}&groupBy=category`),
          fetch(`/api/metrics/gross-margin?period=${period}&groupBy=product&limit=100`),
        ]);

        const [monthlyJson, categoryJson, productJson] = await Promise.all([
          monthlyRes.json(),
          categoryRes.json(),
          productRes.json(),
        ]);

        if (monthlyJson.success) setMonthlyData(monthlyJson.data);
        if (categoryJson.success) setCategoryData(categoryJson.data);
        if (productJson.success) {
          setAllProducts(productJson.data);
          setProductData(productJson.data.slice(0, 15));
        }

        // Fetch comparison period data if enabled
        if (comparisonType) {
          const { startDate, endDate } = getDateRange(period);
          const prevRange = getComparisonDateRange(startDate, endDate, comparisonType);

          if (prevRange) {
            const [prevMonthlyRes, prevCategoryRes, prevProductRes] = await Promise.all([
              fetch(`/api/metrics/gross-margin?startDate=${prevRange.startDate}&endDate=${prevRange.endDate}&groupBy=monthly`),
              fetch(`/api/metrics/gross-margin?startDate=${prevRange.startDate}&endDate=${prevRange.endDate}&groupBy=category`),
              fetch(`/api/metrics/gross-margin?startDate=${prevRange.startDate}&endDate=${prevRange.endDate}&groupBy=product&limit=100`),
            ]);

            const [prevMonthlyJson, prevCategoryJson, prevProductJson] = await Promise.all([
              prevMonthlyRes.json(),
              prevCategoryRes.json(),
              prevProductRes.json(),
            ]);

            if (prevMonthlyJson.success) setPrevMonthlyData(prevMonthlyJson.data);
            if (prevCategoryJson.success) setPrevCategoryData(prevCategoryJson.data);
            if (prevProductJson.success) setPrevProductData(prevProductJson.data);
          } else {
            setPrevMonthlyData([]);
            setPrevCategoryData([]);
            setPrevProductData([]);
          }
        } else {
          setPrevMonthlyData([]);
          setPrevCategoryData([]);
          setPrevProductData([]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch data');
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [period, comparisonType]);

  // Filter products
  useEffect(() => {
    let filtered = allProducts;
    if (selectedCategory !== 'all') {
      filtered = filtered.filter(p => p.category === selectedCategory);
    }
    if (searchTerm) {
      filtered = filtered.filter(p => p.item.toLowerCase().includes(searchTerm.toLowerCase()));
    }
    setProductData(filtered.slice(0, 50));
  }, [selectedCategory, searchTerm, allProducts]);

  const categories = ['all', ...new Set(allProducts.map(p => p.category))];

  // Calculate totals
  const totals = monthlyData.reduce(
    (acc, month) => ({
      revenue: acc.revenue + (month.revenue || 0),
      cogs: acc.cogs + (month.cogs || 0),
      grossProfit: acc.grossProfit + (month.grossProfit || 0),
    }),
    { revenue: 0, cogs: 0, grossProfit: 0 }
  );

  const prevTotals = prevMonthlyData.reduce(
    (acc, month) => ({
      revenue: acc.revenue + (month.revenue || 0),
      cogs: acc.cogs + (month.cogs || 0),
      grossProfit: acc.grossProfit + (month.grossProfit || 0),
    }),
    { revenue: 0, cogs: 0, grossProfit: 0 }
  );

  const overallMargin = totals.revenue > 0 ? (totals.grossProfit / totals.revenue) * 100 : 0;
  const prevOverallMargin = prevTotals.revenue > 0 ? (prevTotals.grossProfit / prevTotals.revenue) * 100 : 0;

  // Calculate changes
  const revenueChange = prevTotals.revenue > 0 ? ((totals.revenue - prevTotals.revenue) / prevTotals.revenue) * 100 : 0;
  const profitChange = prevTotals.grossProfit > 0 ? ((totals.grossProfit - prevTotals.grossProfit) / prevTotals.grossProfit) * 100 : 0;
  const marginChange = overallMargin - prevOverallMargin;

  // Merge product data with comparison
  const mergedProducts = productData.map(p => {
    const prev = prevProductData.find(pp => pp.item === p.item);
    return {
      ...p,
      prevRevenue: prev?.revenue || 0,
      prevMargin: prev?.marginPercent || 0,
      revenueChange: prev?.revenue ? ((p.revenue - prev.revenue) / prev.revenue) * 100 : 0,
      marginChange: prev?.marginPercent ? p.marginPercent - prev.marginPercent : 0,
    };
  });

  // Category comparison data for chart
  const categoryComparisonData = categoryData.map(c => {
    const prev = prevCategoryData.find(pc => pc.category === c.category);
    return {
      name: c.category || 'Unknown',
      current: c.revenue,
      previous: prev?.revenue || 0,
    };
  });

  const ChangeIndicator = ({ current, previous, format = 'percent' }: { current: number; previous: number; format?: 'percent' | 'currency' }) => {
    if (!comparisonType || previous === 0) return null;
    const change = format === 'percent' ? current - previous : ((current - previous) / previous) * 100;
    const isPositive = change > 0;
    const isNegative = change < 0;
    
    return (
      <span className={`inline-flex items-center gap-1 text-xs ${isPositive ? 'text-green-600' : isNegative ? 'text-red-600' : 'text-gray-400'}`}>
        {isPositive ? <TrendingUp className="h-3 w-3" /> : isNegative ? <TrendingDown className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
        {isPositive && '+'}{change.toFixed(1)}%
      </span>
    );
  };

  if (loading) {
    return <div className="p-6 text-center">Loading gross margin data...</div>;
  }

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
      {/* Comparison Selector */}
      <div className="flex justify-end">
        <ComparisonSelector value={comparisonType} onChange={setComparisonType} />
      </div>

      {/* Summary Cards with Comparison */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <MetricCard 
          title="Total Revenue" 
          value={formatCurrency(totals.revenue)} 
          icon={<DollarSign className="h-5 w-5" />}
          trend={comparisonType ? revenueChange : undefined}
          subtitle={comparisonType && prevTotals.revenue > 0 ? `Prior: ${formatCurrency(prevTotals.revenue)}` : undefined}
        />
        <MetricCard 
          title="Cost of Goods" 
          value={formatCurrency(totals.cogs)} 
          icon={<Package className="h-5 w-5" />}
          subtitle={comparisonType && prevTotals.cogs > 0 ? `Prior: ${formatCurrency(prevTotals.cogs)}` : undefined}
        />
        <MetricCard 
          title="Gross Profit" 
          value={formatCurrency(totals.grossProfit)} 
          icon={<TrendingUp className="h-5 w-5" />}
          trend={comparisonType ? profitChange : undefined}
          subtitle={comparisonType && prevTotals.grossProfit > 0 ? `Prior: ${formatCurrency(prevTotals.grossProfit)}` : undefined}
        />
        <MetricCard 
          title="Gross Margin" 
          value={formatPercent(overallMargin)} 
          subtitle={comparisonType ? `Prior: ${formatPercent(prevOverallMargin)} | Target: ${TARGET_MARGIN}%` : `Target: ${TARGET_MARGIN}%`}
          trend={comparisonType ? marginChange : undefined}
          icon={<Target className="h-5 w-5" />}
        />
      </div>

      {/* Monthly Trend Chart */}
      {monthlyData.length > 0 && (
        <div className="bg-white p-6 rounded-lg shadow">
          <h3 className="text-lg font-semibold mb-4">Gross Margin Trend</h3>
          <LineChartComponent
            data={monthlyData.map((m) => ({
              name: new Date(m.period).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
              margin: m.grossMarginPercent,
            }))}
            xKey="name"
            lines={[{ key: 'margin', name: 'Gross Margin %' }]}
            height={300}
            formatY={(v) => `${v.toFixed(1)}%`}
          />
        </div>
      )}

      {/* Category Comparison Chart */}
      {comparisonType && categoryComparisonData.length > 0 && (
        <div className="bg-white p-6 rounded-lg shadow">
          <h3 className="text-lg font-semibold mb-4">Revenue by Category - Current vs Prior Period</h3>
          <ComparisonBarChart
            data={categoryComparisonData}
            currentLabel="Current Period"
            previousLabel="Prior Period"
            height={300}
            formatValue={(v) => formatCurrency(v)}
          />
        </div>
      )}

      {/* Category Breakdown */}
      {categoryData.length > 0 && (
        <div className="bg-white p-6 rounded-lg shadow">
          <h3 className="text-lg font-semibold mb-4">Margin by Category</h3>
          <BarChartComponent
            data={categoryData.map((c) => ({
              name: c.category || 'Unknown',
              margin: c.marginPercent,
            }))}
            xKey="name"
            bars={[{ key: 'margin', name: 'Margin %' }]}
            height={300}
            formatY={(v) => `${v.toFixed(1)}%`}
          />
          <div className="flex flex-wrap gap-2 mt-4">
            {categoryData.slice(0, 10).map((c) => (
              <button
                key={c.category}
                onClick={() => setSelectedCategory(selectedCategory === c.category ? 'all' : c.category)}
                className={`px-3 py-1 rounded-full text-sm transition-colors ${
                  selectedCategory === c.category ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {c.category} ({formatPercent(c.marginPercent)})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Product Filters */}
      <div className="bg-white p-6 rounded-lg shadow">
        <div className="flex flex-col md:flex-row gap-4 mb-4">
          <div className="flex-1">
            <label className="block text-sm font-medium text-gray-700 mb-1">Search Products</label>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by product name..."
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="w-full md:w-64">
            <label className="block text-sm font-medium text-gray-700 mb-1">Filter by Category</label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Categories</option>
              {categories.filter(c => c !== 'all').map((cat) => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Active filters */}
        {(selectedCategory !== 'all' || searchTerm) && (
          <div className="flex items-center gap-2 mb-4">
            <span className="text-sm text-gray-600">Active filters:</span>
            {selectedCategory !== 'all' && (
              <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 rounded text-sm">
                {selectedCategory}
                <button onClick={() => setSelectedCategory('all')}><X className="h-3 w-3" /></button>
              </span>
            )}
            {searchTerm && (
              <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 rounded text-sm">
                "{searchTerm}"
                <button onClick={() => setSearchTerm('')}><X className="h-3 w-3" /></button>
              </span>
            )}
          </div>
        )}

        <h3 className="text-lg font-semibold mb-4">
          Products <span className="text-sm font-normal text-gray-500">({productData.length} items)</span>
        </h3>

        {/* Products Table with Comparison Columns */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Product</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Category</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Revenue</th>
                {comparisonType && <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Δ Rev</th>}
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">COGS</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Gross Profit</th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Margin %</th>
                {comparisonType && <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase">Δ Margin</th>}
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {mergedProducts.map((product) => (
                <tr
                  key={product.item}
                  onClick={() => setSelectedItem(product)}
                  className="hover:bg-blue-50 cursor-pointer transition-colors"
                >
                  <td className="px-4 py-3 text-sm font-medium text-gray-900">{product.item}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{product.category}</td>
                  <td className="px-4 py-3 text-sm text-right text-gray-900">{formatCurrency(product.revenue)}</td>
                  {comparisonType && (
                    <td className="px-4 py-3 text-sm text-right">
                      <ChangeIndicator current={product.revenue} previous={product.prevRevenue} format="currency" />
                    </td>
                  )}
                  <td className="px-4 py-3 text-sm text-right text-gray-500">{formatCurrency(product.cogs)}</td>
                  <td className="px-4 py-3 text-sm text-right text-green-600">{formatCurrency(product.grossProfit)}</td>
                  <td className={`px-4 py-3 text-sm text-right font-medium ${
                    product.marginPercent >= TARGET_MARGIN ? 'text-green-600' : 
                    product.marginPercent >= TARGET_MARGIN * 0.8 ? 'text-amber-600' : 'text-red-600'
                  }`}>
                    {formatPercent(product.marginPercent)}
                  </td>
                  {comparisonType && (
                    <td className="px-4 py-3 text-sm text-right">
                      <ChangeIndicator current={product.marginPercent} previous={product.prevMargin} format="percent" />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Item Detail Modal */}
      {selectedItem && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full mx-4 p-6">
            <div className="flex justify-between items-start mb-4">
              <h3 className="text-xl font-bold text-gray-900">{selectedItem.item}</h3>
              <button onClick={() => setSelectedItem(null)} className="text-gray-400 hover:text-gray-600">
                <X className="h-6 w-6" />
              </button>
            </div>
            
            <div className="space-y-4">
              <div className="bg-gray-50 rounded-lg p-4">
                <p className="text-sm text-gray-500">Category</p>
                <p className="text-lg font-medium">{selectedItem.category}</p>
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-blue-50 rounded-lg p-4">
                  <p className="text-sm text-blue-600">Revenue</p>
                  <p className="text-xl font-bold text-blue-700">{formatCurrency(selectedItem.revenue)}</p>
                </div>
                <div className="bg-red-50 rounded-lg p-4">
                  <p className="text-sm text-red-600">Cost of Goods</p>
                  <p className="text-xl font-bold text-red-700">{formatCurrency(selectedItem.cogs)}</p>
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-green-50 rounded-lg p-4">
                  <p className="text-sm text-green-600">Gross Profit</p>
                  <p className="text-xl font-bold text-green-700">{formatCurrency(selectedItem.grossProfit)}</p>
                </div>
                <div className={`rounded-lg p-4 ${
                  selectedItem.marginPercent >= TARGET_MARGIN ? 'bg-green-50' : 
                  selectedItem.marginPercent >= TARGET_MARGIN * 0.8 ? 'bg-amber-50' : 'bg-red-50'
                }`}>
                  <p className="text-sm">Gross Margin</p>
                  <p className="text-xl font-bold">{formatPercent(selectedItem.marginPercent)}</p>
                </div>
              </div>

              {selectedItem.marginPercent < TARGET_MARGIN && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4">
                  <p className="text-amber-800 font-medium">⚠️ Below Target Margin</p>
                  <p className="text-amber-700 text-sm mt-1">
                    This product is {formatPercent(TARGET_MARGIN - selectedItem.marginPercent)} below the {TARGET_MARGIN}% target.
                  </p>
                </div>
              )}
            </div>
            
            <div className="mt-6 flex justify-end">
              <button onClick={() => setSelectedItem(null)} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Low Margin Alert */}
      {productData.filter((p) => p.marginPercent < TARGET_MARGIN * 0.8).length > 0 && (
        <div className="bg-amber-50 p-4 rounded-lg border border-amber-200">
          <h4 className="text-amber-800 font-medium">⚠️ Low Margin Products</h4>
          <p className="text-amber-700 text-sm mb-3">Below {(TARGET_MARGIN * 0.8).toFixed(0)}% margin:</p>
          <div className="flex flex-wrap gap-2">
            {productData
              .filter((p) => p.marginPercent < TARGET_MARGIN * 0.8)
              .slice(0, 8)
              .map((p) => (
                <button
                  key={p.item}
                  onClick={() => setSelectedItem(p)}
                  className="px-2 py-1 bg-amber-100 text-amber-800 rounded text-sm hover:bg-amber-200"
                >
                  {p.item}: {formatPercent(p.marginPercent)}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}