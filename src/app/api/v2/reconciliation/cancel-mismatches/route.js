import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureDbReady();
    const res = await query(`SELECT * FROM cancel_mismatch_queue ORDER BY created_at DESC`);
    return NextResponse.json(
      res.rows.map((item) => ({
        queue_id: item.queue_id,
        session_date: item.session_date,
        sbu: item.sbu,
        branch: item.branch,
        invoice_id: item.invoice_id,
        mismatch_note: item.mismatch_note,
        uploaded_slips: item.uploaded_slips || [],
        status: item.status,
        created_at: item.created_at ? new Date(item.created_at).toISOString() : null,
        reviewed_at: item.reviewed_at ? new Date(item.reviewed_at).toISOString() : null,
        reviewed_by: item.reviewed_by,
      }))
    );
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
