'use client';

import {
  LineChart as RechartsLineChart,
  Line,
  BarChart as RechartsBarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
} from 'recharts';

// Brand colors
const COLORS = {
  blue: '#0082CA',
  green: '#00CE7C',
  navy: '#023F62',
  orange: '#F59E0B',
  red: '#EF4444',
  purple: '#8B5CF6',
};

const CHART_COLORS = [
  COLORS.blue,
  COLORS.green,
  COLORS.navy,
  COLORS.orange,
  COLORS.purple,
  COLORS.red,
];

interface ChartProps {
  data: any[];
  height?: number;
  className?: string;
}

interface LineChartProps extends ChartProps {
  xKey: string;
  lines: { key: string; name: string; color?: string }[];
  formatY?: (value: number) => string;
}

export function LineChartComponent({
  data,
  xKey,
  lines,
  height = 300,
  formatY,
  className,
}: LineChartProps) {
  return (
    <div className={className} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsLineChart data={data} margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
          <XAxis 
            dataKey={xKey} 
            tick={{ fontSize: 12 }}
            tickLine={false}
          />
          <YAxis 
            tick={{ fontSize: 12 }}
            tickLine={false}
            tickFormatter={formatY}
          />
          <Tooltip 
            formatter={(value: number) => formatY ? formatY(value) : value}
            contentStyle={{ 
              borderRadius: '8px', 
              border: '1px solid #E5E7EB',
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
            }}
          />
          <Legend />
          {lines.map((line, index) => (
            <Line
              key={line.key}
              type="monotone"
              dataKey={line.key}
              name={line.name}
              stroke={line.color || CHART_COLORS[index % CHART_COLORS.length]}
              strokeWidth={2}
              dot={{ r: 4 }}
              activeDot={{ r: 6 }}
            />
          ))}
        </RechartsLineChart>
      </ResponsiveContainer>
    </div>
  );
}

interface BarChartProps extends ChartProps {
  xKey: string;
  bars: { key: string; name: string; color?: string }[];
  formatY?: (value: number) => string;
  stacked?: boolean;
  horizontal?: boolean;
}

export function BarChartComponent({
  data,
  xKey,
  bars,
  height = 300,
  formatY,
  stacked = false,
  horizontal = false,
  className,
}: BarChartProps) {
  return (
    <div className={className} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsBarChart 
          data={data} 
          layout={horizontal ? 'vertical' : 'horizontal'}
          margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
          {horizontal ? (
            <>
              <XAxis type="number" tickFormatter={formatY} tick={{ fontSize: 12 }} />
              <YAxis type="category" dataKey={xKey} tick={{ fontSize: 12 }} width={100} />
            </>
          ) : (
            <>
              <XAxis dataKey={xKey} tick={{ fontSize: 12 }} tickLine={false} />
              <YAxis tickFormatter={formatY} tick={{ fontSize: 12 }} tickLine={false} />
            </>
          )}
          <Tooltip 
            formatter={(value: number) => formatY ? formatY(value) : value}
            contentStyle={{ 
              borderRadius: '8px', 
              border: '1px solid #E5E7EB',
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
            }}
          />
          <Legend />
          {bars.map((bar, index) => (
            <Bar
              key={bar.key}
              dataKey={bar.key}
              name={bar.name}
              fill={bar.color || CHART_COLORS[index % CHART_COLORS.length]}
              stackId={stacked ? 'stack' : undefined}
              radius={[4, 4, 0, 0]}
            />
          ))}
        </RechartsBarChart>
      </ResponsiveContainer>
    </div>
  );
}

interface PieChartProps extends ChartProps {
  dataKey: string;
  nameKey: string;
  showLabel?: boolean;
  innerRadius?: number;
}

export function PieChartComponent({
  data,
  dataKey,
  nameKey,
  height = 300,
  showLabel = true,
  innerRadius = 0,
  className,
}: PieChartProps) {
  return (
    <div className={className} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsPieChart>
          <Pie
            data={data}
            dataKey={dataKey}
            nameKey={nameKey}
            cx="50%"
            cy="50%"
            innerRadius={innerRadius}
            outerRadius="80%"
            label={showLabel ? ({ name, percent }) => 
              `${name}: ${(percent * 100).toFixed(0)}%` : false}
            labelLine={showLabel}
          >
            {data.map((_, index) => (
              <Cell 
                key={`cell-${index}`} 
                fill={CHART_COLORS[index % CHART_COLORS.length]} 
              />
            ))}
          </Pie>
          <Tooltip 
            contentStyle={{ 
              borderRadius: '8px', 
              border: '1px solid #E5E7EB',
              boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
            }}
          />
          <Legend />
        </RechartsPieChart>
      </ResponsiveContainer>
    </div>
  );
}

// Progress bar for showing margin targets
interface ProgressBarProps {
  value: number;
  target?: number;
  label?: string;
  showValue?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export function ProgressBar({
  value,
  target,
  label,
  showValue = true,
  size = 'md',
}: ProgressBarProps) {
  const sizeStyles = {
    sm: 'h-2',
    md: 'h-3',
    lg: 'h-4',
  };

  const getColor = () => {
    if (!target) return 'bg-cls-blue';
    if (value >= target) return 'bg-cls-green';
    if (value >= target * 0.8) return 'bg-amber-400';
    return 'bg-red-400';
  };

  return (
    <div className="w-full">
      {label && (
        <div className="flex justify-between mb-1">
          <span className="text-sm text-gray-600">{label}</span>
          {showValue && (
            <span className="text-sm font-medium text-cls-navy">
              {value.toFixed(1)}%
              {target && <span className="text-gray-400 ml-1">/ {target}%</span>}
            </span>
          )}
        </div>
      )}
      <div className={`relative w-full bg-gray-200 rounded-full ${sizeStyles[size]}`}>
        <div
          className={`${getColor()} rounded-full ${sizeStyles[size]} transition-all duration-500`}
          style={{ width: `${Math.min(value, 100)}%` }}
        />
        {target && (
          <div
            className="absolute top-0 h-full w-0.5 bg-cls-navy opacity-50"
            style={{ left: `${target}%` }}
          />
        )}
      </div>
    </div>
  );
}
