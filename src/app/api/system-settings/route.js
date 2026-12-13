import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { DEMO_MODE } from '@/lib/demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await ensureDbReady();
    const res = await query(`SELECT key, value FROM system_settings`);
    const result = {};
    for (const row of res.rows) {
      result[row.key] = Boolean(row.value);
    }
    result.email_trigger_time = '11:00';
    result.demo_mode = DEMO_MODE;
    if (DEMO_MODE) {
      result.email_paused = true;
      result.lock_date_paused = true;
      result.auto_set_yesterday_date = false;
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
