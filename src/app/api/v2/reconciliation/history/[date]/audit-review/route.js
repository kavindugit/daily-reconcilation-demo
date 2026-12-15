import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { requireAuditorOrAdmin } from '@/lib/auth';
import { saveDemoFile } from '@/lib/files';
import { loadSessions, saveSession } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request, context) {
  const { user: currentUser, error } = await requireAuditorOrAdmin(request);
  if (error) return error;

  try {
    await ensureDbReady();
    const { date } = await context.params;
    const { searchParams } = new URL(request.url);
    const sbu = searchParams.get('sbu') || 'harbour';

    const formData = await request.formData();
    const issueId = String(formData.get('issue_id') || '');
    const resolvedAmount = parseFloat(String(formData.get('resolved_amount') || '0')) || 0;
    const resolutionNote = String(formData.get('resolution_note') || '');
    const file = formData.get('file');

    const db = await loadSessions();
    const sessionIdx =
      sbu === 'spareparts'
        ? db.findIndex(
            (s) =>
              s.date === date &&
              s.sbu === sbu &&
              (s.issues || []).some((iss) => iss.issue_id === issueId)
          )
        : db.findIndex((s) => s.date === date && (s.sbu || 'harbour') === sbu);

    if (sessionIdx < 0) {
      return NextResponse.json({ detail: `Session for date '${date}' not found.` }, { status: 404 });
    }

    const session = db[sessionIdx];
    const issues = session.issues || [];
    const issue = issues.find((i) => i.issue_id === issueId);
    if (!issue) {
      return NextResponse.json(
        { detail: `Issue '${issueId}' not found in this session.` },
        { status: 404 }
      );
    }

    let fileUrl = null;
    if (file && typeof file.arrayBuffer === 'function' && file.name) {
      const buf = Buffer.from(await file.arrayBuffer());
      const uniqueName = `${crypto.randomBytes(4).toString('hex')}_${file.name}`;
      fileUrl = await saveDemoFile({
        path: `auditor_evidence/${sbu}/${date}/${uniqueName}`,
        data: buf,
        temporary: true,
      });
    }

    if (!Array.isArray(issue.reviews)) issue.reviews = [];
    const nowIso = new Date().toISOString();
    issue.reviews.push({
      review_id: `rev-${crypto.randomBytes(4).toString('hex')}`,
      resolved_amount: resolvedAmount,
      note: resolutionNote,
      file_url: fileUrl,
      auditor: currentUser.username,
      timestamp: nowIso,
    });

    const totalResolved = issue.reviews.reduce((sum, r) => sum + Number(r.resolved_amount || 0), 0);
    const variance = Math.abs(Number(issue.variance || 0));
    if (totalResolved >= variance - 0.01) {
      issue.status = 'RESOLVED';
      issue.resolved_at = nowIso;
      issue.resolution_action = 'AUDITOR_REVIEW';
    }

    const allResolved = issues.every((i) => ['RESOLVED', 'VERIFIED'].includes(i.status));
    session.status = allResolved && issues.length > 0 ? 'SETTLED' : 'DISCREPANCY';
    session.updated_at = nowIso;

    await saveSession(session);
    return NextResponse.json({ status: 'success', message: 'Issue verified manually.', session });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
