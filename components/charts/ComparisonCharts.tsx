'use client';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  ComposedChart, Line, Cell, ReferenceLine
} from 'recharts';

interface ComparisonBarProps {
  data: Array<{
    name: string;
    current: number;
    previous: number;
    [key: string]: any;
  }>;
  currentLabel?: string;
  previousLabel?: string;
  height?: number;
  formatValue?: (value: number) => string;
}

export function ComparisonBarChart({
  data,
  currentLabel = 'Current Period',
  previousLabel = 'Previous Period',
  height = 300,
  formatValue = (v) => v.toLocaleString(),
}: ComparisonBarProps) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
        <XAxis dataKey="name" tick={{ fontSize: 12 }} />
        <YAxis tickFormatter={formatValue} tick={{ fontSize: 12 }} />
        <Tooltip formatter={(value: number) => formatValue(value)} />
        <Legend />
        <Bar dataKey="previous" name={previousLabel} fill="#94a3b8" radius={[4, 4, 0, 0]} />
        <Bar dataKey="current" name={currentLabel} fill="#3b82f6" radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

interface VarianceChartProps {
  data: Array<{
    name: string;
    variance: number;
    variancePercent: number;
    [key: string]: any;
  }>;
  height?: number;
  formatValue?: (value: number) => string;
}

export function VarianceChart({
  data,
  height = 300,
  formatValue = (v) => v.toLocaleString(),
}: VarianceChartProps) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 20, right: 30, left: 100, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
        <XAxis type="number" tickFormatter={formatValue} tick={{ fontSize: 12 }} />
        <YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={90} />
        <Tooltip 
          formatter={(value: number, name: string) => [formatValue(value), name === 'variance' ? 'Variance' : name]}
          labelFormatter={(label) => label}
        />
        <ReferenceLine x={0} stroke="#666" />
        <Bar dataKey="variance" name="Variance" radius={[0, 4, 4, 0]}>
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={entry.variance >= 0 ? '#22c55e' : '#ef4444'} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

interface TrendComparisonProps {
  data: Array<{
    period: string;
    current: number;
    previous: number;
    [key: string]: any;
  }>;
  currentLabel?: string;
  previousLabel?: string;
  height?: number;
  formatValue?: (value: number) => string;
}

export function TrendComparisonChart({
  data,
  currentLabel = 'Current',
  previousLabel = 'Previous',
  height = 300,
  formatValue = (v) => v.toLocaleString(),
}: TrendComparisonProps) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
        <XAxis dataKey="period" tick={{ fontSize: 12 }} />
        <YAxis tickFormatter={formatValue} tick={{ fontSize: 12 }} />
        <Tooltip formatter={(value: number) => formatValue(value)} />
        <Legend />
        <Bar dataKey="previous" name={previousLabel} fill="#e2e8f0" radius={[4, 4, 0, 0]} />
        <Line type="monotone" dataKey="current" name={currentLabel} stroke="#3b82f6" strokeWidth={2} dot={{ fill: '#3b82f6' }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

interface ChangeIndicatorProps {
  value: number;
  previousValue: number;
  format?: 'currency' | 'percent' | 'number';
  size?: 'sm' | 'md' | 'lg';
  showAbsolute?: boolean;
}

export function ChangeIndicator({
  value,
  previousValue,
  format = 'number',
  size = 'md',
  showAbsolute = true,
}: ChangeIndicatorProps) {
  const change = value - previousValue;
  const changePercent = previousValue !== 0 ? (change / Math.abs(previousValue)) * 100 : 0;
  
  const formatVal = (v: number) => {
    switch (format) {
      case 'currency': return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(v);
      case 'percent': return `${v.toFixed(1)}%`;
      default: return v.toLocaleString();
    }
  };

  const sizeClasses = {
    sm: 'text-xs',
    md: 'text-sm',
    lg: 'text-base',
  };

  const isPositive = change > 0;
  const isNegative = change < 0;

  return (
    <div className={`flex items-center gap-2 ${sizeClasses[size]}`}>
      <span className="font-semibold">{formatVal(value)}</span>
      <span className={`flex items-center gap-1 ${isPositive ? 'text-green-600' : isNegative ? 'text-red-600' : 'text-gray-400'}`}>
        {isPositive && '↑'}
        {isNegative && '↓'}
        {!isPositive && !isNegative && '−'}
        {showAbsolute && <span>{formatVal(Math.abs(change))}</span>}
        <span>({changePercent >= 0 ? '+' : ''}{changePercent.toFixed(1)}%)</span>
      </span>
    </div>
  );
}