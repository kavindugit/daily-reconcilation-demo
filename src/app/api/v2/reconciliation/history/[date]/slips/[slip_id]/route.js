import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { deleteDemoFile } from '@/lib/files';
import { loadSessions, saveSession, getPendingMismatches, r2 } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(request, context) {
  try {
    await ensureDbReady();
    const { date, slip_id: slipId } = await context.params;
    const { searchParams } = new URL(request.url);
    const sbu = searchParams.get('sbu') || 'borella';

    const db = await loadSessions();
    const sessionIdx =
      sbu === 'spareparts'
        ? db.findIndex(
            (s) =>
              s.date === date &&
              s.sbu === sbu &&
              (s.uploaded_slips || []).some((sl) => sl.slip_id === slipId)
          )
        : db.findIndex((s) => s.date === date && (s.sbu || 'borella') === sbu);

    if (sessionIdx < 0) {
      return NextResponse.json(
        { detail: `Reconciliation session for date '${date}' and SBU '${sbu}' not found.` },
        { status: 404 }
      );
    }

    const primarySession = db[sessionIdx];
    const primarySlip = (primarySession.uploaded_slips || []).find((s) => s.slip_id === slipId);
    if (!primarySlip) {
      return NextResponse.json(
        { detail: `Slip '${slipId}' not found in this session.` },
        { status: 404 }
      );
    }

    const sessionsToUpdate = [[primarySession, slipId, primarySlip]];

    // If it's a transfer slip, also remove the matching counterpart slip on the linked date
    if (slipId.startsWith('transfer-out-') || slipId.startsWith('transfer-in-')) {
      const parts = slipId.split('-');
      if (parts.length >= 4) {
        const txId = parts[2];
        const method = parts.slice(3).join('-');
        const isOut = slipId.startsWith('transfer-out-');
        const linkedSlipId = isOut ? `transfer-in-${txId}-${method}` : `transfer-out-${txId}-${method}`;
        const linkedDate = String(primarySlip.account_no || '').replace(isOut ? 'To ' : 'From ', '').trim();
        const linkedSession = db.find((s) => s.date === linkedDate && (s.sbu || 'borella') === sbu);
        const linkedSlip = linkedSession?.uploaded_slips?.find((s) => s.slip_id === linkedSlipId);
        if (linkedSession && linkedSlip) {
          sessionsToUpdate.push([linkedSession, linkedSlipId, linkedSlip]);
        }
      }
    }

    const nowIso = new Date().toISOString();

    for (const [currentSession, currentSlipId, currentSlip] of sessionsToUpdate) {
      currentSession.uploaded_slips = (currentSession.uploaded_slips || []).filter(
        (s) => s.slip_id !== currentSlipId
      );

      if (currentSlip.url) {
        await deleteDemoFile(currentSlip.url);
      }

      // Purge from reconciliation_slips so re-uploads aren't blocked
      const delRes = await query(`DELETE FROM reconciliation_slips WHERE slip_id = $1`, [currentSlipId]);
      if (delRes.rowCount === 0 && (currentSlip.file_hash || currentSlip.reference_no)) {
        await query(
          `DELETE FROM reconciliation_slips
           WHERE ($1::text IS NOT NULL AND extracted_data->>'file_hash' = $1)
              OR ($2::text IS NOT NULL AND reference_no = $2)`,
          [currentSlip.file_hash || null, currentSlip.reference_no || null]
        );
      }

      const pm = String(currentSlip.payment_method || '').toLowerCase();
      const issues = currentSession.issues || [];
      const issue = issues.find((i) => String(i.payment_method || '').toLowerCase() === pm);

      const categorySum = currentSession.uploaded_slips
        .filter((s) => String(s.payment_method || '').toLowerCase() === pm)
        .reduce((sum, s) => {
          const amt = Number(s.extracted_amount || 0);
          return sum + (pm === 'cancel' ? amt / 2 : amt);
        }, 0);

      const expectedAmount = (currentSession.breakdown || []).reduce(
        (sum, inv) => sum + Number(inv.allocations?.[pm] || 0),
        0
      );
      const newVariance = r2(categorySum - expectedAmount);

      if (issue) {
        issue.verified_amount = r2(categorySum);
        issue.variance = newVariance;
        if (Math.abs(newVariance) > 0.01) {
          issue.status = 'UNRESOLVED';
          issue.resolved_at = null;
        } else {
          issue.status = 'RESOLVED';
          issue.variance = 0;
          issue.resolved_at = nowIso;
          issue.resolution_action = 'SURPLUS_REMOVAL';
          issue.resolution_note = issue.resolution_note
            ? issue.resolution_note.includes('Resolved via slip removal')
              ? issue.resolution_note
              : `${issue.resolution_note} | Resolved via slip removal`
            : 'Resolved via slip removal (surplus adjusted)';
        }
      } else if (Math.abs(newVariance) > 0.01) {
        if (!Array.isArray(currentSession.issues)) currentSession.issues = [];
        currentSession.issues.push({
          issue_id: `issue-${crypto.randomBytes(4).toString('hex')}`,
          payment_method: pm,
          expected_amount: r2(expectedAmount),
          verified_amount: r2(categorySum),
          variance: newVariance,
          status: 'UNRESOLVED',
          resolved_at: null,
          resolution_note: null,
          resolution_action: null,
        });
      }

      const verifiedOcrTotal = currentSession.uploaded_slips.reduce((sum, s) => {
        const m = String(s.payment_method || '').toLowerCase();
        const amt = Number(s.extracted_amount || 0);
        return sum + (m === 'cancel' ? amt / 2 : amt);
      }, 0);

      currentSession.totals.verified_ocr = r2(verifiedOcrTotal);
      currentSession.totals.variance = r2(
        verifiedOcrTotal - Number(currentSession.totals.declared_ledger || 0)
      );

      const allResolved = (currentSession.issues || []).every((i) => i.status !== 'UNRESOLVED');
      const isBalanced = Math.abs(currentSession.totals.variance || 0) <= 0.01;
      const pendingMismatches = await getPendingMismatches(
        currentSession.date,
        currentSession.sbu || 'borella'
      );

      if (allResolved && isBalanced && pendingMismatches === 0) {
        currentSession.status =
          (currentSession.issues || []).length > 0 ? 'SETTLED' : 'RECONCILED';
      } else {
        currentSession.status = 'DISCREPANCY';
      }
      currentSession.updated_at = nowIso;

      await saveSession(currentSession);
    }

    return NextResponse.json(primarySession);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
