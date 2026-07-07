import { NextResponse } from 'next/server';
import { processVendorDocument } from '@/lib/po-verification/agent-workflow';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const vendorName = (formData.get('vendorName') as string) || '';
    const autoCreate = formData.get('autoCreate') === 'true';

    if (!file) {
      return NextResponse.json({ success: false, error: 'No file provided' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const result = await processVendorDocument({
      fileBuffer: buffer,
      mediaType: file.type,
      fileName: file.name,
      vendorName,
      autoCreate,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    console.error('Process document error:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Processing failed' },
      { status: 500 }
    );
  }
}
