import { NextResponse } from 'next/server';
import { extractInvoiceData } from '@/lib/ocr';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const paymentMethod = formData.get('payment_method') ? String(formData.get('payment_method')) : null;
    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ detail: 'No file uploaded' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const extracted = await extractInvoiceData({
      buffer,
      filename: file.name || 'slip.png',
      paymentMethod,
    });
    return NextResponse.json({
      success: true,
      filename: file.name || 'slip.png',
      payment_method: paymentMethod,
      extracted_data: extracted,
    });
  } catch (err) {
    return NextResponse.json({ detail: `OCR extraction failed: ${err.message}` }, { status: 500 });
  }
}
