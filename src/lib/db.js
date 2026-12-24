import { Pool } from 'pg';
import { SCHEMA_SQL } from './schema';

const DEMO_SEED_ADVISORY_LOCK_ID = 8842101;

/** Raise this whenever seeded names, accounts or figures change, so the live data is rebuilt once. */
export const SEED_VERSION = 2;
const FRESH_CHECK_MS = 10 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function seedIsWarm() {
  return Boolean(
    globalThis.__appDbSeeded && Date.now() - (globalThis.__appSeedCheckedAt || 0) < FRESH_CHECK_MS
  );
}

export function markSeedReady() {
  globalThis.__appDbSeeded = true;
  globalThis.__appSeedCheckedAt = Date.now();
}

/** True when the sample data exists, matches this version of the code and its open day is yesterday. */
async function seedIsCurrent(db) {
  const { rows } = await db.query(
    `SELECT data FROM demo_files WHERE path = 'demo_samples/manifest.json' LIMIT 1`
  );
  if (!rows[0]?.data) return false;
  try {
    const manifest = JSON.parse(Buffer.from(rows[0].data).toString('utf-8'));
    if (manifest.seed_version !== SEED_VERSION) return false;
    const openDay = Date.parse(`${manifest.open_date}T00:00:00+05:30`);
    return (Date.now() - openDay) / 86400000 < 2;
  } catch {
    return false;
  }
}

function getConnectionString() {
  const url =
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.SUPABASE_DB_URL ||
    '';
  if (!url.trim()) {
    throw new Error(
      'DATABASE_URL is not configured. Set your Supabase Postgres connection string in .env.local or Vercel Environment Variables.'
    );
  }
  return url.trim();
}

function shouldUseSsl(connectionString) {
  if (/sslmode=disable/i.test(connectionString)) return false;
  if (/localhost|127\.0\.0\.1|@db:/i.test(connectionString)) return false;
  return { rejectUnauthorized: false };
}

/**
 * Supabase's pooler has two ports on one address. Session mode (5432) serves 15
 * connections in total, and a few Vercel instances use those up. Transaction
 * mode (6543) shares them between many visitors, so always use that one.
 */
function sanitizeConnectionString(raw) {
  try {
    const u = new URL(raw);
    u.searchParams.delete('sslmode');
    if (u.hostname.endsWith('.pooler.supabase.com')) u.port = '6543';
    return u.toString();
  } catch {
    return raw
      .replace(/([?&])sslmode=[^&]*&?/gi, '$1')
      .replace(/[?&]$/, '')
      .replace('.pooler.supabase.com:5432', '.pooler.supabase.com:6543');
  }
}

export function getPool() {
  if (!globalThis.__appPgPool) {
    const rawUrl = getConnectionString();
    const useSsl = shouldUseSsl(rawUrl);
    globalThis.__appPgPool = new Pool({
      connectionString: useSsl ? sanitizeConnectionString(rawUrl) : rawUrl,
      ssl: useSsl,
      max: 3, // Serverless-friendly ceiling for Supabase pooler
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 15000,
    });
    // Without this, a connection that drops while nobody uses it stops the server
    globalThis.__appPgPool.on('error', (err) => console.error('Idle database connection lost:', err.message));
  }
  return globalThis.__appPgPool;
}

export async function query(text, params = []) {
  const pool = getPool();
  return pool.query(text, params);
}

/**
 * Rebuild the sample data, one rebuild at a time. Two at once would save every
 * invoice twice. With `force` (the reset button) it waits for its turn and always
 * rebuilds. Without it, it gives up when another rebuild is running.
 *
 * The lock belongs to a transaction, because in transaction mode every other query
 * may run on a different connection. It ends when the transaction ends.
 */
export async function rebuildSeed({ force = false } = {}) {
  const client = await getPool().connect();
  let lost;
  try {
    await client.query('BEGIN');
    if (force) {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [DEMO_SEED_ADVISORY_LOCK_ID]);
    } else {
      const { rows } = await client.query(`SELECT pg_try_advisory_xact_lock($1) AS locked`, [
        DEMO_SEED_ADVISORY_LOCK_ID,
      ]);
      if (!rows[0]?.locked) return { locked: false };
      if (await seedIsCurrent(client)) return { locked: true };
    }
    const { seedDemo } = await import('./demoSeed');
    return { locked: true, result: await seedDemo({ reset: true }) };
  } finally {
    await client.query('COMMIT').catch((err) => {
      lost = err;
    });
    client.release(lost);
  }
}

/**
 * Ensure schema + system settings + initial demo seed exist.
 * Safe under concurrent Vercel serverless cold starts via a Postgres advisory lock.
 */
export async function ensureDbReady({ skipSeed = false } = {}) {
  if (globalThis.__appDbInitialized && (skipSeed || seedIsWarm())) {
    return;
  }

  if (!globalThis.__appDbInitPromise) {
    globalThis.__appDbInitPromise = (async () => {
      const pool = getPool();
      await pool.query(SCHEMA_SQL);

      // Seed default demo system settings
      const defaultSettings = [
        ['email_paused', true],
        ['lock_date_paused', true],
        ['auto_set_yesterday_date', false],
      ];
      for (const [key, val] of defaultSettings) {
        await pool.query(
          `INSERT INTO system_settings (key, value) VALUES ($1, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
          [key, val]
        );
      }

      // Purge audit logs older than 30 days
      await pool.query(`DELETE FROM audit_logs WHERE timestamp < NOW() - INTERVAL '30 days'`);

      globalThis.__appDbInitialized = true;
    })().catch((err) => {
      globalThis.__appDbInitPromise = null;
      throw err;
    });
  }

  await globalThis.__appDbInitPromise;

  if (skipSeed || seedIsWarm()) return;

  if (!globalThis.__appSeedPromise) {
    globalThis.__appSeedPromise = (async () => {
      const pool = getPool();
      if (await seedIsCurrent(pool)) {
        markSeedReady();
        return;
      }

      // One instance rebuilds the data. The others wait for it to finish.
      const { locked } = await rebuildSeed();
      if (!locked) {
        for (let i = 0; i < 20 && !(await seedIsCurrent(pool)); i++) await sleep(1500);
      }

      markSeedReady();
    })().finally(() => {
      globalThis.__appSeedPromise = null;
    });
  }

  await globalThis.__appSeedPromise;
}

export function resetDbSeedCache() {
  globalThis.__appDbSeeded = false;
  globalThis.__appSeedPromise = null;
}
