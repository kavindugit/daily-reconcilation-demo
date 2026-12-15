import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { requireUser, displayName } from '@/lib/auth';
import { ALLOWED_ACCOUNTS, validateAccount } from '@/lib/accounts';
import { saveDemoFile, deleteDemoFile } from '@/lib/files';
import { extractInvoiceData } from '@/lib/ocr';
import {
  loadSessions,
  saveSession,
  getPendingMismatches,
  isPastDeadline,
  r2,
} from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request, context) {
  const { user: currentUser, error } = await requireUser(request);
  if (error) return error;

  try {
    await ensureDbReady();
    const { date } = await context.params;
    const { searchParams } = new URL(request.url);
    const reqSbu = searchParams.get('sbu') || 'harbour';

    const formData = await request.formData();
    const issueId = String(formData.get('issue_id') || '');
    const resolutionAction = String(formData.get('resolution_action') || '');
    const resolutionNote = String(formData.get('resolution_note') || '');
    const files = formData
      .getAll('files')
      .filter((f) => f && typeof f.arrayBuffer === 'function' && f.name);

    const db = await loadSessions();
    const sessionIdx =
      reqSbu === 'spareparts'
        ? db.findIndex(
            (s) =>
              s.date === date &&
              s.sbu === reqSbu &&
              (s.issues || []).some((iss) => iss.issue_id === issueId)
          )
        : db.findIndex((s) => s.date === date && (s.sbu || 'harbour') === reqSbu);

    if (sessionIdx < 0) {
      return NextResponse.json(
        { detail: `Reconciliation session for date '${date}' and SBU '${reqSbu}' not found.` },
        { status: 404 }
      );
    }

    const session = db[sessionIdx];
    const sbu = session.sbu || 'harbour';
    const issues = session.issues || [];
    const issue = issues.find((i) => i.issue_id === issueId);
    if (!issue) {
      return NextResponse.json(
        { detail: `Discrepancy issue '${issueId}' not found in this session.` },
        { status: 404 }
      );
    }
    if (issue.status === 'RESOLVED') {
      return NextResponse.json(
        { detail: 'This discrepancy issue has already been resolved.' },
        { status: 400 }
      );
    }

    if (issue.original_verified_amount === undefined) {
      issue.original_verified_amount = issue.verified_amount;
    }
    if (issue.original_variance === undefined) {
      issue.original_variance = issue.variance;
    }

    const adjustment = Number(issue.expected_amount || 0) - Number(issue.verified_amount || 0);
    const isCancelIssue = String(issue.payment_method || '').toLowerCase().startsWith('cancel');

    if (isCancelIssue && files.length !== 2) {
      return NextResponse.json(
        { detail: 'Must upload exactly 2 evidence slips to settle a cancel issue.' },
        { status: 400 }
      );
    }

    const settleNowIso = new Date().toISOString();
    const actor = { by: currentUser.username, by_name: displayName(currentUser) };
    const actorUpload = { uploaded_by: currentUser.username, uploaded_by_name: displayName(currentUser) };

    const uploadedDocs = [];
    const ocrResults = [];
    let totalOcrAmount = 0;

    // Preload existing hashes from reconciliation_slips
    const existingSlipsRes = await query(`SELECT extracted_data FROM reconciliation_slips`);
    const dbHashes = new Set();
    for (const row of existingSlipsRes.rows) {
      if (row.extracted_data?.file_hash) dbHashes.add(row.extracted_data.file_hash);
    }

    const issuePm = String(issue.payment_method || '');
    const normMethod = issuePm.includes(' - ')
      ? issuePm.split(' - ')[0].trim().toLowerCase()
      : issuePm.toLowerCase();

    for (const f of files) {
      const buffer = Buffer.from(await f.arrayBuffer());
      const fileHash = crypto.createHash('md5').update(buffer).digest('hex');

      const isDup =
        dbHashes.has(fileHash) ||
        (session.uploaded_slips || []).some((s) => s.file_hash === fileHash) ||
        ocrResults.some((r) => r.file_hash === fileHash);

      if (isDup) {
        return NextResponse.json(
          { detail: `Duplicate slip: The file '${f.name}' has already been uploaded in this session.` },
          { status: 400 }
        );
      }

      const uniqueName = `settle-${crypto.randomBytes(4).toString('hex')}_${f.name}`;
      const relPath = `reconciliation_settlements/${uniqueName}`;
      const fileUrl = await saveDemoFile({ path: relPath, data: buffer, temporary: true });

      let extractedData;
      try {
        extractedData = await extractInvoiceData({
          buffer,
          filename: f.name,
          paymentMethod: normMethod,
          sbu,
        });
      } catch (err) {
        await deleteDemoFile(relPath);
        return NextResponse.json(
          { detail: `OCR analysis failed for slip ${f.name}: ${err.message}` },
          { status: 400 }
        );
      }

      // Credit bill seal & signatures check
      if (normMethod === 'credit') {
        const hasSeal = Boolean(extractedData.has_credit_seal);
        const hasBm = Boolean(extractedData.has_branch_manager_signature);
        const hasTc = Boolean(extractedData.has_technical_consultant_signature);
        if (!hasSeal || !hasBm || !hasTc) {
          await deleteDemoFile(relPath);
          let msg = `Rejected (${f.name}): Invalid Credit Bill — 'Technical Consultant' signature is required on the seal.`;
          if (!hasSeal) msg = `Rejected (${f.name}): Invalid Credit Bill — Official credit/insurance seal is required.`;
          else if (!hasBm && !hasTc)
            msg = `Rejected (${f.name}): Invalid Credit Bill — Both 'Branch Manager' and 'Technical Consultant' signatures are required on the seal.`;
          else if (!hasBm)
            msg = `Rejected (${f.name}): Invalid Credit Bill — 'Branch Manager' signature is required on the seal.`;
          return NextResponse.json({ detail: msg }, { status: 400 });
        }
      }

      // Handwriting guard
      if (extractedData.has_handwritten_critical_data) {
        const queueId = `hwq-${crypto.randomBytes(4).toString('hex')}`;
        const suspected = extractedData.handwritten_fields || [];
        const isLate = isPastDeadline(date);
        const queuedExtracted = {
          ...extractedData,
          is_settlement: true,
          is_delayed: isLate,
          delay_reason: isLate ? resolutionNote.trim() : null,
          ...actorUpload,
        };
        await query(
          `INSERT INTO handwriting_review_queue
             (queue_id, slip_id, filename, file_path, file_url, file_hash, extracted_data, payment_method, sbu, session_date, suspected_fields, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11::jsonb, 'PENDING')`,
          [
            queueId,
            extractedData.slip_id || crypto.randomUUID(),
            f.name,
            relPath,
            fileUrl,
            fileHash,
            JSON.stringify(queuedExtracted),
            normMethod,
            sbu,
            date,
            JSON.stringify(suspected),
          ]
        );
        const fieldsStr = suspected.length ? suspected.join(', ') : 'critical fields';
        return NextResponse.json(
          {
            detail: `Handwriting detected in: ${fieldsStr}. Slip '${f.name}' has been sent to the auditor review queue.`,
          },
          { status: 400 }
        );
      }

      const refNo = extractedData.reference_no || null;
      if (refNo) {
        const refDup =
          (session.uploaded_slips || []).some((s) => s.reference_no === refNo || s.slip_id === refNo) ||
          ocrResults.some((r) => r.reference_no === refNo);
        if (refDup) {
          await deleteDemoFile(relPath);
          return NextResponse.json(
            {
              detail: `Duplicate slip: reference number '${refNo}' in '${f.name}' has already been uploaded.`,
            },
            { status: 400 }
          );
        }
      }

      const accNo = extractedData.account_no;
      if (ALLOWED_ACCOUNTS[sbu]?.[normMethod] && !validateAccount(sbu, normMethod, accNo)) {
        await deleteDemoFile(relPath);
        return NextResponse.json(
          { detail: `Account Mismatch: Slip '${f.name}' has invalid account '${accNo}'` },
          { status: 400 }
        );
      }

      let amtVal = 0;
      if (extractedData.amount != null) {
        const parsed = parseFloat(String(extractedData.amount).replace(/,/g, ''));
        if (!Number.isNaN(parsed)) amtVal = parsed;
      }
      if (!isCancelIssue) totalOcrAmount += amtVal;

      ocrResults.push({
        filename: f.name,
        url: fileUrl,
        extracted_amount: amtVal,
        slip_id: extractedData.slip_id,
        reference_no: refNo,
        account_no: extractedData.account_no ?? null,
        vehicle_no: extractedData.vehicle_no ?? null,
        date: extractedData.date ?? null,
        slip_date: extractedData.slip_date ?? null,
        remarks: extractedData.remarks ?? null,
        description: extractedData.description ?? null,
        terminal_id: extractedData.terminal_id ?? null,
        batch_no: extractedData.batch_no ?? null,
        invoice_no: extractedData.invoice_no ?? null,
        invoice_id: extractedData.invoice_id ?? null,
        customer_name: extractedData.customer_name ?? null,
        customer_phone: extractedData.customer_phone ?? null,
        debtor_code: extractedData.debtor_code ?? null,
        supervisor: extractedData.supervisor ?? null,
        po_ref: extractedData.po_ref ?? null,
        line_items: extractedData.line_items ?? null,
        file_hash: fileHash,
      });
    }

    if (!Array.isArray(session.uploaded_slips)) session.uploaded_slips = [];

    if (ocrResults.length > 0) {
      const isLate = isPastDeadline(date);
      const delayReason = isLate ? resolutionNote.trim() : null;
      const cancelInvId = isCancelIssue && issuePm.includes(' - ') ? issuePm.split(' - ')[1].trim() : null;

      for (const ocrRes of ocrResults) {
        uploadedDocs.push({
          filename: ocrRes.filename,
          url: ocrRes.url,
          uploaded_at: settleNowIso,
          ...actorUpload,
        });
        const recSlipId = ocrRes.slip_id || `settle-slip-${crypto.randomBytes(4).toString('hex')}`;
        const resolvedInvId = cancelInvId || ocrRes.invoice_id || ocrRes.reference_no;

        const slipRecord = {
          slip_id: recSlipId,
          filename: ocrRes.filename,
          payment_method: normMethod,
          extracted_amount: r2(ocrRes.extracted_amount),
          uploaded_at: settleNowIso,
          is_settlement: true,
          is_delayed: isLate,
          delay_reason: delayReason,
          url: ocrRes.url,
          reference_no: ocrRes.reference_no,
          account_no: ocrRes.account_no,
          vehicle_no: ocrRes.vehicle_no,
          file_hash: ocrRes.file_hash,
          invoice_id: resolvedInvId,
          date: ocrRes.date,
          slip_date: ocrRes.slip_date,
          remarks: ocrRes.remarks,
          description: ocrRes.description,
          terminal_id: ocrRes.terminal_id,
          batch_no: ocrRes.batch_no,
          invoice_no: ocrRes.invoice_no,
          customer_name: ocrRes.customer_name,
          customer_phone: ocrRes.customer_phone,
          debtor_code: ocrRes.debtor_code,
          supervisor: ocrRes.supervisor,
          po_ref: ocrRes.po_ref,
          line_items: ocrRes.line_items,
          ...actorUpload,
        };
        session.uploaded_slips.push(slipRecord);

        await query(
          `INSERT INTO reconciliation_slips (slip_id, reference_no, amount, extracted_data)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (slip_id) DO NOTHING`,
          [recSlipId, ocrRes.reference_no, r2(ocrRes.extracted_amount), JSON.stringify({ ...slipRecord, sbu })]
        );
      }

      if (isCancelIssue) {
        const invId = issuePm.includes(' - ') ? issuePm.split(' - ')[1].trim() : null;
        const [s1, s2] = ocrResults;
        let mismatchNote = null;
        if (Math.abs(s1.extracted_amount - s2.extracted_amount) > 0.01) {
          mismatchNote = `Amount mismatch: ${s1.extracted_amount} vs ${s2.extracted_amount}.`;
        } else if (String(s1.vehicle_no || '').trim() !== String(s2.vehicle_no || '').trim()) {
          mismatchNote = `Vehicle mismatch: ${s1.vehicle_no} vs ${s2.vehicle_no}.`;
        } else if (String(s1.reference_no || '').trim() !== invId && String(s2.reference_no || '').trim() !== invId) {
          mismatchNote = `Neither slip contains the invoice reference ${invId}.`;
        }
        issue.resolution_documents = [...(issue.resolution_documents || []), ...uploadedDocs];
        if (mismatchNote) {
          return NextResponse.json({ detail: `Cannot settle: ${mismatchNote}` }, { status: 400 });
        }
        issue.verified_amount = r2((s1.extracted_amount + s2.extracted_amount) / 2);
        issue.variance = r2(issue.verified_amount - issue.expected_amount);
        issue.status = 'VERIFIED';
        issue.resolved_at = settleNowIso;
        issue.resolution_note = 'Cancellation verified by Auditor.';
        issue.resolution_action = 'SYSTEM_VERIFIED';
      } else {
        issue.verified_amount = r2(Number(issue.verified_amount || 0) + totalOcrAmount);
        issue.variance = r2(issue.verified_amount - Number(issue.expected_amount || 0));
        if (Math.abs(issue.variance) <= 0.01) {
          issue.status = 'RESOLVED';
          issue.variance = 0;
          issue.verified_amount = issue.expected_amount;
          issue.resolved_at = settleNowIso;
          issue.resolution_note = resolutionNote;
          issue.resolution_action = resolutionAction;
          issue.resolution_documents = uploadedDocs;
          issue.resolved_by = currentUser.username;
          issue.resolved_by_name = displayName(currentUser);
        } else {
          issue.status = 'UNRESOLVED';
          issue.last_updated_by = currentUser.username;
          issue.last_updated_by_name = displayName(currentUser);
          issue.resolution_documents = [...(issue.resolution_documents || []), ...uploadedDocs];
          issue.resolution_note = issue.resolution_note
            ? `${issue.resolution_note} | Next Upload: ${resolutionNote}`
            : `Partial Upload: ${resolutionNote}`;
        }
      }
    } else if (files.length === 0) {
      // Manual adjustment journal without uploaded slips
      session.uploaded_slips.push({
        slip_id: `settle-virtual-${crypto.randomBytes(4).toString('hex')}`,
        filename: `Settlement_Journal_${issuePm.toUpperCase()}_${resolutionAction}.pdf`,
        payment_method: issuePm.toUpperCase(),
        extracted_amount: r2(adjustment),
        uploaded_at: settleNowIso,
        is_settlement: true,
        url: null,
        ...actorUpload,
      });
      issue.status = 'RESOLVED';
      issue.resolved_at = settleNowIso;
      issue.resolution_note = resolutionNote;
      issue.resolution_action = resolutionAction;
      issue.resolution_documents = [];
      issue.verified_amount = issue.expected_amount;
      issue.variance = 0;
      issue.resolved_by = currentUser.username;
      issue.resolved_by_name = displayName(currentUser);
    }

    if (!Array.isArray(issue.settlement_log)) issue.settlement_log = [];
    issue.settlement_log.push({
      ...actor,
      at: settleNowIso,
      action: resolutionAction,
      note: resolutionNote,
      files: ocrResults.map((o) => o.filename),
      amount_added: r2(files.length === 0 ? adjustment : totalOcrAmount),
      resulting_status: issue.status,
    });

    const verifiedTotal = session.uploaded_slips
      .filter((s) => String(s.payment_method || '').toLowerCase() !== 'cancel')
      .reduce((sum, s) => sum + Number(s.extracted_amount || 0), 0);

    session.totals.verified_ocr = r2(verifiedTotal);
    session.totals.variance = r2(verifiedTotal - Number(session.totals.declared_ledger || 0));

    const allResolved = issues.every((i) => ['RESOLVED', 'VERIFIED'].includes(i.status));
    const isBalanced = Math.abs(session.totals.variance || 0) <= 0.01;
    const pendingMismatches = await getPendingMismatches(session.date, sbu);

    if (allResolved && isBalanced && pendingMismatches === 0) {
      session.status = issues.length > 0 ? 'SETTLED' : 'RECONCILED';
    } else {
      session.status = 'DISCREPANCY';
    }
    session.updated_at = settleNowIso;

    await saveSession(session);
    return NextResponse.json(session);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
