import { NextResponse } from 'next/server';
import { scanDocument } from '@/lib/po-verification/ocr-scanner';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const vendorName = (formData.get('vendorName') as string) || '';

    if (!file) {
      return NextResponse.json({ success: false, error: 'No file provided' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const extracted = await scanDocument(buffer, file.type, file.name, vendorName);

    return NextResponse.json({ success: true, extracted });
  } catch (err) {
    console.error('PO scan error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Scan failed' },
      { status: 500 }
    );
  }
}
