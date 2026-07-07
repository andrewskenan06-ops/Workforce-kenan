'use client';
import { useState, useMemo } from 'react';
import { ChevronUp, ChevronDown, Download, Search, X, TrendingUp, TrendingDown, Minus } from 'lucide-react';

export interface Column<T> {
  key: keyof T | string;
  label: string;
  sortable?: boolean;
  format?: (value: any, row: T) => string | React.ReactNode;
  align?: 'left' | 'center' | 'right';
  width?: string;
  comparison?: keyof T; // Key for comparison value
  showChange?: boolean; // Show change column
}

export interface DataTableAdvancedProps<T> {
  data: T[];
  columns: Column<T>[];
  keyField: keyof T;
  title?: string;
  searchable?: boolean;
  searchKeys?: (keyof T)[];
  exportable?: boolean;
  pagination?: boolean;
  pageSize?: number;
  onRowClick?: (row: T) => void;
  emptyMessage?: string;
  className?: string;
  stickyHeader?: boolean;
  highlightRow?: (row: T) => 'success' | 'warning' | 'danger' | null;
}

export function DataTableAdvanced<T extends Record<string, any>>({
  data,
  columns,
  keyField,
  title,
  searchable = true,
  searchKeys,
  exportable = true,
  pagination = true,
  pageSize = 25,
  onRowClick,
  emptyMessage = 'No data available',
  className = '',
  stickyHeader = false,
  highlightRow,
}: DataTableAdvancedProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Filter data by search
  const filteredData = useMemo(() => {
    if (!search) return data;
    const keys = searchKeys || columns.map(c => c.key as keyof T);
    const lowerSearch = search.toLowerCase();
    return data.filter(row =>
      keys.some(key => {
        const val = row[key];
        return val != null && String(val).toLowerCase().includes(lowerSearch);
      })
    );
  }, [data, search, searchKeys, columns]);

  // Sort data
  const sortedData = useMemo(() => {
    if (!sortKey) return filteredData;
    return [...filteredData].sort((a, b) => {
      const aVal = a[sortKey];
      const bVal = b[sortKey];
      if (aVal == null) return 1;
      if (bVal == null) return -1;
      const cmp = typeof aVal === 'number' ? aVal - bVal : String(aVal).localeCompare(String(bVal));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filteredData, sortKey, sortDir]);

  // Paginate
  const totalPages = Math.ceil(sortedData.length / pageSize);
  const paginatedData = pagination
    ? sortedData.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : sortedData;

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const exportCSV = () => {
    const headers = columns.map(c => c.label).join(',');
    const rows = sortedData.map(row =>
      columns.map(col => {
        const val = row[col.key as keyof T];
        return `"${val != null ? String(val).replace(/"/g, '""') : ''}"`;
      }).join(',')
    );
    const csv = [headers, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title || 'export'}-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  const getChangeDisplay = (current: number, previous: number) => {
    if (previous === 0) return { icon: <Minus className="h-4 w-4" />, color: 'text-gray-400', text: 'N/A' };
    const change = ((current - previous) / Math.abs(previous)) * 100;
    if (change > 0.5) return { icon: <TrendingUp className="h-4 w-4" />, color: 'text-green-600', text: `+${change.toFixed(1)}%` };
    if (change < -0.5) return { icon: <TrendingDown className="h-4 w-4" />, color: 'text-red-600', text: `${change.toFixed(1)}%` };
    return { icon: <Minus className="h-4 w-4" />, color: 'text-gray-400', text: '0%' };
  };

  const getRowHighlight = (row: T) => {
    if (!highlightRow) return '';
    const highlight = highlightRow(row);
    switch (highlight) {
      case 'success': return 'bg-green-50';
      case 'warning': return 'bg-amber-50';
      case 'danger': return 'bg-red-50';
      default: return '';
    }
  };

  return (
    <div className={`bg-white rounded-lg shadow ${className}`}>
      {/* Header */}
      <div className="p-4 border-b border-gray-200">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          {title && <h3 className="text-lg font-semibold text-gray-900">{title}</h3>}
          <div className="flex items-center gap-3">
            {searchable && (
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={e => { setSearch(e.target.value); setCurrentPage(1); }}
                  placeholder="Search..."
                  className="pl-9 pr-8 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-64"
                />
                {search && (
                  <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
            {exportable && (
              <button
                onClick={exportCSV}
                className="flex items-center gap-2 px-3 py-2 text-sm text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors"
              >
                <Download className="h-4 w-4" />
                Export
              </button>
            )}
          </div>
        </div>
        {search && (
          <p className="text-sm text-gray-500 mt-2">
            Showing {filteredData.length} of {data.length} results for "{search}"
          </p>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className={`bg-gray-50 ${stickyHeader ? 'sticky top-0 z-10' : ''}`}>
            <tr>
              {columns.map(col => (
                <th
                  key={String(col.key)}
                  className={`px-4 py-3 text-xs font-medium text-gray-500 uppercase tracking-wider ${
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                  } ${col.sortable !== false ? 'cursor-pointer hover:bg-gray-100 select-none' : ''}`}
                  style={{ width: col.width }}
                  onClick={() => col.sortable !== false && handleSort(String(col.key))}
                >
                  <div className={`flex items-center gap-1 ${col.align === 'right' ? 'justify-end' : ''}`}>
                    {col.label}
                    {col.sortable !== false && sortKey === col.key && (
                      sortDir === 'asc' ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {paginatedData.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-8 text-center text-gray-500">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginatedData.map(row => (
                <tr
                  key={String(row[keyField])}
                  onClick={() => onRowClick?.(row)}
                  className={`${onRowClick ? 'cursor-pointer hover:bg-blue-50' : 'hover:bg-gray-50'} transition-colors ${getRowHighlight(row)}`}
                >
                  {columns.map(col => {
                    const val = row[col.key as keyof T];
                    const displayVal = col.format ? col.format(val, row) : val;
                    
                    // Handle comparison columns
                    if (col.showChange && col.comparison) {
                      const prevVal = row[col.comparison];
                      const { icon, color, text } = getChangeDisplay(Number(val), Number(prevVal));
                      return (
                        <td key={String(col.key)} className={`px-4 py-3 text-sm whitespace-nowrap ${col.align === 'right' ? 'text-right' : ''}`}>
                          <div className="flex items-center gap-2 justify-end">
                            <span>{displayVal}</span>
                            <span className={`flex items-center gap-1 text-xs ${color}`}>
                              {icon}
                              {text}
                            </span>
                          </div>
                        </td>
                      );
                    }
                    
                    return (
                      <td
                        key={String(col.key)}
                        className={`px-4 py-3 text-sm whitespace-nowrap ${
                          col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : ''
                        }`}
                      >
                        {displayVal}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pagination && totalPages > 1 && (
        <div className="px-4 py-3 border-t border-gray-200 flex items-center justify-between">
          <p className="text-sm text-gray-500">
            Showing {(currentPage - 1) * pageSize + 1} to {Math.min(currentPage * pageSize, sortedData.length)} of {sortedData.length}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-3 py-1 text-sm border rounded hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <span className="px-3 py-1 text-sm">
              Page {currentPage} of {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="px-3 py-1 text-sm border rounded hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}