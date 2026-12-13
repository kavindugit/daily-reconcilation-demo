import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { saveDemoFile, deleteDemoFile } from '@/lib/files';
import { extractInvoiceData } from '@/lib/ocr';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  try {
    await ensureDbReady();
    const formData = await request.formData();
    const files = formData.getAll('files').filter((f) => f && typeof f.arrayBuffer === 'function');

    if (files.length === 0) {
      return NextResponse.json({ detail: 'No files uploaded' }, { status: 400 });
    }

    const currentOcrTotal = parseFloat(formData.get('current_ocr_total') || '0') || 0;
    const paymentMethod = String(formData.get('payment_method') || 'Unknown');
    const sessionDate = String(formData.get('session_date') || '');
    const sbu = String(formData.get('sbu') || '');
    const uploaderBranch = formData.get('uploader_branch') ? String(formData.get('uploader_branch')) : null;

    let activeHashes = new Set();
    try {
      const parsed = JSON.parse(String(formData.get('existing_hashes') || '[]'));
      if (Array.isArray(parsed)) activeHashes = new Set(parsed);
    } catch {
      // ignore
    }

    let parsedDelayReasons = {};
    try {
      const parsed = JSON.parse(String(formData.get('delay_reasons') || '{}'));
      if (parsed && typeof parsed === 'object') parsedDelayReasons = parsed;
    } catch {
      // ignore
    }

    // Load recent slips (last 45 days) for content MD5 duplicate guard
    const recentRes = await query(
      `SELECT extracted_data FROM reconciliation_slips
       WHERE created_at >= NOW() - INTERVAL '45 days'`
    );
    const dbHashes = new Set();
    for (const row of recentRes.rows) {
      const h = row.extracted_data?.file_hash;
      if (h) dbHashes.add(h);
    }

    const results = [];
    let totalExtractedAmount = 0;

    for (const file of files) {
      const origName = file.name || 'slip.png';
      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        const fileHash = crypto.createHash('md5').update(buffer).digest('hex');

        if (activeHashes.has(fileHash) || dbHashes.has(fileHash)) {
          results.push({
            success: false,
            filename: origName,
            error: 'DUPLICATE_SLIP',
            message: 'Duplicate file content detected (slip already uploaded).',
          });
          continue;
        }
        activeHashes.add(fileHash);

        const uniqueFilename = `${crypto.randomUUID().slice(0, 8)}_${origName}`;
        const relPath = `reconciliation_slips/${uniqueFilename}`;
        const fileUrl = await saveDemoFile({
          path: relPath,
          data: buffer,
          temporary: true, // expires after 2 hours
        });

        const extractedData = await extractInvoiceData({
          buffer,
          filename: origName,
          paymentMethod,
          sbu,
        });

        const slipId = extractedData.slip_id || crypto.randomUUID();
        extractedData.slip_id = slipId;
        extractedData.file_path = relPath;
        extractedData.file_hash = fileHash;
        if (uploaderBranch) extractedData.uploader_branch = uploaderBranch;
        const delayReason = parsedDelayReasons[origName];
        if (delayReason) {
          extractedData.is_delayed = true;
          extractedData.delay_reason = String(delayReason).trim();
        }

        // Credit bill seal & signatures guard
        if (paymentMethod.trim().toLowerCase() === 'credit') {
          const hasSeal = Boolean(extractedData.has_credit_seal);
          const hasBm = Boolean(extractedData.has_branch_manager_signature);
          const hasTc = Boolean(extractedData.has_technical_consultant_signature);

          if (!hasSeal || !hasBm || !hasTc) {
            await deleteDemoFile(relPath);
            let rejectMsg = "Invalid Credit Bill: 'Technical Consultant' signature is required on the seal.";
            if (!hasSeal) rejectMsg = 'Invalid Credit Bill: Official credit/insurance seal is required.';
            else if (!hasBm && !hasTc)
              rejectMsg =
                "Invalid Credit Bill: Both 'Branch Manager' and 'Technical Consultant' signatures are required on the seal.";
            else if (!hasBm) rejectMsg = "Invalid Credit Bill: 'Branch Manager' signature is required on the seal.";

            results.push({
              success: false,
              filename: origName,
              error: 'CREDIT_SEAL_OR_SIGNATURE_MISSING',
              message: rejectMsg,
            });
            continue;
          }
        }

        // Handwriting fraud guard -> queue for auditor review
        if (extractedData.has_handwritten_critical_data) {
          const queueId = `hwq-${crypto.randomBytes(4).toString('hex')}`;
          const suspected = extractedData.handwritten_fields || [];
          await query(
            `INSERT INTO handwriting_review_queue
               (queue_id, slip_id, filename, file_path, file_url, file_hash, extracted_data, payment_method, sbu, session_date, suspected_fields, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11::jsonb, 'PENDING')`,
            [
              queueId,
              slipId,
              origName,
              relPath,
              fileUrl,
              fileHash,
              JSON.stringify(extractedData),
              paymentMethod.toLowerCase(),
              sbu || paymentMethod,
              sessionDate,
              JSON.stringify(suspected),
            ]
          );
          const fieldsStr = suspected.length ? suspected.join(', ') : 'critical fields';
          results.push({
            success: false,
            filename: origName,
            error: 'HANDWRITTEN_DATA_REJECTED',
            message: `Handwriting detected in: ${fieldsStr}. Sent to auditor for review.`,
          });
          continue;
        }

        // Digital manipulation fraud guard -> queue for auditor review
        if (extractedData.has_digital_manipulation) {
          const queueId = `dmq-${crypto.randomBytes(4).toString('hex')}`;
          const suspected = extractedData.manipulated_fields || [];
          const tagged = suspected.length
            ? suspected.map((f) => `[DIGITAL] ${f}`)
            : ['[DIGITAL] critical fields'];
          await query(
            `INSERT INTO handwriting_review_queue
               (queue_id, slip_id, filename, file_path, file_url, file_hash, extracted_data, payment_method, sbu, session_date, suspected_fields, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11::jsonb, 'PENDING')`,
            [
              queueId,
              slipId,
              origName,
              relPath,
              fileUrl,
              fileHash,
              JSON.stringify({ ...extractedData, fraud_type: 'DIGITAL_MANIPULATION' }),
              paymentMethod.toLowerCase(),
              sbu || paymentMethod,
              sessionDate,
              JSON.stringify(tagged),
            ]
          );
          const fieldsStr = suspected.length ? suspected.join(', ') : 'critical fields';
          results.push({
            success: false,
            filename: origName,
            error: 'DIGITALLY_MANIPULATED_REJECTED',
            message: `Digital manipulation detected in: ${fieldsStr}. Slip sent to auditor for review.`,
          });
          continue;
        }

        const refNo = extractedData.reference_no || null;
        let amtVal = 0;
        if (extractedData.amount != null) {
          const parsed = parseFloat(String(extractedData.amount).replace(/,/g, ''));
          if (!Number.isNaN(parsed)) {
            amtVal = parsed;
            totalExtractedAmount += amtVal;
          }
        }

        await query(
          `INSERT INTO reconciliation_slips (slip_id, reference_no, amount, extracted_data)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (slip_id) DO UPDATE SET extracted_data = EXCLUDED.extracted_data`,
          [slipId, refNo, amtVal, JSON.stringify(extractedData)]
        );

        results.push({
          success: true,
          filename: origName,
          url: fileUrl,
          file_path: relPath,
          extracted_data: extractedData,
          slip_id: slipId,
          amount: amtVal,
          ref_no: refNo,
        });
      } catch (err) {
        results.push({
          success: false,
          filename: origName,
          error: err.message,
          message: err.message,
        });
      }
    }

    const cntRes = await query(`SELECT COUNT(*)::int AS cnt FROM reconciliation_slips`);
    return NextResponse.json({
      results,
      overall_count_in_store: cntRes.rows[0]?.cnt || 0,
      new_ocr_total: currentOcrTotal + totalExtractedAmount,
      is_match: true,
      validation_message: null,
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
