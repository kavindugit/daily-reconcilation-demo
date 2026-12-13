import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import {
  loadSessions,
  saveSession,
  enrichSlipsFromReconDb,
  getManagerBranch,
  resolveBranchFromText,
  STRUCTURED_SLIP_FIELDS,
  r2,
} from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await ensureDbReady();
    const payload = await request.json();

    const targetSbu = payload.sbu || 'borella';
    const isDraft = Boolean(payload.is_draft);
    const isHistoryEdit = Boolean(payload.is_history_edit);
    const submissionStatus = payload.submission_status || 'PENDING';
    let breakdown = Array.isArray(payload.breakdown) ? [...payload.breakdown] : [];
    let uploadedSlips = Array.isArray(payload.uploaded_slips) ? [...payload.uploaded_slips] : [];

    const db = await loadSessions();

    let submittingBranch = 'all';
    if (targetSbu === 'spareparts') {
      submittingBranch = resolveBranchFromText(payload.auditor_id) || 'all';
      if (submittingBranch === 'all') {
        for (const inv of breakdown) {
          const mb = getManagerBranch(inv.manager_name);
          if (mb) {
            submittingBranch = mb;
            break;
          }
        }
      }
    }

    // Filter spareparts payload to the submitting branch
    if (targetSbu === 'spareparts' && submittingBranch !== 'all') {
      const filteredBreakdown = breakdown.filter(
        (inv) => getManagerBranch(inv.manager_name) === submittingBranch
      );
      const filteredIds = new Set(filteredBreakdown.map((i) => i.invoice_id));
      const filteredSlips = uploadedSlips.filter((slip) => {
        const uploader = String(slip.uploader_sbu || '').toLowerCase();
        if (uploader && (uploader === submittingBranch || uploader.includes(submittingBranch))) {
          return true;
        }
        if (slip.invoice_id && filteredIds.has(slip.invoice_id)) {
          return true;
        }
        return false;
      });
      breakdown = filteredBreakdown;
      uploadedSlips = filteredSlips;
    }

    // Enforce 2-slip max per canceled invoice
    const cancelByInv = new Map();
    for (const slip of uploadedSlips) {
      if (String(slip.payment_method || '').toLowerCase() === 'cancel' && slip.invoice_id) {
        if (!cancelByInv.has(slip.invoice_id)) cancelByInv.set(slip.invoice_id, []);
        cancelByInv.get(slip.invoice_id).push(slip);
      }
    }
    for (const [invId, cSlips] of cancelByInv.entries()) {
      if (cSlips.length > 2) {
        return NextResponse.json(
          { detail: `Cannot upload more than 2 slips for canceled invoice ${invId}` },
          { status: 400 }
        );
      }
    }

    // 1. Expected revenue
    const expectedRevenue = breakdown.reduce((sum, inv) => sum + Number(inv.total_amount || 0), 0);

    // 2. Declared ledger
    const declared = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0 };
    for (const inv of breakdown) {
      const a = inv.allocations || {};
      declared.cash += Number(a.cash || 0);
      declared.card += Number(a.card || 0);
      declared.amex += Number(a.amex || 0);
      declared.credit += Number(a.credit || 0);
      declared.driver_commission += Number(a.driver_commission || 0);
    }
    const declaredTotal = Object.values(declared).reduce((a, b) => a + b, 0);

    // 3. Verified OCR totals
    const verified = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0 };
    for (const slip of uploadedSlips) {
      const m = String(slip.payment_method || '').toLowerCase();
      if (m in verified) {
        verified[m] += Number(slip.extracted_amount || 0);
      }
    }
    const verifiedTotal = Object.values(verified).reduce((a, b) => a + b, 0);

    // 4. Discrepancies
    let issues = [];
    const cancelInvIds = new Set();
    for (const inv of breakdown) {
      if (Number(inv.allocations?.cancel || 0) > 0) cancelInvIds.add(inv.invoice_id);
    }
    for (const slip of uploadedSlips) {
      if (slip.invoice_id && String(slip.payment_method || '').toLowerCase() === 'cancel') {
        cancelInvIds.add(slip.invoice_id);
      }
    }

    for (const m of ['cash', 'card', 'amex', 'credit', 'driver_commission']) {
      const variance = verified[m] - declared[m];
      if ((declared[m] > 0 || verified[m] > 0) && Math.abs(variance) > 0.01) {
        const displayMethod =
          targetSbu === 'spareparts' && submittingBranch !== 'all' ? `${m} - ${submittingBranch}` : m;
        issues.push({
          issue_id: `issue-${crypto.randomBytes(4).toString('hex')}`,
          payment_method: displayMethod,
          expected_amount: r2(declared[m]),
          verified_amount: r2(verified[m]),
          variance: r2(variance),
          status: 'UNRESOLVED',
          resolved_at: null,
          resolution_note: null,
          resolution_action: null,
        });
      }
    }

    for (const invId of Array.from(cancelInvIds).sort()) {
      const inv = breakdown.find((i) => i.invoice_id === invId);
      const declaredCancel = Number(inv?.allocations?.cancel || 0);
      const cSlips = uploadedSlips.filter(
        (s) => String(s.payment_method || '').toLowerCase() === 'cancel' && s.invoice_id === invId
      );

      if (declaredCancel > 0 || cSlips.length > 0) {
        let cancelMismatchNote = null;
        if (cSlips.length !== 2) {
          cancelMismatchNote = `Expected exactly 2 evidence slips, found ${cSlips.length}.`;
        } else {
          const [s1, s2] = cSlips;
          if (Math.abs(Number(s1.extracted_amount || 0) - Number(s2.extracted_amount || 0)) > 0.01) {
            cancelMismatchNote = `Amount mismatch: ${s1.extracted_amount} vs ${s2.extracted_amount}.`;
          } else if (String(s1.date || '').trim() !== String(s2.date || '').trim()) {
            cancelMismatchNote = `Date mismatch: Document 1 shows ${s1.date || 'Missing'} but Document 2 shows ${s2.date || 'Missing'}.`;
          } else if (String(s1.vehicle_no || '').trim() !== String(s2.vehicle_no || '').trim()) {
            cancelMismatchNote = `Vehicle mismatch: ${s1.vehicle_no} vs ${s2.vehicle_no}.`;
          } else {
            const ref1 = String(s1.reference_no || '').trim();
            const ref2 = String(s2.reference_no || '').trim();
            if (ref1 !== invId && ref2 !== invId) {
              cancelMismatchNote = `Neither slip contains the invoice reference ${invId}.`;
            }
          }
        }

        const expectedVal = r2(declaredCancel);
        const verifiedVal = cSlips.length > 0 ? expectedVal : 0;
        const displayCancel =
          targetSbu === 'spareparts' && submittingBranch !== 'all'
            ? `Cancel - ${invId} (${submittingBranch})`
            : `Cancel - ${invId}`;

        if (cSlips.length === 0 && declaredCancel > 0) {
          issues.push({
            issue_id: `issue-${crypto.randomBytes(4).toString('hex')}`,
            payment_method: displayCancel,
            expected_amount: expectedVal,
            verified_amount: verifiedVal,
            variance: r2(verifiedVal - expectedVal),
            status: 'UNRESOLVED',
            resolved_at: null,
            resolution_note: 'Missing evidence slips for cancellation.',
            resolution_action: null,
          });
        } else if (cancelMismatchNote && !isDraft) {
          const branchVal =
            targetSbu === 'spareparts' && submittingBranch !== 'all' ? submittingBranch : null;
          const existing = await query(
            `SELECT id FROM cancel_mismatch_queue
             WHERE session_date = $1 AND sbu = $2 AND invoice_id = $3 AND status = 'PENDING'
             LIMIT 1`,
            [payload.date, targetSbu, invId]
          );
          if (existing.rowCount > 0) {
            await query(
              `UPDATE cancel_mismatch_queue
               SET mismatch_note = $1, uploaded_slips = $2::jsonb, branch = COALESCE($3, branch)
               WHERE id = $4`,
              [cancelMismatchNote, JSON.stringify(cSlips), branchVal, existing.rows[0].id]
            );
          } else {
            await query(
              `INSERT INTO cancel_mismatch_queue
                 (queue_id, session_date, sbu, branch, invoice_id, mismatch_note, uploaded_slips, status)
               VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'PENDING')`,
              [
                `cmq-${crypto.randomBytes(4).toString('hex')}`,
                payload.date,
                targetSbu,
                branchVal,
                invId,
                cancelMismatchNote,
                JSON.stringify(cSlips),
              ]
            );
          }
        }
      }
    }

    let status;
    if (isDraft) {
      status = 'DRAFT';
      issues = [];
    } else {
      status = issues.length > 0 ? 'DISCREPANCY' : 'RECONCILED';
    }

    // Locate existing session for downgrade protection & merge
    const sessionIdx = db.findIndex((s) => {
      if (s.date !== payload.date || (s.sbu || 'borella') !== targetSbu) return false;
      if (targetSbu === 'spareparts' && submittingBranch !== 'all') {
        return String(s.auditor_id || '').toLowerCase().includes(submittingBranch);
      }
      return true;
    });

    if (sessionIdx >= 0) {
      const existingStatus = db[sessionIdx].status;
      if (['RECONCILED', 'DISCREPANCY', 'SETTLED'].includes(existingStatus)) {
        if (isDraft || submissionStatus === 'PENDING') {
          return NextResponse.json(
            { detail: 'Cannot overwrite a finalized session with a draft' },
            { status: 400 }
          );
        }
      }
    }

    const nowIso = new Date().toISOString();
    const prevSession = sessionIdx >= 0 ? db[sessionIdx] : null;
    const finalSubmittedBranches = [...(prevSession?.submitted_branches || [])];
    if (
      targetSbu === 'spareparts' &&
      !isDraft &&
      submissionStatus === 'SUBMITTED' &&
      submittingBranch !== 'all' &&
      !finalSubmittedBranches.includes(submittingBranch)
    ) {
      finalSubmittedBranches.push(submittingBranch);
    }

    const sessionData = {
      date: payload.date,
      sbu: targetSbu,
      status,
      submission_status: submissionStatus,
      submitted_branches: finalSubmittedBranches,
      created_at: prevSession?.created_at || nowIso,
      updated_at: nowIso,
      auditor_id: prevSession?.auditor_id || payload.auditor_id || 'STATION-082',
      totals: {
        expected_revenue: r2(expectedRevenue),
        declared_ledger: r2(declaredTotal),
        verified_ocr: r2(verifiedTotal),
        variance: r2(verifiedTotal - declaredTotal),
      },
      breakdown: breakdown.map((inv) => ({
        invoice_id: inv.invoice_id,
        customer: inv.customer || 'Unknown',
        total_amount: r2(inv.total_amount),
        manager_name: inv.manager_name ?? null,
        allocations: {
          cash: r2(inv.allocations?.cash),
          card: r2(inv.allocations?.card),
          amex: r2(inv.allocations?.amex),
          credit: r2(inv.allocations?.credit),
          cancel: r2(inv.allocations?.cancel),
          driver_commission: r2(inv.allocations?.driver_commission),
        },
      })),
      uploaded_slips: uploadedSlips.map((slip) => ({
        slip_id: slip.slip_id,
        filename: slip.filename,
        payment_method: slip.payment_method,
        extracted_amount: r2(slip.extracted_amount),
        uploaded_at: slip.uploaded_at || nowIso,
        url: slip.url ?? null,
        account_no: slip.account_no ?? null,
        vehicle_no: slip.vehicle_no ?? null,
        reference_no: slip.reference_no ?? null,
        file_hash: slip.file_hash ?? null,
        invoice_id: slip.invoice_id ?? null,
        uploader_sbu: slip.uploader_sbu ?? null,
        date: slip.date ?? null,
        slip_date: slip.slip_date ?? null,
        remarks: slip.remarks ?? null,
        description: slip.description ?? null,
        terminal_id: slip.terminal_id ?? null,
        batch_no: slip.batch_no ?? null,
        invoice_no: slip.invoice_no ?? null,
        customer_name: slip.customer_name ?? null,
        customer_phone: slip.customer_phone ?? null,
        debtor_code: slip.debtor_code ?? null,
        supervisor: slip.supervisor ?? null,
        po_ref: slip.po_ref ?? null,
        line_items: slip.line_items ?? null,
        is_delayed: Boolean(slip.is_delayed),
        delay_reason: slip.delay_reason ?? null,
      })),
      issues,
      spareparts_breakdown: [],
    };

    await enrichSlipsFromReconDb(sessionData.uploaded_slips);

    // Attach matching spareparts breakdown for borella / maradana
    if (targetSbu !== 'spareparts') {
      const spareSession = db.find((s) => s.date === payload.date && s.sbu === 'spareparts');
      if (spareSession) {
        for (const inv of spareSession.breakdown || []) {
          if (getManagerBranch(inv.manager_name) === targetSbu) {
            sessionData.spareparts_breakdown.push(inv);
          }
        }
      }
    }

    if (prevSession) {
      if (isHistoryEdit) {
        const newIds = new Set(sessionData.uploaded_slips.map((s) => s.slip_id));
        const preserved = (prevSession.uploaded_slips || []).filter((s) => !newIds.has(s.slip_id));
        sessionData.uploaded_slips = [...preserved, ...sessionData.uploaded_slips];
      }

      if (prevSession.transfers) sessionData.transfers = prevSession.transfers;

      const trackKeys = [
        'performed_by',
        'performed_by_name',
        'performed_at',
        'uploaded_by',
        'uploaded_by_name',
        'is_settlement',
        'is_auditor_accepted',
        ...STRUCTURED_SLIP_FIELDS,
      ];
      const prevSlipsMap = new Map((prevSession.uploaded_slips || []).map((s) => [s.slip_id, s]));
      for (const ns of sessionData.uploaded_slips) {
        const old = prevSlipsMap.get(ns.slip_id);
        if (old) {
          for (const k of trackKeys) {
            if (k in old && ns[k] == null) ns[k] = old[k];
          }
        }
      }
      const prevIssuesMap = new Map((prevSession.issues || []).map((i) => [i.payment_method, i]));
      for (const ni of sessionData.issues) {
        const oi = prevIssuesMap.get(ni.payment_method);
        if (oi?.settlement_log) ni.settlement_log = oi.settlement_log;
      }
    }

    await saveSession(sessionData);
    return NextResponse.json(sessionData);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
