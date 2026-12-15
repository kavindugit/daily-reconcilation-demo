import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { getDemoFile } from '@/lib/files';
import { DEMO_ACCOUNTS, DEMO_MODE, DEMO_PASSWORD, colomboTodayStr } from '@/lib/demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  if (!DEMO_MODE) {
    return NextResponse.json({ detail: 'Demo mode is disabled' }, { status: 404 });
  }
  try {
    await ensureDbReady();
    let manifest = { open_date: colomboTodayStr(-1), branches: [] };
    const manifestRow = await getDemoFile('demo_samples/manifest.json');
    if (manifestRow?.data) {
      try {
        manifest = JSON.parse(Buffer.from(manifestRow.data).toString('utf-8'));
      } catch {
        // fallback to default
      }
    }
    return NextResponse.json({
      demo_mode: true,
      password: DEMO_PASSWORD,
      open_date: manifest.open_date || colomboTodayStr(-1),
      temp_file_ttl_hours: Number(process.env.TEMP_FILE_TTL_HOURS || '2') || 2,
      accounts: DEMO_ACCOUNTS,
      samples: manifest.branches || [],
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
