import { Pool } from 'pg';
import { SCHEMA_SQL } from './schema';

const DEMO_SEED_ADVISORY_LOCK_ID = 8842101;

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

function sanitizeConnectionString(raw) {
  try {
    const u = new URL(raw);
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch {
    return raw.replace(/([?&])sslmode=[^&]*&?/gi, '$1').replace(/[?&]$/, '');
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
  }
  return globalThis.__appPgPool;
}

export async function query(text, params = []) {
  const pool = getPool();
  return pool.query(text, params);
}

/**
 * Ensure schema + system settings + initial demo seed exist.
 * Safe under concurrent Vercel serverless cold starts via a Postgres advisory lock.
 */
export async function ensureDbReady({ skipSeed = false } = {}) {
  if (globalThis.__appDbInitialized && (skipSeed || globalThis.__appDbSeeded)) {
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

  if (skipSeed || globalThis.__appDbSeeded) return;

  if (!globalThis.__appSeedPromise) {
    globalThis.__appSeedPromise = (async () => {
      const pool = getPool();
      const [uRes, sRes, sessRes] = await Promise.all([
        pool.query(`SELECT 1 FROM users WHERE username = 'admin@demo' LIMIT 1`),
        pool.query(`SELECT 1 FROM demo_sales_invoices LIMIT 1`),
        pool.query(`SELECT 1 FROM sales_reconciliation_sessions LIMIT 1`),
      ]);
      if (uRes.rowCount > 0 && sRes.rowCount > 0 && sessRes.rowCount > 0) {
        globalThis.__appDbSeeded = true;
        return;
      }

      // Serialize first-boot seeding across concurrent lambdas using a session advisory lock
      const client = await pool.connect();
      try {
        const lockRes = await client.query(`SELECT pg_try_advisory_lock($1) AS locked`, [
          DEMO_SEED_ADVISORY_LOCK_ID,
        ]);
        if (lockRes.rows[0]?.locked) {
          try {
            // Re-check once lock is acquired
            const recheck = await client.query(
              `SELECT
                 (SELECT COUNT(*) FROM users WHERE username = 'admin@demo') AS u,
                 (SELECT COUNT(*) FROM sales_reconciliation_sessions) AS s`
            );
            if (Number(recheck.rows[0].u) === 0 || Number(recheck.rows[0].s) === 0) {
              const { seedDemo } = await import('./demoSeed');
              await seedDemo({ reset: Number(recheck.rows[0].u) > 0 || Number(recheck.rows[0].s) > 0 });
            }
          } finally {
            await client.query(`SELECT pg_advisory_unlock($1)`, [DEMO_SEED_ADVISORY_LOCK_ID]);
          }
        }
      } finally {
        client.release();
      }

      globalThis.__appDbSeeded = true;
    })().catch((err) => {
      globalThis.__appSeedPromise = null;
      throw err;
    });
  }

  await globalThis.__appSeedPromise;
}

export function resetDbSeedCache() {
  globalThis.__appDbSeeded = false;
  globalThis.__appSeedPromise = null;
}
