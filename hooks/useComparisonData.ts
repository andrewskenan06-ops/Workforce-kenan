'use client';
import { useState, useEffect, useCallback } from 'react';
import { ComparisonPeriod, getComparisonDateRange, calculateChange } from '@/lib/comparison';
import { getDateRange } from '@/lib/dateUtils';

interface UseComparisonDataOptions {
  endpoint: string;
  period: string;
  comparisonType: ComparisonPeriod | null;
  params?: Record<string, string>;
}

interface ComparisonData<T> {
  current: T[];
  previous: T[];
  isLoading: boolean;
  error: string | null;
  currentRange: { startDate: string; endDate: string };
  previousRange: { startDate: string; endDate: string } | null;
  refetch: () => void;
}

export function useComparisonData<T>({
  endpoint,
  period,
  comparisonType,
  params = {},
}: UseComparisonDataOptions): ComparisonData<T> {
  const [current, setCurrent] = useState<T[]>([]);
  const [previous, setPrevious] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { startDate, endDate } = getDateRange(period);
  const previousRange = comparisonType
    ? getComparisonDateRange(startDate, endDate, comparisonType)
    : null;

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const queryParams = new URLSearchParams({
        startDate,
        endDate,
        ...params,
      });

      const currentRes = await fetch(`${endpoint}?${queryParams}`);
      const currentJson = await currentRes.json();
      
      if (!currentJson.success) {
        throw new Error(currentJson.error || 'Failed to fetch current data');
      }
      setCurrent(currentJson.data);

      if (previousRange) {
        const prevParams = new URLSearchParams({
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
          ...params,
        });
        
        const prevRes = await fetch(`${endpoint}?${prevParams}`);
        const prevJson = await prevRes.json();
        
        if (prevJson.success) {
          setPrevious(prevJson.data);
        }
      } else {
        setPrevious([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  }, [endpoint, startDate, endDate, previousRange?.startDate, previousRange?.endDate, JSON.stringify(params)]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  return {
    current,
    previous,
    isLoading,
    error,
    currentRange: { startDate, endDate },
    previousRange,
    refetch: fetchData,
  };
}

export function mergeComparisonData<T extends Record<string, any>>(
  current: T[],
  previous: T[],
  keyField: keyof T,
  valueFields: (keyof T)[]
): Array<T & Record<string, any>> {
  const prevMap = new Map(previous.map(item => [item[keyField], item]));
  
  return current.map(item => {
    const prevItem = prevMap.get(item[keyField]);
    const merged: Record<string, any> = { ...item };
    
    valueFields.forEach(field => {
      merged[`prev_${String(field)}`] = prevItem?.[field] ?? null;
    });
    
    return merged as T & Record<string, any>;
  });
}

export function withComparison<T extends Record<string, any>>(
  item: T,
  currentKey: keyof T,
  previousKey: keyof T
) {
  const current = Number(item[currentKey]) || 0;
  const previous = Number(item[previousKey]) || 0;
  return {
    ...item,
    ...calculateChange(current, previous),
  };
}