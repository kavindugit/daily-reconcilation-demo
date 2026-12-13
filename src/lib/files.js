import { query } from './db';

const DEFAULT_TTL_HOURS = Number(process.env.TEMP_FILE_TTL_HOURS || '2') || 2;
const PURGE_THROTTLE_MS = 5 * 60 * 1000; // run expired-file purge at most every 5 min per warm instance

export function normalizeFilePath(rawPath) {
  return String(rawPath || '')
    .replace(/^\/+/, '')
    .replace(/^uploads\/+/, '')
    .replace(/\.\./g, '')
    .trim();
}

export function guessContentType(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

/**
 * Delete temporary uploaded files older than their TTL (default 2 hours).
 */
export async function purgeExpiredFiles({ force = false } = {}) {
  const now = Date.now();
  if (!force && globalThis.__kthLastPurgeAt && now - globalThis.__kthLastPurgeAt < PURGE_THROTTLE_MS) {
    return 0;
  }
  globalThis.__kthLastPurgeAt = now;
  try {
    const res = await query(
      `DELETE FROM demo_files WHERE expires_at IS NOT NULL AND expires_at < NOW()`
    );
    return res.rowCount || 0;
  } catch (err) {
    console.error('[demo_files] purge failed:', err.message);
    return 0;
  }
}

/**
 * Store a file inside Supabase Postgres `demo_files`.
 * @param {object} opts
 * @param {string} opts.path - relative path under /uploads/ (e.g. "reconciliation_slips/abc.png")
 * @param {Buffer|Uint8Array|string} opts.data
 * @param {string} [opts.contentType]
 * @param {boolean} [opts.temporary=true] - true => expires after 2 hours; false => seeded permanent asset
 * @param {number} [opts.ttlHours]
 */
export async function saveDemoFile({
  path,
  data,
  contentType,
  temporary = true,
  ttlHours = DEFAULT_TTL_HOURS,
}) {
  const cleanPath = normalizeFilePath(path);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const mime = contentType || guessContentType(cleanPath);
  const expiresAt = temporary ? new Date(Date.now() + ttlHours * 3600 * 1000) : null;

  await purgeExpiredFiles();

  await query(
    `INSERT INTO demo_files (path, content_type, data, expires_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (path) DO UPDATE
       SET content_type = EXCLUDED.content_type,
           data = EXCLUDED.data,
           expires_at = EXCLUDED.expires_at,
           created_at = NOW()`,
    [cleanPath, mime, buf, expiresAt]
  );

  return `/uploads/${cleanPath}`;
}

export async function getDemoFile(rawPath) {
  const cleanPath = normalizeFilePath(rawPath);
  if (!cleanPath) return null;
  await purgeExpiredFiles();

  const res = await query(
    `SELECT content_type, data, expires_at
     FROM demo_files
     WHERE path = $1 AND (expires_at IS NULL OR expires_at > NOW())
     LIMIT 1`,
    [cleanPath]
  );
  if (res.rowCount === 0) return null;
  return res.rows[0];
}

export async function deleteDemoFile(rawPath) {
  const cleanPath = normalizeFilePath(rawPath);
  if (!cleanPath) return;
  await query(`DELETE FROM demo_files WHERE path = $1`, [cleanPath]);
}
