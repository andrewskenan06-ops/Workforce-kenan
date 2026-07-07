'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  DollarSign, TrendingUp, TrendingDown, Search, Filter, Download,
  ChevronDown, ChevronRight, Check, X, AlertTriangle, Package,
  Truck, Calculator, RefreshCw, Save, Eye, Edit2, Upload
} from 'lucide-react';

// ============================================================================
// TYPES
// ============================================================================
interface ProductItem {
  id: string;
  itemId: string;
  name: string;
  itemClass: string;
  vendor: string;
  lastPurchaseCost: number;
  baseToSaleUnit: number;
  purchaseToSaleUnit: number;
  shippingCostPerLoad: number;
  qtyPerLoad: number;
  diyMargin: number;
  proMargin: number;
  currentDiyPrice: number;
  currentProPrice: number;
  // Calculated fields
  landedCost?: number;
  proposedDiyPrice?: number;
  proposedProPrice?: number;
  diyPriceChange?: number;
  proPriceChange?: number;
}

interface PriceLevel {
  id: number;
  name: string;
  marginField: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================
const PRICE_LEVELS: Record<string, PriceLevel> = {
  DIY: { id: 1, name: 'DIY (Base)', marginField: 'diyMargin' },
  ONLINE: { id: 5, name: 'Online', marginField: 'diyMargin' },
  PRO: { id: 8, name: 'Pro', marginField: 'proMargin' },
  PRO_PLUS: { id: 2, name: 'Pro-Plus', marginField: 'proMargin' },
};

// ============================================================================
// PRICING ENGINE (matches NetSuite script)
// ============================================================================
const PricingEngine = {
  /**
   * Calculate landed cost per sales unit
   */
  calculateLandedCost: (item: ProductItem): number => {
    const lastCost = item.lastPurchaseCost || 0;
    const shippingCostPerLoad = item.shippingCostPerLoad || 0;
    const qtyPerLoad = item.qtyPerLoad || 1;
    const baseToSalesUnit = item.baseToSaleUnit || 1;
    const purchaseToSalesUnit = item.purchaseToSaleUnit || 1;

    const freightPerUnit = qtyPerLoad > 0 ? shippingCostPerLoad / qtyPerLoad : 0;
    const lastCostPerSalesUnit = lastCost * baseToSalesUnit;
    const freightPerSalesUnit = freightPerUnit * purchaseToSalesUnit;
    
    return lastCostPerSalesUnit + freightPerSalesUnit;
  },

  /**
   * Calculate target price from landed cost and margin
   */
  calculateTargetPrice: (landedCost: number, marginPercent: number): number => {
    if (marginPercent >= 100 || marginPercent < 0) return 0;
    if (landedCost <= 0) return 0;
    return landedCost / (1 - (marginPercent / 100));
  },

  /**
   * Round price to nearest $0.50
   */
  roundPrice: (price: number): number => {
    if (!price || isNaN(price)) return 0;
    return Math.round(price * 2) / 2;
  },

  /**
   * Calculate margin from price and cost
   */
  calculateMargin: (price: number, cost: number): number => {
    if (price <= 0) return 0;
    return ((price - cost) / price) * 100;
  },
};

// ============================================================================
// FORMATTERS
// ============================================================================
const formatCurrency = (value: number): string => {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return new Intl.NumberFormat('en-US', { 
    style: 'currency', 
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value);
};

const formatPct = (value: number): string => {
  if (value === null || value === undefined || isNaN(value)) return '-';
  return `${value.toFixed(1)}%`;
};

const formatChange = (change: number): string => {
  if (Math.abs(change) < 0.01) return '-';
  if (change > 0) return `+${formatCurrency(change)}`;
  return formatCurrency(change);
};

// ============================================================================
// COMPONENT
// ============================================================================
export default function PricingDashboard() {
  // State
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [filteredProducts, setFilteredProducts] = useState<ProductItem[]>([]);
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
  
  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [showOnlyChanges, setShowOnlyChanges] = useState(false);
  const [showOnlyInvalid, setShowOnlyInvalid] = useState(false);
  
  // Bulk actions
  const [bulkDiyMargin, setBulkDiyMargin] = useState<string>('');
  const [bulkProMargin, setBulkProMargin] = useState<string>('');
  
  // Expanded rows for detail view
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  
  // Edit mode for individual items
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<Partial<ProductItem>>({});

  // Unique values for filters
  const [itemClasses, setItemClasses] = useState<string[]>([]);
  const [vendors, setVendors] = useState<string[]>([]);

  // ============================================================================
  // DATA LOADING
  // ============================================================================
  useEffect(() => {
    loadProducts();
  }, []);

  const loadProducts = async () => {
    setLoading(true);
    try {
      // Fetch from API - adjust endpoint as needed
      const response = await fetch('/api/products/pricing');
      
      if (!response.ok) {
        // If API doesn't exist, use mock data for demo
        console.log('Using mock data - create /api/products/pricing endpoint');
        loadMockData();
        return;
      }
      
      const data = await response.json();
      processProducts(data.products || []);
    } catch (error) {
      console.error('Failed to load products:', error);
      loadMockData();
    } finally {
      setLoading(false);
    }
  };

  const loadMockData = () => {
    // Mock data based on typical landscape supply products
    const mockProducts: ProductItem[] = [
      {
        id: '1001',
        itemId: 'MULCH-BLK-BULK',
        name: 'Black Mulch - Bulk',
        itemClass: 'Mulch',
        vendor: 'Georgia Mulch Co',
        lastPurchaseCost: 18.50,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 850,
        qtyPerLoad: 80,
        diyMargin: 45,
        proMargin: 35,
        currentDiyPrice: 38.00,
        currentProPrice: 32.00,
      },
      {
        id: '1002',
        itemId: 'MULCH-RED-BULK',
        name: 'Red Mulch - Bulk',
        itemClass: 'Mulch',
        vendor: 'Georgia Mulch Co',
        lastPurchaseCost: 19.25,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 850,
        qtyPerLoad: 80,
        diyMargin: 45,
        proMargin: 35,
        currentDiyPrice: 39.50,
        currentProPrice: 33.00,
      },
      {
        id: '1003',
        itemId: 'MULCH-BRN-BULK',
        name: 'Brown Mulch - Bulk',
        itemClass: 'Mulch',
        vendor: 'Georgia Mulch Co',
        lastPurchaseCost: 18.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 850,
        qtyPerLoad: 80,
        diyMargin: 45,
        proMargin: 35,
        currentDiyPrice: 37.50,
        currentProPrice: 31.50,
      },
      {
        id: '1004',
        itemId: 'PINE-STRAW-BALE',
        name: 'Pine Straw - Bale',
        itemClass: 'Pine Straw',
        vendor: 'Southern Pine',
        lastPurchaseCost: 3.25,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 450,
        qtyPerLoad: 200,
        diyMargin: 50,
        proMargin: 40,
        currentDiyPrice: 6.50,
        currentProPrice: 5.50,
      },
      {
        id: '1005',
        itemId: 'TOPSOIL-BULK',
        name: 'Premium Topsoil - Bulk',
        itemClass: 'Soil',
        vendor: 'Earth Materials Inc',
        lastPurchaseCost: 22.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 650,
        qtyPerLoad: 20,
        diyMargin: 40,
        proMargin: 30,
        currentDiyPrice: 58.00,
        currentProPrice: 48.00,
      },
      {
        id: '1006',
        itemId: 'RIVER-ROCK-BULK',
        name: 'River Rock - Bulk',
        itemClass: 'Stone',
        vendor: 'Georgia Stone Supply',
        lastPurchaseCost: 45.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 1200,
        qtyPerLoad: 18,
        diyMargin: 42,
        proMargin: 32,
        currentDiyPrice: 125.00,
        currentProPrice: 105.00,
      },
      {
        id: '1007',
        itemId: 'PEA-GRAVEL-BULK',
        name: 'Pea Gravel - Bulk',
        itemClass: 'Stone',
        vendor: 'Georgia Stone Supply',
        lastPurchaseCost: 35.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 1200,
        qtyPerLoad: 20,
        diyMargin: 42,
        proMargin: 32,
        currentDiyPrice: 98.00,
        currentProPrice: 82.00,
      },
      {
        id: '1008',
        itemId: 'SAND-MASON-BULK',
        name: 'Mason Sand - Bulk',
        itemClass: 'Sand',
        vendor: 'Earth Materials Inc',
        lastPurchaseCost: 28.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 650,
        qtyPerLoad: 18,
        diyMargin: 38,
        proMargin: 28,
        currentDiyPrice: 72.00,
        currentProPrice: 58.00,
      },
      {
        id: '1009',
        itemId: 'WS-BLK-MULCH-2CF',
        name: 'WS-Black Mulch 2CF Bag',
        itemClass: 'Bagged Mulch',
        vendor: 'Georgia Mulch Co',
        lastPurchaseCost: 2.15,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 350,
        qtyPerLoad: 500,
        diyMargin: 48,
        proMargin: 38,
        currentDiyPrice: 4.49,
        currentProPrice: 3.79,
      },
      {
        id: '1010',
        itemId: 'COMPOST-BULK',
        name: 'Organic Compost - Bulk',
        itemClass: 'Soil',
        vendor: 'Earth Materials Inc',
        lastPurchaseCost: 26.00,
        baseToSaleUnit: 1,
        purchaseToSaleUnit: 1,
        shippingCostPerLoad: 650,
        qtyPerLoad: 20,
        diyMargin: 45,
        proMargin: 35,
        currentDiyPrice: 52.00,
        currentProPrice: 44.00,
      },
    ];
    
    processProducts(mockProducts);
  };

  const processProducts = (items: ProductItem[]) => {
    // Calculate landed cost and proposed prices for each item
    const processed = items.map(item => {
      const landedCost = PricingEngine.calculateLandedCost(item);
      const proposedDiyRaw = PricingEngine.calculateTargetPrice(landedCost, item.diyMargin);
      const proposedProRaw = PricingEngine.calculateTargetPrice(landedCost, item.proMargin);
      const proposedDiyPrice = PricingEngine.roundPrice(proposedDiyRaw);
      const proposedProPrice = PricingEngine.roundPrice(proposedProRaw);
      
      return {
        ...item,
        landedCost,
        proposedDiyPrice,
        proposedProPrice,
        diyPriceChange: proposedDiyPrice - item.currentDiyPrice,
        proPriceChange: proposedProPrice - item.currentProPrice,
      };
    });
    
    setProducts(processed);
    setFilteredProducts(processed);
    
    // Extract unique classes and vendors for filters
    const classes = [...new Set(processed.map(p => p.itemClass))].filter(Boolean).sort();
    const vends = [...new Set(processed.map(p => p.vendor))].filter(Boolean).sort();
    setItemClasses(classes);
    setVendors(vends);
  };

  // ============================================================================
  // FILTERING
  // ============================================================================
  useEffect(() => {
    let filtered = [...products];
    
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(p => 
        p.name.toLowerCase().includes(term) ||
        p.itemId.toLowerCase().includes(term)
      );
    }
    
    if (classFilter) {
      filtered = filtered.filter(p => p.itemClass === classFilter);
    }
    
    if (vendorFilter) {
      filtered = filtered.filter(p => p.vendor === vendorFilter);
    }
    
    if (showOnlyChanges) {
      filtered = filtered.filter(p => 
        Math.abs(p.diyPriceChange || 0) > 0.01 || 
        Math.abs(p.proPriceChange || 0) > 0.01
      );
    }
    
    if (showOnlyInvalid) {
      filtered = filtered.filter(p => 
        !p.lastPurchaseCost || 
        p.lastPurchaseCost === 0 ||
        (!p.diyMargin && !p.proMargin)
      );
    }
    
    setFilteredProducts(filtered);
  }, [products, searchTerm, classFilter, vendorFilter, showOnlyChanges, showOnlyInvalid]);

  // ============================================================================
  // ACTIONS
  // ============================================================================
  const toggleSelectAll = () => {
    if (selectedProducts.size === filteredProducts.length) {
      setSelectedProducts(new Set());
    } else {
      setSelectedProducts(new Set(filteredProducts.map(p => p.id)));
    }
  };

  const toggleSelect = (id: string) => {
    const newSelected = new Set(selectedProducts);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedProducts(newSelected);
  };

  const toggleExpand = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };

