import { query, ensureDbReady } from './db';

export const DEMO_MODE = (process.env.DEMO_MODE || 'true').trim().toLowerCase() !== 'false';
export const DEMO_PASSWORD = (process.env.DEMO_USER_PASSWORD || 'Demo@2026').trim();

export const DEMO_ACCOUNTS = [
  {
    username: 'borella@demo',
    role: 'branch_user',
    full_name: 'Borella Branch',
    group: 'Branch Users',
    description: 'Daily sales entry & slip upload for Borella + Borella Spareparts',
  },
  {
    username: 'maradana@demo',
    role: 'branch_user',
    full_name: 'Maradana Branch',
    group: 'Branch Users',
    description: 'Daily sales entry & slip upload for Maradana + Maradana Spareparts',
  },
  {
    username: 'panchikawaththa@demo',
    role: 'branch_user',
    full_name: 'Panchikawaththa Branch',
    group: 'Branch Users',
    description: 'Daily sales entry & slip upload for Panchikawaththa',
  },
  {
    username: 'spareparts@demo',
    role: 'branch_user',
    full_name: 'Spareparts Branch',
    group: 'Branch Users',
    description: 'Daily sales entry & slip upload for Spareparts division',
  },
  {
    username: 'accountant@demo',
    role: 'accountant',
    full_name: 'Demo Accountant',
    group: 'Finance & Audit',
    description: 'All-branch history, discrepancy settlement & surplus transfers',
  },
  {
    username: 'accountant_higher@demo',
    role: 'accountant_higher',
    full_name: 'Demo Accountant (Higher)',
    group: 'Finance & Audit',
    description: 'Approver: accept/reject Handwriting & Cancellation queues + surplus transfer',
  },
  {
    username: 'admin@demo',
    role: 'admin',
    full_name: 'Demo Admin',
    group: 'Management',
    description: 'All-branch reconciliation oversight, Accountant Activity & Demo Reset',
  },
  {
    username: 'superadmin@demo',
    role: 'superadmin',
    full_name: 'Demo Super Admin',
    group: 'Management',
    description: 'Full Sales Summary access, approvals, Accountant Activity, Audit Logs & Demo Reset',
  },
];

export const STREAMS = [
  { key: 'borella', label: 'Borella', sbu: 'borella', branch: null, auditor: 'borella@demo', mgrMin: 1, mgrMax: 6, nMin: 14, nMax: 22, amtMin: 6000, amtMax: 150000, base: 210000 },
  { key: 'maradana', label: 'Maradana', sbu: 'maradana', branch: null, auditor: 'maradana@demo', mgrMin: 1, mgrMax: 6, nMin: 12, nMax: 18, amtMin: 5000, amtMax: 130000, base: 220000 },
  { key: 'panchikawaththa', label: 'Panchikawaththa', sbu: 'panchikawaththa', branch: null, auditor: 'panchikawaththa@demo', mgrMin: 1, mgrMax: 5, nMin: 10, nMax: 15, amtMin: 4000, amtMax: 110000, base: 230000 },
  { key: 'sp_borella', label: 'Spareparts (Borella)', sbu: 'spareparts', branch: 'borella', auditor: 'borella@demo', mgrMin: 1, mgrMax: 10, nMin: 8, nMax: 12, amtMin: 1500, amtMax: 60000, base: 240000 },
  { key: 'sp_maradana', label: 'Spareparts (Maradana)', sbu: 'spareparts', branch: 'maradana', auditor: 'maradana@demo', mgrMin: 11, mgrMax: 20, nMin: 8, nMax: 12, amtMin: 1500, amtMax: 60000, base: 250000 },
  { key: 'sp_spareparts', label: 'Spareparts (Division)', sbu: 'spareparts', branch: 'spareparts', auditor: 'spareparts@demo', mgrMin: 21, mgrMax: 30, nMin: 8, nMax: 12, amtMin: 1500, amtMax: 60000, base: 260000 },
];

/** Deterministic seeded PRNG (FNV-1a hash -> Mulberry32) */
export function makeRng(seedStr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let a = h >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    random: next,
    int(min, max) {
      return Math.floor(next() * (max - min + 1)) + min;
    },
    uniform(min, max) {
      return next() * (max - min) + min;
    },
    choice(arr) {
      return arr[Math.floor(next() * arr.length)];
    },
  };
}

