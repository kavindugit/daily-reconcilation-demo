import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    await ensureDbReady();
    const { searchParams } = new URL(request.url);
    const status = (searchParams.get('status') || 'PENDING').toUpperCase();

    const res =
      status && status !== 'ALL'
        ? await query(
            `SELECT * FROM handwriting_review_queue WHERE status = $1 ORDER BY created_at DESC`,
            [status]
          )
        : await query(`SELECT * FROM handwriting_review_queue ORDER BY created_at DESC`);

    return NextResponse.json(
      res.rows.map((item) => ({
        queue_id: item.queue_id,
        slip_id: item.slip_id,
        filename: item.filename,
        file_url: item.file_url,
        payment_method: item.payment_method,
        sbu: item.sbu,
        session_date: item.session_date,
        suspected_fields: item.suspected_fields || [],
        extracted_data: item.extracted_data || {},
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