  const applyBulkMargins = () => {
    if (selectedProducts.size === 0) {
      alert('Select products first');
      return;
    }
    
    const diyMargin = bulkDiyMargin ? parseFloat(bulkDiyMargin) : null;
    const proMargin = bulkProMargin ? parseFloat(bulkProMargin) : null;
    
    if (diyMargin === null && proMargin === null) {
      alert('Enter at least one margin value');
      return;
    }
    
    const updated = products.map(p => {
      if (!selectedProducts.has(p.id)) return p;
      
      const newItem = { ...p };
      if (diyMargin !== null) newItem.diyMargin = diyMargin;
      if (proMargin !== null) newItem.proMargin = proMargin;
      
      // Recalculate prices
      const landedCost = PricingEngine.calculateLandedCost(newItem);
      newItem.landedCost = landedCost;
      newItem.proposedDiyPrice = PricingEngine.roundPrice(
        PricingEngine.calculateTargetPrice(landedCost, newItem.diyMargin)
      );
      newItem.proposedProPrice = PricingEngine.roundPrice(
        PricingEngine.calculateTargetPrice(landedCost, newItem.proMargin)
      );
      newItem.diyPriceChange = newItem.proposedDiyPrice - newItem.currentDiyPrice;
      newItem.proPriceChange = newItem.proposedProPrice - newItem.currentProPrice;
      
      return newItem;
    });
    
    setProducts(updated);
    setBulkDiyMargin('');
    setBulkProMargin('');
  };

