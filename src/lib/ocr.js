import crypto from 'crypto';
import OpenAI from 'openai';
import { ALLOWED_ACCOUNTS, getAllAllowedAccountsList } from './accounts';

const PRIMARY_MODEL = (process.env.SALES_OCR_PRIMARY_MODEL || 'gpt-6-luna').trim();
const FALLBACK_MODEL = (process.env.SALES_OCR_FALLBACK_MODEL || 'gpt-6-sol').trim();

let _openaiClient = null;

function getOpenAIClient() {
  if (!_openaiClient) {
    const apiKey = (process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) {
      throw new Error(
        'OPENAI_API_KEY is not configured. Set it in .env.local or Vercel Environment Variables to use live OCR.'
      );
    }
    _openaiClient = new OpenAI({ apiKey, timeout: 55000 });
  }
  return _openaiClient;
}

function isReasoningModel(model) {
  const m = String(model || '').toLowerCase();
  return ['luna', 'sol', 'terra', 'astra', 'gpt-5.6', 'gpt-6', 'o1', 'o3', 'o4'].some((k) =>
    m.includes(k)
  );
}

function cleanStr(val) {
  if (val == null) return null;
  const s = String(val).trim();
  if (!s || ['null', 'none', 'n/a', '-'].includes(s.toLowerCase())) return null;
  return s;
}

export function normalizeSlipDate(rawDate) {
  if (rawDate == null) return null;
  const s = String(rawDate).trim();
  if (!s || ['null', 'none', 'n/a', '-'].includes(s.toLowerCase())) return null;

  // 1. YYYY-MM-DD or YYYY/MM/DD
  const ymd = s.match(/\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/);
  if (ymd) {
    const [, y, mo, d] = ymd.map(Number);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // 2. Sri Lanka day-first DD/MM/YYYY
  const dmy = s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (dmy) {
    const [, a, b, y] = dmy.map(Number);
    const [d, mo] = b <= 12 ? [a, b] : [b, a];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function normalizeLineItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const items = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const desc = cleanStr(it.description || it.name || it.item);
    const code = cleanStr(it.item_code || it.code);
    if (!desc && !code) continue;
    items.push({
      item_code: code,
      description: desc,
      qty: Number(it.qty ?? it.quantity ?? 1) || 0,
      unit_price: Number(it.unit_price ?? it.price ?? 0) || 0,
      amount: Number(it.amount ?? it.total ?? 0) || 0,
    });
  }
  return items.length ? items : null;
}

async function preprocessImageBuffer(buffer) {
  if ((process.env.PREPROCESS_ENABLED || 'true').toLowerCase() !== 'true') {
    return { buffer, mimeType: 'image/png' };
  }
  try {
    const sharp = (await import('sharp')).default;
    const img = sharp(buffer).rotate(); // auto EXIF orientation
    const meta = await img.metadata();
    const longest = Math.max(meta.width || 0, meta.height || 0);
    let pipeline = img;
    if (longest > 2048) {
      pipeline = pipeline.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true });
    }
    const out = await pipeline.png({ compressionLevel: 4 }).toBuffer();
    return { buffer: out, mimeType: 'image/png' };
  } catch (err) {
    console.warn('[ocr] sharp preprocess skipped, using original buffer:', err.message);
    return { buffer, mimeType: 'image/png' };
  }
}

