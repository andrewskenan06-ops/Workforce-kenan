'use client';

// New Purchase Order page — thin wrapper around the shared editor.

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PoEditor } from '@/components/erp/PoEditor';

export default function NewPurchaseOrderPage() {
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <Link
          href="/admin/purchase-orders"
          className="text-sm text-gray-500 hover:text-gray-700 inline-flex items-center gap-1 mb-2"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to purchase orders
        </Link>
        <h1 className="text-2xl font-bold text-gray-900">New Purchase Order</h1>
      </div>
      <PoEditor mode="create" />
    </div>
  );
}