  const updateItemMargins = (id: string, diyMargin: number, proMargin: number) => {
    const updated = products.map(p => {
      if (p.id !== id) return p;
      
      const newItem = { ...p, diyMargin, proMargin };
      const landedCost = PricingEngine.calculateLandedCost(newItem);
      newItem.landedCost = landedCost;
      newItem.proposedDiyPrice = PricingEngine.roundPrice(
        PricingEngine.calculateTargetPrice(landedCost, newItem.diyMargin)
      );
      newItem.proposedProPrice = PricingEngine.roundPrice(
        PricingEngine.calculateTargetPrice(landedCost, newItem.proMargin)
      );
      newItem.diyPriceChange = newItem.proposedDiyPrice - newItem.currentDiyPrice;
      newItem.proPriceChange = newItem.proposedProPrice - newItem.currentProPrice;
      
      return newItem;
    });
    
    setProducts(updated);
    setEditingItem(null);
  };

  const exportForNetSuite = () => {
    // Export selected (or all if none selected) products as CSV for NetSuite import
    const toExport = selectedProducts.size > 0 
      ? products.filter(p => selectedProducts.has(p.id))
      : products;
    
    const headers = [
      'Internal ID',
      'Item ID',
      'Name',
      'DIY Price (Level 1)',
      'Online Price (Level 5)',
      'Pro Price (Level 8)',
      'Pro-Plus Price (Level 2)',
    ];
    
    const rows = toExport.map(p => [
      p.id,
      p.itemId,
      p.name,
      p.proposedDiyPrice?.toFixed(2) || '',
      p.proposedDiyPrice?.toFixed(2) || '', // Online = DIY
      p.proposedProPrice?.toFixed(2) || '',
      p.proposedProPrice?.toFixed(2) || '', // Pro-Plus = Pro
    ]);
    
    const csv = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `price_update_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // SUMMARY STATS
  // ============================================================================
  const stats = useMemo(() => {
    const withChanges = filteredProducts.filter(p => 
      Math.abs(p.diyPriceChange || 0) > 0.01 || Math.abs(p.proPriceChange || 0) > 0.01
    );
    const increases = filteredProducts.filter(p => (p.diyPriceChange || 0) > 0.01);
    const decreases = filteredProducts.filter(p => (p.diyPriceChange || 0) < -0.01);
    const invalid = filteredProducts.filter(p => 
      !p.lastPurchaseCost || p.lastPurchaseCost === 0 || (!p.diyMargin && !p.proMargin)
    );
    
    const avgDiyChange = withChanges.length > 0
      ? withChanges.reduce((sum, p) => sum + (p.diyPriceChange || 0), 0) / withChanges.length
      : 0;
    
    return {
      total: filteredProducts.length,
      withChanges: withChanges.length,
      increases: increases.length,
      decreases: decreases.length,
      invalid: invalid.length,
      avgDiyChange,
    };
  }, [filteredProducts]);

  // ============================================================================
  // RENDER
  // ============================================================================
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap justify-between items-start gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Price Management</h1>
          <p className="text-gray-500">Review costs, adjust margins, approve price changes</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={loadProducts}
            className="flex items-center gap-2 px-4 py-2 border rounded-lg hover:bg-gray-50"
          >
            <RefreshCw size={18} /> Refresh
          </button>
          <button
            onClick={exportForNetSuite}
            className="flex items-center gap-2 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700"
          >
            <Download size={18} /> Export for NetSuite
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="bg-white rounded-xl border p-4">
          <p className="text-sm text-gray-500">Total Products</p>
          <p className="text-2xl font-bold">{stats.total}</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <p className="text-sm text-gray-500">Price Changes</p>
          <p className="text-2xl font-bold text-blue-600">{stats.withChanges}</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <p className="text-sm text-gray-500">Increases</p>
          <p className="text-2xl font-bold text-red-600">{stats.increases}</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <p className="text-sm text-gray-500">Decreases</p>
          <p className="text-2xl font-bold text-green-600">{stats.decreases}</p>
        </div>
        <div className={`rounded-xl border p-4 ${stats.invalid > 0 ? 'bg-amber-50 border-amber-200' : 'bg-white'}`}>
          <p className="text-sm text-gray-500">Missing Data</p>
          <p className="text-2xl font-bold text-amber-600">{stats.invalid}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border p-4">
        <div className="flex flex-wrap items-center gap-4">
          {/* Search */}
          <div className="relative flex-1 min-w-[200px]">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search items..."
              className="w-full pl-10 pr-4 py-2 border rounded-lg"
            />
          </div>
          
          {/* Class Filter */}
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="border rounded-lg px-3 py-2"
          >
            <option value="">All Classes</option>
            {itemClasses.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          
          {/* Vendor Filter */}
          <select
            value={vendorFilter}
            onChange={(e) => setVendorFilter(e.target.value)}
            className="border rounded-lg px-3 py-2"
          >
            <option value="">All Vendors</option>
            {vendors.map(v => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
          
          {/* Toggles */}
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={showOnlyChanges}
              onChange={(e) => setShowOnlyChanges(e.target.checked)}
              className="rounded"
            />
            Changes Only
          </label>
          
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={showOnlyInvalid}
              onChange={(e) => setShowOnlyInvalid(e.target.checked)}
              className="rounded"
            />
            Missing Data
          </label>
        </div>
      </div>

      {/* Bulk Actions */}
      {selectedProducts.size > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-sm font-medium text-blue-700">
              {selectedProducts.size} items selected
            </span>
            <div className="flex items-center gap-2">
              <label className="text-sm text-gray-600">DIY Margin:</label>
              <input
                type="number"
                value={bulkDiyMargin}
                onChange={(e) => setBulkDiyMargin(e.target.value)}
                placeholder="%"
                className="w-20 border rounded px-2 py-1 text-sm"
              />
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm text-gray-600">Pro Margin:</label>
              <input
                type="number"
                value={bulkProMargin}
                onChange={(e) => setBulkProMargin(e.target.value)}
                placeholder="%"
                className="w-20 border rounded px-2 py-1 text-sm"
              />
            </div>
            <button
              onClick={applyBulkMargins}
              className="bg-blue-600 text-white px-4 py-1.5 rounded text-sm hover:bg-blue-700"
            >
              Apply Margins
            </button>
            <button
              onClick={() => setSelectedProducts(new Set())}
              className="text-sm text-gray-600 hover:text-gray-800"
            >
              Clear Selection
            </button>
          </div>
        </div>
      )}

      {/* Products Table */}
      <div className="bg-white rounded-xl border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-100">
              <tr>
                <th className="py-3 px-3 text-left">
                  <input
                    type="checkbox"
                    checked={selectedProducts.size === filteredProducts.length && filteredProducts.length > 0}
                    onChange={toggleSelectAll}
                    className="rounded"
                  />
                </th>
                <th className="py-3 px-3 text-left font-semibold">Item</th>
                <th className="py-3 px-3 text-left font-semibold">Class</th>
                <th className="py-3 px-3 text-right font-semibold">Landed Cost</th>
                <th className="py-3 px-3 text-right font-semibold">DIY Margin</th>
                <th className="py-3 px-3 text-right font-semibold">DIY Current</th>
                <th className="py-3 px-3 text-right font-semibold">DIY Proposed</th>
                <th className="py-3 px-3 text-right font-semibold">DIY Change</th>
                <th className="py-3 px-3 text-right font-semibold">Pro Margin</th>
                <th className="py-3 px-3 text-right font-semibold">Pro Current</th>
                <th className="py-3 px-3 text-right font-semibold">Pro Proposed</th>
                <th className="py-3 px-3 text-right font-semibold">Pro Change</th>
                <th className="py-3 px-3 text-center font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.map(product => {
                const isExpanded = expandedRows.has(product.id);
                const isEditing = editingItem === product.id;
                const isInvalid = !product.lastPurchaseCost || product.lastPurchaseCost === 0;
                
                return (
                  <React.Fragment key={product.id}>
                    <tr className={`border-b hover:bg-gray-50 ${isInvalid ? 'bg-amber-50' : ''}`}>
                      <td className="py-3 px-3">
                        <input
                          type="checkbox"
                          checked={selectedProducts.has(product.id)}
                          onChange={() => toggleSelect(product.id)}
                          className="rounded"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <button
                          onClick={() => toggleExpand(product.id)}
                          className="flex items-center gap-2 text-left hover:text-blue-600"
                        >
                          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          <div>
                            <div className="font-medium">{product.name}</div>
                            <div className="text-xs text-gray-500">{product.itemId}</div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-gray-600">{product.itemClass}</td>
                      <td className="py-3 px-3 text-right font-mono">
                        {isInvalid ? (
                          <span className="text-amber-600 flex items-center justify-end gap-1">
                            <AlertTriangle size={14} /> Missing
                          </span>
                        ) : (
                          formatCurrency(product.landedCost || 0)
                        )}
                      </td>
                      
                      {/* DIY Margin */}
                      <td className="py-3 px-3 text-right">
                        {isEditing ? (
                          <input
                            type="number"
                            value={editValues.diyMargin ?? product.diyMargin}
                            onChange={(e) => setEditValues(prev => ({ ...prev, diyMargin: parseFloat(e.target.value) }))}
                            className="w-16 text-right border rounded px-1 py-0.5"
                          />
                        ) : (
                          <span className="text-blue-600 font-medium">{formatPct(product.diyMargin)}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-gray-500">
                        {formatCurrency(product.currentDiyPrice)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-medium">
                        {formatCurrency(product.proposedDiyPrice || 0)}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-medium ${
                        (product.diyPriceChange || 0) > 0.01 ? 'text-red-600' :
                        (product.diyPriceChange || 0) < -0.01 ? 'text-green-600' :
                        'text-gray-400'
                      }`}>
                        {formatChange(product.diyPriceChange || 0)}
                      </td>
                      
