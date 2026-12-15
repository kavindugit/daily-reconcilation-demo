import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { purgeExpiredFiles } from '@/lib/files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const start = Date.now();
  const nowIso = new Date().toISOString();
  try {
    // The daily Vercel cron calls this, so it also keeps the sample data recent
    await ensureDbReady();
    await query('SELECT 1');
    const purged = await purgeExpiredFiles({ force: true });
    return NextResponse.json({
      status: 'healthy',
      service: 'AutoLedger Sales Reconciliation Demo (Next.js + Supabase)',
      database: 'connected',
      db_latency_ms: Date.now() - start,
      expired_temp_files_purged: purged,
      timestamp: nowIso,
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: 'unhealthy',
        service: 'AutoLedger Sales Reconciliation Demo (Next.js + Supabase)',
        database: 'disconnected',
        error: err.message,
        timestamp: nowIso,
      },
      { status: 503 }
    );
  }
}
