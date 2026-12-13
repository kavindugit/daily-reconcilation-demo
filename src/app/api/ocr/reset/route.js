import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    await ensureDbReady();
    await query(`DELETE FROM reconciliation_slips`);
    return NextResponse.json({ status: 'success', message: 'OCR database cleared successfully.' });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