function r2(x) {
  return Math.round(Number(x) * 100) / 100;
}

/** Current Colombo (UTC+05:30) date as YYYY-MM-DD */
export function colomboTodayStr(offsetDays = 0) {
  const nowUtc = Date.now() + 5.5 * 3600 * 1000 + offsetDays * 86400 * 1000;
  return new Date(nowUtc).toISOString().slice(0, 10);
}

export function addDaysStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysStr(aStr, bStr) {
  const [ay, am, ad] = aStr.split('-').map(Number);
  const [by, bm, bd] = bStr.split('-').map(Number);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

export function weekdayOfStr(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

function allocate(rng, total) {
  const z = { cash: 0, card: 0, amex: 0, credit: 0, cancel: 0, driver_commission: 0 };
  const r = rng.random();
  if (r < 0.02) z.cancel = total;
  else if (r < 0.45) z.cash = total;
  else if (r < 0.72) z.card = total;
  else if (r < 0.80) z.amex = total;
  else if (r < 0.90) z.credit = total;
  else if (r < 0.96) {
    const part = r2(total * rng.choice([0.3, 0.4, 0.5, 0.6]));
    z.cash = part;
    z.card = r2(total - part);
  } else {
    const dc = r2(total * 0.05);
    z.cash = r2(total - dc);
    z.driver_commission = dc;
  }
  return z;
}

export function genInvoices(stream, dayStr, startStr = '2026-01-01') {
  const rng = makeRng(`inv|${stream.key}|${dayStr}`);
  const count = rng.int(stream.nMin, stream.nMax);
  const idx = Math.abs(diffDaysStr(dayStr, startStr)) % 900;
  const out = [];
  for (let i = 0; i < count; i++) {
    const total = r2(Math.round(rng.uniform(stream.amtMin, stream.amtMax) / 50) * 50 + rng.choice([0, 0, 0, 0.5]));
    const mgrNum = rng.int(stream.mgrMin, stream.mgrMax);
    out.push({
      invoice_id: String(stream.base + idx * 50 + i),
      total_amount: total,
      manager_name: `Manager_${String(mgrNum).padStart(2, '0')}`,
      allocations: allocate(rng, total),
    });
  }
  return out;
}

/**
 * Returns synthetic invoices for (sbu, date), auto-backfilling Postgres on the fly
 * if the requested date is outside the initial seeded window.
 */
export async function getDemoInvoices(sbu, dateStr) {
  await ensureDbReady();
  let key = String(sbu || 'borella').trim().toLowerCase();
  if (key === 'panchikawatta') key = 'panchikawaththa';
  if (key === 'legacy_old_spareparts') key = 'spareparts';

  let res = await query(
    `SELECT invoice_id, total_amount, manager_name
     FROM demo_sales_invoices
     WHERE sbu = $1 AND date = $2::date
     ORDER BY id ASC`,
    [key, dateStr]
  );

  if (res.rowCount === 0) {
    const matching = STREAMS.filter((st) => st.sbu === key);
    if (matching.length === 0) return null;

    const values = [];
    const placeholders = [];
    let p = 1;
    for (const stream of matching) {
      for (const inv of genInvoices(stream, dateStr, '2026-01-01')) {
        placeholders.push(`($${p++}, $${p++}::date, $${p++}, $${p++}, $${p++})`);
        values.push(key, dateStr, inv.invoice_id, inv.total_amount, inv.manager_name);
      }
    }
    if (placeholders.length > 0) {
      await query(
        `INSERT INTO demo_sales_invoices (sbu, date, invoice_id, total_amount, manager_name)
         VALUES ${placeholders.join(', ')}`,
        values
      );
      res = await query(
        `SELECT invoice_id, total_amount, manager_name
         FROM demo_sales_invoices
         WHERE sbu = $1 AND date = $2::date
         ORDER BY id ASC`,
        [key, dateStr]
      );
    }
  }

  if (res.rowCount === 0) return null;
  return {
    date: dateStr,
    invoices: res.rows.map((r) => ({
      invoice_id: r.invoice_id,
      total_amount: Number(r.total_amount),
      manager_name: r.manager_name,
    })),
  };
}
