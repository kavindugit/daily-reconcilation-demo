import crypto from 'crypto';
import { query } from './db';

export const STRUCTURED_SLIP_FIELDS = [
  'date',
  'slip_date',
  'remarks',
  'description',
  'terminal_id',
  'batch_no',
  'invoice_no',
  'invoice_id',
  'customer_name',
  'customer_phone',
  'debtor_code',
  'supervisor',
  'po_ref',
  'line_items',
];

export function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function getManagerBranch(managerName) {
  if (!managerName) return null;
  const m = String(managerName).match(/\d+/);
  if (!m) return null;
  const num = parseInt(m[0], 10);
  if (num >= 1 && num <= 10) return 'borella';
  if (num >= 11 && num <= 20) return 'maradana';
  if (num >= 21 && num <= 30) return 'spareparts';
  return null;
}

export function resolveBranchFromText(text) {
  const s = String(text || '').toLowerCase();
  if (s.includes('borella')) return 'borella';
  if (s.includes('maradana')) return 'maradana';
  if (s.includes('panchikawatta') || s.includes('panchikawaththa')) return 'panchikawaththa';
  if (s.includes('spareparts')) return 'spareparts';
  return null;
}

export function matchesBranchAuditor(branch, auditorId) {
  const aud = String(auditorId || '').toLowerCase();
  if (!branch) return false;
  if (aud.includes(branch)) return true;
  if (branch === 'panchikawaththa' && aud.includes('panchikawatta')) return true;
  return false;
}

export function sessionDbKey(record) {
  const date = record.date;
  const sbu = record.sbu || 'borella';
  if (sbu === 'spareparts') {
    const submitted = Array.isArray(record.submitted_branches) ? record.submitted_branches : [];
    let branch = 'all';
    if (submitted.includes('borella')) branch = 'borella';
    else if (submitted.includes('maradana')) branch = 'maradana';
    else if (submitted.includes('panchikawaththa') || submitted.includes('panchikawatta'))
      branch = 'panchikawaththa';
    else if (submitted.includes('spareparts')) branch = 'spareparts';
    else {
      branch = resolveBranchFromText(record.auditor_id) || 'all';
    }
    return `spareparts_${branch}_${date}`;
  }
  return `${sbu}_${date}`;
}

export async function loadSessions() {
  const res = await query(`SELECT session_data FROM sales_reconciliation_sessions`);
  return res.rows.map((r) => r.session_data).filter(Boolean);
}

export async function saveSession(record) {
  if (!record || !record.date) return;
  const date = record.date;
  const sbu = record.sbu || 'borella';
  const dbKey = sessionDbKey(record);

  const existing = await query(
    `SELECT id FROM sales_reconciliation_sessions WHERE date = $1 LIMIT 1`,
    [dbKey]
  );

  if (existing.rowCount === 0) {
    // Deduplicate fallback/legacy rows just like the Python backend
    if (sbu === 'spareparts') {
      const fallbackKey = `spareparts_all_${date}`;
      if (dbKey !== fallbackKey) {
        await query(`DELETE FROM sales_reconciliation_sessions WHERE date = $1`, [fallbackKey]);
      }
    } else {
      await query(`DELETE FROM sales_reconciliation_sessions WHERE date = $1`, [date]);
    }

    await query(
      `INSERT INTO sales_reconciliation_sessions (id, date, session_data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (date) DO UPDATE SET session_data = EXCLUDED.session_data`,
      [crypto.randomUUID(), dbKey, JSON.stringify(record)]
    );
  } else {
    await query(
      `UPDATE sales_reconciliation_sessions SET session_data = $1::jsonb WHERE date = $2`,
      [JSON.stringify(record), dbKey]
    );
  }
}

export async function saveSessions(records) {
  for (const rec of records) {
    await saveSession(rec);
  }
}

export async function getPendingMismatches(sessionDate, sbu, branch = null) {
  try {
    if (sbu === 'spareparts' && branch && branch !== 'all') {
      const res = await query(
        `SELECT COUNT(*)::int AS cnt FROM cancel_mismatch_queue
         WHERE session_date = $1 AND sbu = $2 AND branch = $3 AND status = 'PENDING'`,
        [sessionDate, sbu, branch]
      );
      return res.rows[0]?.cnt || 0;
    }
    const res = await query(
      `SELECT COUNT(*)::int AS cnt FROM cancel_mismatch_queue
       WHERE session_date = $1 AND sbu = $2 AND status = 'PENDING'`,
      [sessionDate, sbu]
    );
    return res.rows[0]?.cnt || 0;
  } catch {
    return 0;
  }
}

export async function enrichSlipsFromReconDb(slips) {
  const slipIds = slips.map((s) => s.slip_id).filter(Boolean);
  if (slipIds.length === 0) return;
  try {
    const res = await query(
      `SELECT slip_id, extracted_data FROM reconciliation_slips WHERE slip_id = ANY($1::text[])`,
      [slipIds]
    );
    const byId = new Map();
    for (const row of res.rows) {
      if (row.extracted_data && typeof row.extracted_data === 'object') {
        byId.set(row.slip_id, row.extracted_data);
      }
    }
    for (const slip of slips) {
      const ext = byId.get(slip.slip_id);
      if (!ext) continue;
      for (const field of STRUCTURED_SLIP_FIELDS) {
        if (slip[field] == null && ext[field] != null) {
          slip[field] = ext[field];
        }
      }
    }
  } catch (err) {
    console.warn('Could not enrich slips from reconciliation_slips:', err.message);
  }
}

/**
 * Returns true if current Sri Lanka time (UTC+05:30) is past 11:00 AM on the day AFTER sessionDateStr.
 */
export function isPastDeadline(sessionDateStr) {
  try {
    const parts = String(sessionDateStr || '')
      .trim()
      .split('-')
      .map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return false;
    // 11:00 AM Colombo (UTC+05:30) = 05:30 UTC on the next calendar day
    const deadlineUtc = Date.UTC(parts[0], parts[1] - 1, parts[2] + 1, 5, 30, 0);
    return Date.now() > deadlineUtc;
  } catch {
    return false;
  }
}

export async function recordAuditLog({
  correlationId = null,
  userId = null,
  ipAddress = null,
  userAgent = null,
  eventCategory = 'DATA_MODIFICATION',
  eventAction = 'API_CALL',
  actionStatus = 'SUCCESS',
  resourceAccessed = null,
  payload = null,
}) {
  try {
    await query(
      `INSERT INTO audit_logs
         (id, correlation_id, user_id, ip_address, user_agent, event_category, event_action, action_status, resource_accessed, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        crypto.randomUUID(),
        correlationId,
        userId,
        ipAddress,
        userAgent,
        eventCategory,
        eventAction,
        actionStatus,
        resourceAccessed,
        payload ? JSON.stringify(payload) : null,
      ]
    );
  } catch (err) {
    console.warn('Audit log write skipped:', err.message);
  }
}
