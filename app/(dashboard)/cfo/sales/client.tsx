'use client';

import { useSearchParams } from 'next/navigation';
import { SalesDashboard } from '@/components/modules/cfo/SalesDashboard';

export default function SalesClient() {
  const searchParams = useSearchParams();
  const period = searchParams.get('period') || 'ytd';
  
  return <SalesDashboard period={period} />;
}