                      {/* Pro Margin */}
                      <td className="py-3 px-3 text-right">
                        {isEditing ? (
                          <input
                            type="number"
                            value={editValues.proMargin ?? product.proMargin}
                            onChange={(e) => setEditValues(prev => ({ ...prev, proMargin: parseFloat(e.target.value) }))}
                            className="w-16 text-right border rounded px-1 py-0.5"
                          />
                        ) : (
                          <span className="text-purple-600 font-medium">{formatPct(product.proMargin)}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-gray-500">
                        {formatCurrency(product.currentProPrice)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-medium">
                        {formatCurrency(product.proposedProPrice || 0)}
                      </td>
                      <td className={`py-3 px-3 text-right font-mono font-medium ${
                        (product.proPriceChange || 0) > 0.01 ? 'text-red-600' :
                        (product.proPriceChange || 0) < -0.01 ? 'text-green-600' :
                        'text-gray-400'
                      }`}>
                        {formatChange(product.proPriceChange || 0)}
                      </td>
                      
                      {/* Actions */}
                      <td className="py-3 px-3 text-center">
                        {isEditing ? (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              onClick={() => updateItemMargins(
                                product.id,
                                editValues.diyMargin ?? product.diyMargin,
                                editValues.proMargin ?? product.proMargin
                              )}
                              className="p-1 text-green-600 hover:bg-green-50 rounded"
                            >
                              <Check size={16} />
                            </button>
                            <button
                              onClick={() => { setEditingItem(null); setEditValues({}); }}
                              className="p-1 text-red-600 hover:bg-red-50 rounded"
                            >
                              <X size={16} />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setEditingItem(product.id); setEditValues({}); }}
                            className="p-1 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded"
                          >
                            <Edit2 size={16} />
                          </button>
                        )}
                      </td>
                    </tr>
                    
                    {/* Expanded Detail Row */}
                    {isExpanded && (
                      <tr className="bg-gray-50">
                        <td colSpan={13} className="py-4 px-6">
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                            {/* Cost Breakdown */}
                            <div>
                              <h4 className="font-semibold text-gray-700 mb-2 flex items-center gap-2">
                                <Calculator size={16} /> Cost Breakdown
                              </h4>
                              <div className="space-y-1 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Last Purchase Cost:</span>
                                  <span className="font-mono">{formatCurrency(product.lastPurchaseCost)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Base to Sale Unit:</span>
                                  <span className="font-mono">{product.baseToSaleUnit}x</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Cost per Sale Unit:</span>
                                  <span className="font-mono">{formatCurrency(product.lastPurchaseCost * product.baseToSaleUnit)}</span>
                                </div>
                              </div>
                            </div>
                            
                            {/* Freight */}
                            <div>
                              <h4 className="font-semibold text-gray-700 mb-2 flex items-center gap-2">
                                <Truck size={16} /> Freight
                              </h4>
                              <div className="space-y-1 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Shipping/Load:</span>
                                  <span className="font-mono">{formatCurrency(product.shippingCostPerLoad)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Qty/Load:</span>
                                  <span className="font-mono">{product.qtyPerLoad}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Freight/Unit:</span>
                                  <span className="font-mono">{formatCurrency(product.shippingCostPerLoad / product.qtyPerLoad)}</span>
                                </div>
                              </div>
                            </div>
                            
                            {/* DIY Pricing */}
                            <div>
                              <h4 className="font-semibold text-blue-700 mb-2">DIY Pricing</h4>
                              <div className="space-y-1 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Landed Cost:</span>
                                  <span className="font-mono">{formatCurrency(product.landedCost || 0)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Target Margin:</span>
                                  <span className="font-mono">{formatPct(product.diyMargin)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Target Price:</span>
                                  <span className="font-mono font-medium">{formatCurrency(product.proposedDiyPrice || 0)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Actual Margin:</span>
                                  <span className="font-mono">
                                    {formatPct(PricingEngine.calculateMargin(product.proposedDiyPrice || 0, product.landedCost || 0))}
                                  </span>
                                </div>
                              </div>
                            </div>
                            
                            {/* Pro Pricing */}
                            <div>
                              <h4 className="font-semibold text-purple-700 mb-2">Pro Pricing</h4>
                              <div className="space-y-1 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Landed Cost:</span>
                                  <span className="font-mono">{formatCurrency(product.landedCost || 0)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Target Margin:</span>
                                  <span className="font-mono">{formatPct(product.proMargin)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Target Price:</span>
                                  <span className="font-mono font-medium">{formatCurrency(product.proposedProPrice || 0)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-gray-500">Actual Margin:</span>
                                  <span className="font-mono">
                                    {formatPct(PricingEngine.calculateMargin(product.proposedProPrice || 0, product.landedCost || 0))}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                          
                          {/* Vendor Info */}
                          <div className="mt-4 pt-4 border-t">
                            <span className="text-sm text-gray-500">Vendor: </span>
                            <span className="text-sm font-medium">{product.vendor}</span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        
        {filteredProducts.length === 0 && (
          <div className="py-12 text-center text-gray-500">
            No products found matching your filters
          </div>
        )}
      </div>

      {/* Formula Reference */}
      <div className="bg-gray-50 rounded-xl border p-4">
        <h3 className="font-semibold mb-3">Pricing Formula Reference</h3>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="font-medium text-gray-700">Landed Cost Calculation:</p>
            <code className="text-xs bg-white px-2 py-1 rounded block mt-1">
              (Last Cost × Base to Sale Unit) + (Shipping ÷ Qty per Load × Purchase to Sale Unit)
            </code>
          </div>
          <div>
            <p className="font-medium text-gray-700">Target Price Calculation:</p>
            <code className="text-xs bg-white px-2 py-1 rounded block mt-1">
              Landed Cost ÷ (1 - Margin%) → Round to nearest $0.50
            </code>
          </div>
        </div>
        <div className="mt-3 text-xs text-gray-500">
          <strong>Price Levels:</strong> DIY (1) & Online (5) use DIY margin | Pro (8) & Pro-Plus (2) use Pro margin
        </div>
      </div>
    </div>
  );
}