import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { deleteDemoFile } from '@/lib/files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await ensureDbReady();
    const body = await request.json();
    const slipId = String(body?.slip_id || '').trim();
    if (!slipId) {
      return NextResponse.json({ status: 'error', message: 'Missing slip_id.' }, { status: 400 });
    }

    const res = await query(
      `SELECT slip_id, extracted_data FROM reconciliation_slips WHERE slip_id = $1 LIMIT 1`,
      [slipId]
    );
    if (res.rowCount === 0) {
      return NextResponse.json({ status: 'error', message: 'Slip not found.' });
    }

    const ext = res.rows[0].extracted_data || {};
    const filePath = ext.file_path || ext.url;
    if (filePath) {
      await deleteDemoFile(filePath);
    }

    await query(`DELETE FROM reconciliation_slips WHERE slip_id = $1`, [slipId]);
    return NextResponse.json({ status: 'success', message: 'Slip deleted successfully.' });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
