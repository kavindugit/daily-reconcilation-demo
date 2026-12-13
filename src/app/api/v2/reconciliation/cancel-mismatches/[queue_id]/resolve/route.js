import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { requireApprover } from '@/lib/auth';
import { loadSessions, saveSession, getPendingMismatches } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, context) {
  const { user: approver, error } = await requireApprover(request);
  if (error) return error;

  try {
    await ensureDbReady();
    const { queue_id: queueId } = await context.params;
    const username = approver.username;

    const res = await query(
      `SELECT * FROM cancel_mismatch_queue WHERE queue_id = $1 LIMIT 1`,
      [queueId]
    );
    if (res.rowCount === 0) {
      return NextResponse.json({ detail: 'Mismatch not found' }, { status: 404 });
    }
    const mismatch = res.rows[0];

    await query(
      `UPDATE cancel_mismatch_queue
       SET status = 'REVIEWED', reviewed_at = NOW(), reviewed_by = $1
       WHERE queue_id = $2`,
      [username, queueId]
    );

    const db = await loadSessions();
    let sessionIdx = -1;
    if (mismatch.sbu === 'spareparts' && mismatch.branch && mismatch.branch !== 'all') {
      sessionIdx = db.findIndex(
        (s) =>
          s.date === mismatch.session_date &&
          s.sbu === 'spareparts' &&
          String(s.auditor_id || '').toLowerCase().includes(mismatch.branch)
      );
      if (sessionIdx < 0) {
        sessionIdx = db.findIndex(
          (s) => s.date === mismatch.session_date && (s.sbu || 'borella') === mismatch.sbu
        );
      }
    } else {
      sessionIdx = db.findIndex(
        (s) => s.date === mismatch.session_date && (s.sbu || 'borella') === mismatch.sbu
      );
    }

    if (sessionIdx >= 0) {
      const session = db[sessionIdx];
      const issues = session.issues || [];
      for (const issue of issues) {
        const pm = String(issue.payment_method || '').toLowerCase();
        if (pm.startsWith('cancel - ') && pm.includes(String(mismatch.invoice_id || '').toLowerCase())) {
          if (['VERIFIED', 'UNRESOLVED'].includes(issue.status)) {
            issue.status = 'RESOLVED';
            issue.resolution_action = 'ACCOUNTANT_REVIEWED';
            issue.resolved_at = new Date().toISOString();
          }
        }
      }

      const allResolved = issues.length === 0 || issues.every((i) => ['RESOLVED', 'VERIFIED'].includes(i.status));
      const pending = await getPendingMismatches(
        mismatch.session_date,
        mismatch.sbu,
        mismatch.sbu === 'spareparts' ? mismatch.branch : null
      );

      if (allResolved && pending === 0 && session.status === 'DISCREPANCY') {
        session.status = 'SETTLED';
        session.updated_at = new Date().toISOString();
      }
      await saveSession(session);
    }

    return NextResponse.json({ status: 'success', message: 'Marked as reviewed' });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
