import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { requireApprover } from '@/lib/auth';
import { loadSessions, saveSession, r2 } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INTERNAL_EXTRACTED_KEYS = new Set([
  'file_path',
  'file_url',
  'amount',
  'invoice_type',
  'uploader_branch',
  'fraud_type',
  'has_handwritten_critical_data',
  'handwritten_fields',
  'has_digital_manipulation',
  'manipulated_fields',
  'has_credit_seal',
  'has_branch_manager_signature',
  'has_technical_consultant_signature',
  'ocr_model_used',
  'ocr_escalation_reasons',
]);

function buildAcceptedSlip(item, amtVal, nowIso) {
  const extracted = item.extracted_data && typeof item.extracted_data === 'object' ? item.extracted_data : {};
  const newSlip = {
    slip_id: item.slip_id,
    filename: item.filename,
    payment_method: item.payment_method,
    extracted_amount: r2(amtVal),
    uploaded_at: nowIso,
    url: item.file_url,
    account_no: extracted.account_no ?? null,
    vehicle_no: extracted.vehicle_no ?? null,
    reference_no: extracted.reference_no ?? null,
    file_hash: item.file_hash ?? null,
    date: extracted.date ?? null,
    invoice_id: extracted.invoice_id ?? null,
    uploader_sbu: extracted.uploader_sbu || extracted.uploader_branch || null,
    is_delayed: Boolean(extracted.is_delayed),
    delay_reason: extracted.delay_reason ?? null,
    is_auditor_accepted: true,
  };

  for (const [k, v] of Object.entries(extracted)) {
    if (INTERNAL_EXTRACTED_KEYS.has(k) || k in newSlip) continue;
    if (v != null) newSlip[k] = v;
  }
  return newSlip;
}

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

    const reconDb = await loadSessions();
    const candidates = [];
    reconDb.forEach((s, i) => {
      if (s.date === item.session_date && s.sbu === item.sbu) candidates.push(i);
    });

    let sessionIdx = -1;
    if (candidates.length > 0) {
      if (candidates.length === 1 || item.sbu !== 'spareparts') {
        sessionIdx = candidates[0];
      } else {
        const uploaderBranch = item.extracted_data?.uploader_branch;
        if (uploaderBranch) {
          sessionIdx = candidates.find((idx) =>
            String(reconDb[idx].auditor_id || '').toLowerCase().includes(uploaderBranch)
          ) ?? -1;
        }
        if (sessionIdx === -1) {
          const pm = String(item.payment_method || '').toLowerCase();
          sessionIdx =
            candidates.find((idx) =>
              (reconDb[idx].issues || []).some((iss) =>
                String(iss.payment_method || '').toLowerCase().startsWith(pm)
              )
            ) ??
            candidates.find((idx) =>
              (reconDb[idx].breakdown || []).some((inv) => Number(inv.allocations?.[pm] || 0) > 0)
            ) ??
            candidates[0];
        }
      }
    }

    const extracted = item.extracted_data || {};
    const rawAmt = extracted.amount ?? extracted.extracted_amount;
    let amtVal = 0;
    if (rawAmt != null) {
      const parsed = parseFloat(String(rawAmt).replace(/,/g, ''));
      if (!Number.isNaN(parsed)) amtVal = parsed;
    }

    const nowIso = new Date().toISOString();
    const newSlip = buildAcceptedSlip(item, amtVal, nowIso);
    let finalSessionStatus = 'SESSION_NOT_FOUND';

    if (sessionIdx >= 0) {
      const session = reconDb[sessionIdx];
      if (!Array.isArray(session.uploaded_slips)) session.uploaded_slips = [];
      session.uploaded_slips.push(newSlip);

      const pm = String(item.payment_method || '').toLowerCase();
      const issues = session.issues || [];

      const categorySum = session.uploaded_slips
        .filter((s) => String(s.payment_method || '').toLowerCase() === pm)
        .reduce((sum, s) => sum + Number(s.extracted_amount || 0), 0);

      const expectedAmount = (session.breakdown || []).reduce(
        (sum, inv) => sum + Number(inv.allocations?.[pm] || 0),
        0
      );
      const newVariance = r2(categorySum - expectedAmount);

      const issue = issues.find((iss) => {
        const m = String(iss.payment_method || '').toLowerCase();
        return m === pm || m.startsWith(`${pm} -`);
      });

      if (issue) {
        issue.verified_amount = r2(categorySum);
        issue.variance = newVariance;
        if (Math.abs(newVariance) <= 0.01) {
          issue.variance = 0;
          issue.status = 'RESOLVED';
          issue.resolved_at = nowIso;
          issue.resolution_action = 'AUDITOR_ACCEPTED_SLIP';
          issue.resolution_note = `Slip accepted by auditor '${reviewedBy}' after handwriting review.`;
        } else {
          issue.status = 'UNRESOLVED';
        }
      } else if (Math.abs(newVariance) > 0.01) {
        issues.push({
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
        session.issues = issues;
      }

      const verifiedOcrTotal = session.uploaded_slips
        .filter((s) => String(s.payment_method || '').toLowerCase() !== 'cancel')
        .reduce((sum, s) => sum + Number(s.extracted_amount || 0), 0);

      if (session.totals) {
        session.totals.verified_ocr = r2(verifiedOcrTotal);
        session.totals.variance = r2(verifiedOcrTotal - Number(session.totals.declared_ledger || 0));
      }

      const unresolved = (session.issues || []).filter((iss) => iss.status === 'UNRESOLVED');
      const overallVar = Math.abs(session.totals?.variance ?? 1);
      session.status = unresolved.length === 0 && overallVar <= 0.01 ? 'SETTLED' : 'DISCREPANCY';
      session.updated_at = nowIso;

      await saveSession(session);
      finalSessionStatus = session.status;
    }

    // Register in reconciliation_slips for duplicate protection
    await query(
      `INSERT INTO reconciliation_slips (slip_id, reference_no, amount, extracted_data)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (slip_id) DO NOTHING`,
      [
        item.slip_id,
        extracted.reference_no || null,
        r2(amtVal),
        JSON.stringify({
          ...extracted,
          file_url: item.file_url,
          file_hash: item.file_hash,
          sbu: item.sbu,
          payment_method: item.payment_method,
          is_auditor_accepted: true,
        }),
      ]
    );

    await query(
      `UPDATE handwriting_review_queue
       SET status = 'ACCEPTED', reviewed_at = NOW(), reviewed_by = $1
       WHERE queue_id = $2`,
      [reviewedBy, queueId]
    );

    return NextResponse.json({
      status: 'success',
      message: `Slip accepted. Injected into session ${item.session_date} (${item.sbu}).`,
      session_status: finalSessionStatus,
      slip_id: item.slip_id,
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