function buildSystemPrompt(allAccounts) {
  return `You are a precise invoice parsing assistant AND a document fraud auditor. Extract the Date (normalize to YYYY-MM-DD; remember Sri Lankan bank slips print day-first DD/MM/YYYY such as 08/12/2026 = 2026-12-08, POS slips print YYYY/MM/DD, and invoices print YYYY-MM-DD), Amount (as a number), a Description (preserving any vehicle numbers, codes, or telephone numbers), the unique Reference_No (trace number, RRN, auth code, receipt number, transaction ID, REFNO, sequence number, invoice ID/number; null if absent), the Payment_Method ('cash', 'card', 'amex', 'credit', 'driver_commission', or 'cancel'), the Account_No (ALWAYS extract the printed destination/beneficiary bank account number, merchant account number, or merchant ID/MID — or terminal ID if it matches an authorized account in ${allAccounts}; never extract the sender's account number or handwritten account numbers), and the Vehicle_No (vehicle plate or driver code, e.g. WP NB-1234, CAB-8280; null if absent). ALSO extract category-specific fields (null if absent): 'remarks' (cash slips), 'terminal_id' & 'batch_no' (card/amex), 'invoice_no', 'invoice_id', 'customer_name', 'customer_phone', 'debtor_code', 'supervisor', 'po_ref', 'line_items' (array of {item_code, description, qty, unit_price, amount} for credit/sales invoices). For 'amount', extract the printed Total/Grand Total/Sale amount, or sum line items if no total is printed. FRAUD AUDIT PART 1 (PHYSICAL HANDWRITING): Set 'has_handwritten_critical_data' to true ONLY when a critical field value (Date, Amount, Reference_No, Account_No, Vehicle_No) is written or altered by hand instead of machine-printed. Do NOT flag teller ticks, stamps, or credit-approval signatures/notes on rubber stamps. Output 'handwritten_fields' array. FRAUD AUDIT PART 2 (DIGITAL MANIPULATION): Set 'has_digital_manipulation' to true ONLY when confident a critical field value was digitally pasted/overlaid onto a scanned real slip. Do NOT flag clean computer-generated demo/sample slips or normal compression. Output 'manipulated_fields' array. CREDIT BILL SEAL & SIGNATURE AUDIT: Set 'has_credit_seal' to true if an official Credit/Insurance approval stamp/box is present; set 'has_branch_manager_signature' to true if a signature stroke appears over 'Branch Manager'; set 'has_technical_consultant_signature' to true if a signature stroke appears over 'Technical Consultant'. Respond ONLY with valid JSON containing keys: date, amount, description, reference_no, payment_method, account_no, vehicle_no, remarks, terminal_id, batch_no, invoice_no, invoice_id, customer_name, customer_phone, debtor_code, supervisor, po_ref, line_items, has_handwritten_critical_data, handwritten_fields, has_digital_manipulation, manipulated_fields, has_credit_seal, has_branch_manager_signature, has_technical_consultant_signature.`;
}

async function callVisionModel(model, sysPrompt, contentItem, maxRetries = 2) {
  const client = getOpenAIClient();
  const reasoning = isReasoningModel(model);
  const maxTokens = reasoning ? 4000 : 2000;

  let lastErr;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const req = {
        model,
        messages: [
          { role: 'system', content: sysPrompt },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Extract the date, total amount, payment method, account/merchant ID, reference/batch/terminal IDs, invoice/customer/debtor/line items, and run the fraud and credit seal audit.',
              },
              contentItem,
            ],
          },
        ],
        response_format: { type: 'json_object' },
      };
      if (reasoning) {
        req.max_completion_tokens = maxTokens;
      } else {
        req.max_tokens = maxTokens;
        req.temperature = 0;
      }

      const resp = await client.chat.completions.create(req);
      const text = resp.choices?.[0]?.message?.content;
      if (!text || !text.trim()) {
        throw new Error(`Empty response from ${model}`);
      }
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries - 1) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

