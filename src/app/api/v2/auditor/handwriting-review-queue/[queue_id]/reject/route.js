import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { requireApprover } from '@/lib/auth';
import { deleteDemoFile } from '@/lib/files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, context) {
  const { user: approver, error } = await requireApprover(request);
  if (error) return error;

  try {
    await ensureDbReady();
    const { queue_id: queueId } = await context.params;
    const reviewedBy = approver.username;

    const res = await query(
      `SELECT * FROM handwriting_review_queue WHERE queue_id = $1 LIMIT 1`,
      [queueId]
    );
    if (res.rowCount === 0) {
      return NextResponse.json({ detail: `Queue item '${queueId}' not found.` }, { status: 404 });
    }
    const item = res.rows[0];
    if (item.status !== 'PENDING') {
      return NextResponse.json({ detail: `Item is already ${item.status}.` }, { status: 400 });
    }

    if (item.file_path || item.file_url) {
      await deleteDemoFile(item.file_path || item.file_url);
    }

    await query(
      `UPDATE handwriting_review_queue
       SET status = 'REJECTED', reviewed_at = NOW(), reviewed_by = $1
       WHERE queue_id = $2`,
      [reviewedBy, queueId]
    );

    return NextResponse.json({
      status: 'success',
      message: `Slip permanently rejected and deleted by '${reviewedBy}'.`,
      queue_id: queueId,
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
