import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { requireUser, SURPLUS_TRANSFER_ROLES, displayName } from '@/lib/auth';
import {
  loadSessions,
  saveSession,
  getPendingMismatches,
  resolveBranchFromText,
  matchesBranchAuditor,
  r2,
} from '@/lib/reconciliation';
import { generateTransferReceipt } from '@/lib/receipt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function findSessionIndex(db, dateStr, sbu, auditorId, username) {
  if (auditorId) {
    return db.findIndex(
      (s) => s.date === dateStr && (s.sbu || 'harbour') === sbu && s.auditor_id === auditorId
    );
  }
  if (sbu === 'spareparts' && username) {
    const branch = resolveBranchFromText(username);
    if (branch) {
      return db.findIndex(
        (s) => s.date === dateStr && s.sbu === sbu && matchesBranchAuditor(branch, s.auditor_id)
      );
    }
    return db.findIndex((s) => s.date === dateStr && s.sbu === sbu);
  }
  return db.findIndex((s) => s.date === dateStr && (s.sbu || 'harbour') === sbu);
}

export async function POST(request, context) {
  const { user: currentUser, error } = await requireUser(request);
  if (error) return error;

  if (!SURPLUS_TRANSFER_ROLES.includes(currentUser.role)) {
    return NextResponse.json(
      { detail: 'Only accountants are authorized to transfer surplus funds.' },
      { status: 403 }
    );
  }

  try {
    await ensureDbReady();
    const { date: senderDate } = await context.params;
    const { searchParams } = new URL(request.url);
    const sbu = searchParams.get('sbu') || 'harbour';
    const auditorId = searchParams.get('auditor_id') || null;
    const payload = await request.json();

    const receiverDate = payload?.receiver_date;
    const transfers = Array.isArray(payload?.transfers) ? payload.transfers : [];

    if (transfers.length === 0) {
      return NextResponse.json({ detail: 'No transfers provided.' }, { status: 400 });
    }
    for (const t of transfers) {
      if (!(Number(t.amount) > 0)) {
        return NextResponse.json({ detail: 'Amount must be greater than 0.' }, { status: 400 });
      }
    }

    const db = await loadSessions();
    const senderIdx = findSessionIndex(db, senderDate, sbu, auditorId, currentUser.username);
    if (senderIdx < 0) {
      return NextResponse.json(
        { detail: `Sender session '${senderDate}' and SBU '${sbu}' not found.` },
        { status: 404 }
      );
    }
    const receiverIdx = findSessionIndex(db, receiverDate, sbu, auditorId, currentUser.username);
    if (receiverIdx < 0) {
      return NextResponse.json(
        { detail: `Receiver session '${receiverDate}' and SBU '${sbu}' not found.` },
        { status: 404 }
      );
    }

    const senderSession = db[senderIdx];
    const receiverSession = db[receiverIdx];

    // Validate surplus on sender
    for (const t of transfers) {
      const method = String(t.payment_method || '').toLowerCase();
      const amount = Number(t.amount);
      const senderIssue = (senderSession.issues || []).find((i) => i.payment_method === method);
      if (!senderIssue || Number(senderIssue.variance || 0) < amount) {
        return NextResponse.json(
          { detail: `Insufficient surplus for ${method} on ${senderDate}.` },
          { status: 400 }
        );
      }
    }

    const txId = `tx-${crypto.randomBytes(4).toString('hex')}`;
    const transfersForPdf = transfers.map((t) => ({
      method: String(t.payment_method || '').toLowerCase(),
      amount: Number(t.amount),
    }));

    const senderReceipt = await generateTransferReceipt(txId, senderDate, receiverDate, transfersForPdf, true, {
      temporary: true,
    });
    const receiverReceipt = await generateTransferReceipt(txId, senderDate, receiverDate, transfersForPdf, false, {
      temporary: true,
    });

    const nowIso = new Date().toISOString();
    const performed = {
      performed_by: currentUser.username,
      performed_by_name: displayName(currentUser),
      performed_at: nowIso,
    };

    for (const t of transfers) {
      const method = String(t.payment_method || '').toLowerCase();
      const amount = Number(t.amount);

      // Sender OUT
      if (!Array.isArray(senderSession.uploaded_slips)) senderSession.uploaded_slips = [];
      senderSession.uploaded_slips.push({
        slip_id: `transfer-out-${txId}-${method}`,
        filename: senderReceipt.filename,
        payment_method: method,
        extracted_amount: -amount,
        uploaded_at: nowIso,
        url: senderReceipt.url,
        account_no: `To ${receiverDate}`,
        vehicle_no: null,
        ...performed,
      });

      const senderIssue = (senderSession.issues || []).find((i) => i.payment_method === method);
      if (senderIssue) {
        senderIssue.variance = r2(senderIssue.variance - amount);
        senderIssue.verified_amount = r2(senderIssue.verified_amount - amount);
        if (Math.abs(senderIssue.variance) < 0.01) {
          senderIssue.variance = 0;
          senderIssue.status = 'RESOLVED';
          senderIssue.resolved_at = nowIso;
          senderIssue.resolution_action = 'TRANSFERRED_OUT';
        }
      }
      if (senderSession.totals) {
        senderSession.totals.verified_ocr = r2((senderSession.totals.verified_ocr || 0) - amount);
        senderSession.totals.variance = r2((senderSession.totals.variance || 0) - amount);
      }

      // Receiver IN
      if (!Array.isArray(receiverSession.uploaded_slips)) receiverSession.uploaded_slips = [];
      receiverSession.uploaded_slips.push({
        slip_id: `transfer-in-${txId}-${method}`,
        filename: receiverReceipt.filename,
        payment_method: method,
        extracted_amount: amount,
        uploaded_at: nowIso,
        url: receiverReceipt.url,
        account_no: `From ${senderDate}`,
        vehicle_no: null,
        ...performed,
      });

      const receiverIssue = (receiverSession.issues || []).find((i) => i.payment_method === method);
      if (receiverIssue) {
        receiverIssue.variance = r2(receiverIssue.variance + amount);
        receiverIssue.verified_amount = r2(receiverIssue.verified_amount + amount);
        if (Math.abs(receiverIssue.variance) < 0.01) {
          receiverIssue.variance = 0;
          receiverIssue.status = 'RESOLVED';
          receiverIssue.resolved_at = nowIso;
          receiverIssue.resolution_action = 'TRANSFERRED_IN';
        }
      } else {
        if (!Array.isArray(receiverSession.issues)) receiverSession.issues = [];
        receiverSession.issues.push({
          issue_id: `issue-${crypto.randomBytes(4).toString('hex')}`,
          payment_method: method,
          expected_amount: 0,
          verified_amount: amount,
          variance: amount,
          status: 'UNRESOLVED',
          resolved_at: null,
          resolution_note: null,
          resolution_action: null,
        });
      }
      if (receiverSession.totals) {
        receiverSession.totals.verified_ocr = r2((receiverSession.totals.verified_ocr || 0) + amount);
        receiverSession.totals.variance = r2((receiverSession.totals.variance || 0) + amount);
      }
    }

    for (const sSess of [senderSession, receiverSession]) {
      const hasUnresolved = (sSess.issues || []).some((i) => i.status === 'UNRESOLVED');
      const isBalanced = Math.abs(sSess.totals?.variance || 0) <= 0.01;
      const pendingMismatches = await getPendingMismatches(sSess.date, sSess.sbu || 'harbour');
      if (hasUnresolved || pendingMismatches > 0 || !isBalanced) {
        sSess.status = 'DISCREPANCY';
      } else if (sSess.status === 'DISCREPANCY') {
        sSess.status = 'SETTLED';
      }
      sSess.updated_at = nowIso;
    }

    for (const [obj, direction] of [
      [senderSession, 'OUT'],
      [receiverSession, 'IN'],
    ]) {
      if (!Array.isArray(obj.transfers)) obj.transfers = [];
      obj.transfers.push({
        transaction_id: txId,
        direction,
        from_date: senderDate,
        to_date: receiverDate,
        sbu,
        items: transfersForPdf,
        ...performed,
      });
    }

    await saveSession(senderSession);
    await saveSession(receiverSession);

    return NextResponse.json({
      status: 'success',
      transaction_id: txId,
      sender_session: senderSession,
      ...performed,
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