function normalizeOcrResponse(raw, allAccountsList, slipId, modelUsed, escalationReasons = []) {
  let extractedMethod = String(raw.payment_method || raw.Payment_Method || 'unknown').toLowerCase();
  if (extractedMethod.includes('debit')) extractedMethod = 'card';

  const rawDate = raw.date || raw.Date;
  const normalizedDate = normalizeSlipDate(rawDate);
  const terminalId = cleanStr(raw.terminal_id || raw.Terminal_ID || raw.tid);
  const batchNo = cleanStr(raw.batch_no || raw.Batch_No);
  const invoiceNo = cleanStr(raw.invoice_no || raw.Invoice_No);
  const invoiceId = cleanStr(raw.invoice_id || raw.Invoice_ID);
  const remarks = cleanStr(raw.remarks || raw.Remarks);
  const description = cleanStr(raw.description || raw.Description);
  const posRef = terminalId && batchNo ? `${terminalId}-${batchNo}` : null;

  const refNo = cleanStr(
    raw.reference_no ||
      raw.Reference_No ||
      raw.reference_number ||
      raw.transaction_id ||
      invoiceId ||
      invoiceNo ||
      posRef
  );

  let accountNo = cleanStr(
    raw.account_no ||
      raw.Account_No ||
      raw.account_number ||
      raw.destination_account_no ||
      raw.merchant_id
  );

  // Promote terminal_id to account_no if it matches an authorized branch MID/account
  const cleanAllowed = new Set(
    allAccountsList.map((a) => String(a).replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
  );
  const accClean = String(accountNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const tidClean = String(terminalId || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (tidClean && cleanAllowed.has(tidClean) && !cleanAllowed.has(accClean)) {
    accountNo = terminalId;
  }

  let vehicleNo = cleanStr(
    raw.vehicle_no || raw.Vehicle_No || raw.vehicle_number || raw.vehicle_reg
  );
  if ((!vehicleNo || vehicleNo.length < 4) && description) {
    const plate = description.match(/\b(?:[A-Z]{2}\s+)?[A-Z]{2,3}-\d{4}\b|\b\d{2,3}-\d{4}\b/);
    if (plate) vehicleNo = plate[0];
  }

  const rawAmt = raw.amount ?? raw.Amount;
  let amt = rawAmt;
  if (typeof rawAmt === 'string') {
    const parsed = parseFloat(rawAmt.replace(/,/g, ''));
    if (!Number.isNaN(parsed)) amt = parsed;
  }

  return {
    invoice_type: extractedMethod,
    date: normalizedDate || cleanStr(rawDate),
    slip_date: normalizedDate,
    amount: amt ?? null,
    description,
    remarks: remarks || description,
    reference_no: refNo,
    account_no: accountNo,
    vehicle_no: vehicleNo,
    terminal_id: terminalId,
    batch_no: batchNo,
    invoice_no: invoiceNo,
    invoice_id: invoiceId,
    customer_name: cleanStr(raw.customer_name || raw.Customer_Name),
    customer_phone: cleanStr(raw.customer_phone || raw.Customer_Phone),
    debtor_code: cleanStr(raw.debtor_code || raw.Debtor_Code),
    supervisor: cleanStr(raw.supervisor || raw.Supervisor || raw.manager_name),
    po_ref: cleanStr(raw.po_ref || raw.PO_Ref),
    line_items: normalizeLineItems(raw.line_items || raw.Line_Items),
    slip_id: slipId,
    has_handwritten_critical_data: Boolean(raw.has_handwritten_critical_data),
    handwritten_fields: Array.isArray(raw.handwritten_fields) ? raw.handwritten_fields : [],
    has_digital_manipulation: Boolean(raw.has_digital_manipulation),
    manipulated_fields: Array.isArray(raw.manipulated_fields) ? raw.manipulated_fields : [],
    has_credit_seal: Boolean(raw.has_credit_seal),
    has_branch_manager_signature: Boolean(raw.has_branch_manager_signature),
    has_technical_consultant_signature: Boolean(raw.has_technical_consultant_signature),
    ocr_model_used: modelUsed,
    ocr_escalation_reasons: escalationReasons,
  };
}

function getEscalationReasons(result, paymentMethod, sbu) {
  const reasons = [];
  if (result.amount == null || Number(result.amount) <= 0) reasons.push('missing_amount');
  const pm = String(paymentMethod || '').toLowerCase();
  if (['cash', 'card', 'amex'].includes(pm)) {
    const sbuCfg = ALLOWED_ACCOUNTS[String(sbu || 'harbour').toLowerCase()];
    if (sbuCfg?.[pm] && !result.account_no) reasons.push('missing_account_no');
  }
  if (pm === 'credit' && (!result.has_credit_seal || !result.has_branch_manager_signature || !result.has_technical_consultant_signature)) {
    reasons.push('credit_seal_second_opinion');
  }
  if (result.has_handwritten_critical_data || result.has_digital_manipulation) {
    reasons.push('fraud_second_opinion');
  }
  return reasons;
}

/**
 * Extract slip fields from an uploaded Buffer + filename using OpenAI Vision.
 */
export async function extractInvoiceData({ buffer, filename, paymentMethod = null, sbu = null }) {
  const lower = String(filename || '').toLowerCase();
  let contentItem;

  if (lower.endsWith('.pdf')) {
    const b64 = buffer.toString('base64');
    contentItem = {
      type: 'file',
      file: {
        filename: filename || 'document.pdf',
        file_data: `data:application/pdf;base64,${b64}`,
      },
    };
  } else {
    const { buffer: procBuf, mimeType } = await preprocessImageBuffer(buffer);
    const b64 = procBuf.toString('base64');
    contentItem = {
      type: 'image_url',
      image_url: {
        url: `data:${mimeType};base64,${b64}`,
        detail: 'high',
      },
    };
  }

  const allAccountsList = getAllAllowedAccountsList();
  const sysPrompt = buildSystemPrompt(allAccountsList.join(', '));
  const slipId = crypto.randomUUID();
  const canEscalate = Boolean(FALLBACK_MODEL && FALLBACK_MODEL !== PRIMARY_MODEL);

  let stage1 = null;
  let reasons = [];

  try {
    const raw1 = await callVisionModel(PRIMARY_MODEL, sysPrompt, contentItem);
    stage1 = normalizeOcrResponse(raw1, allAccountsList, slipId, PRIMARY_MODEL);
    reasons = getEscalationReasons(stage1, paymentMethod, sbu);
    if (reasons.length === 0 || !canEscalate) {
      return stage1;
    }
  } catch (err) {
    if (!canEscalate) {
      throw new Error(`OCR extraction failed (${PRIMARY_MODEL}): ${err.message}`);
    }
    reasons = [`primary_error:${err.name || 'Error'}`];
  }

  try {
    const raw2 = await callVisionModel(FALLBACK_MODEL, sysPrompt, contentItem);
    return normalizeOcrResponse(raw2, allAccountsList, slipId, FALLBACK_MODEL, reasons);
  } catch (err2) {
    if (stage1) {
      stage1.ocr_escalation_reasons = [...reasons, `fallback_failed:${err2.name || 'Error'}`];
      return stage1;
    }
    // Safety net: if custom/preview models are unavailable on this OpenAI key, try gpt-4o-mini
    if (!['gpt-4o-mini', 'gpt-4o'].includes(PRIMARY_MODEL) && !['gpt-4o-mini', 'gpt-4o'].includes(FALLBACK_MODEL)) {
      try {
        const raw3 = await callVisionModel('gpt-4o-mini', sysPrompt, contentItem);
        return normalizeOcrResponse(raw3, allAccountsList, slipId, 'gpt-4o-mini', [
          ...reasons,
          `fallback_error:${err2.name || 'Error'}`,
        ]);
      } catch (err3) {
        throw new Error(
          `OCR extraction failed (${PRIMARY_MODEL}, ${FALLBACK_MODEL}, gpt-4o-mini): ${err3.message}`
        );
      }
    }
    throw new Error(`OCR extraction failed (${PRIMARY_MODEL} & ${FALLBACK_MODEL}): ${err2.message}`);
  }
}
