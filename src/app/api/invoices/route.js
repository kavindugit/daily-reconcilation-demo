import { NextResponse } from 'next/server';
import { getDemoInvoices } from '@/lib/demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const date = (searchParams.get('date') || '').trim();
    const sbu = (searchParams.get('sbu') || 'harbour').trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ detail: 'Invalid date format. Use YYYY-MM-DD' }, { status: 400 });
    }

    const payload = await getDemoInvoices(sbu, date);
    if (!payload) {
      return NextResponse.json({ detail: 'No invoices found for this date' }, { status: 404 });
    }
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
