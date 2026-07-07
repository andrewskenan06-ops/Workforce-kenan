// /api/reconciliation/update-transaction
//
// Inline-edit a previously-created NS transaction's expense line.
// Used when the user picked the wrong expense/liability account or
// forgot to tag a custom segment at create time.
//
// GET  ?ns_id=...&ns_type=check        → fetch current line values
// POST { ns_id, ns_type, line_index, line_updates: {account_id?, amount?, memo?, cseg1_id?, cseg5_id?} }
//
// ns_type: 'check' | 'credit_card_charge' | 'deposit' | 'vendor_bill'
import { NextRequest, NextResponse } from 'next/server';
import {
  getTransactionLines,
  updateTransactionLine,
  type EditableNsType,
} from '@/lib/po-verification/netsuite-client';

const EDITABLE_TYPES: EditableNsType[] = ['check', 'credit_card_charge', 'deposit', 'vendor_bill'];

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const ns_id = searchParams.get('ns_id') || '';
  const ns_type = (searchParams.get('ns_type') || '') as EditableNsType;

  if (!ns_id) return NextResponse.json({ success: false, error: 'ns_id required' }, { status: 400 });
  if (!EDITABLE_TYPES.includes(ns_type)) {
    return NextResponse.json({ success: false, error: `ns_type must be one of: ${EDITABLE_TYPES.join(', ')}` }, { status: 400 });
  }

  const result = await getTransactionLines({ ns_id, ns_type });
  return NextResponse.json(result, { status: result.success ? 200 : 500 });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { ns_id, ns_type, line_index, line_updates } = body || {};

    if (!ns_id) return NextResponse.json({ success: false, error: 'ns_id required' }, { status: 400 });
    if (!EDITABLE_TYPES.includes(ns_type)) {
      return NextResponse.json({ success: false, error: `ns_type must be one of: ${EDITABLE_TYPES.join(', ')}` }, { status: 400 });
    }
    if (line_index === undefined || line_index === null) {
      return NextResponse.json({ success: false, error: 'line_index required' }, { status: 400 });
    }
    if (!line_updates || typeof line_updates !== 'object') {
      return NextResponse.json({ success: false, error: 'line_updates object required' }, { status: 400 });
    }

    const result = await updateTransactionLine({ ns_id, ns_type, line_index, line_updates });
    return NextResponse.json(result, { status: result.success ? 200 : 500 });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : 'Unknown error',
    }, { status: 500 });
  }
}
