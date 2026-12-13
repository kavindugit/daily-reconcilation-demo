import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth';
import { resetDbSeedCache } from '@/lib/db';
import { seedDemo } from '@/lib/demoSeed';
import { DEMO_MODE } from '@/lib/demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request) {
  if (!DEMO_MODE) {
    return NextResponse.json({ detail: 'Demo mode is disabled' }, { status: 404 });
  }
  const { user, error } = await requireUser(request);
  if (error) return error;

  if (!['admin', 'superadmin'].includes(user.role)) {
    return NextResponse.json(
      { detail: 'Only Admin or Super Admin can reset demo data.' },
      { status: 403 }
    );
  }

  if (globalThis.__appResetInFlight) {
    return NextResponse.json({ detail: 'Demo reset is already in progress.' }, { status: 409 });
  }

  globalThis.__appResetInFlight = true;
  try {
    resetDbSeedCache();
    const result = await seedDemo({ reset: true });
    globalThis.__appDbSeeded = true;
    return NextResponse.json({
      status: 'ok',
      message: 'Demo database and sample slips have been reset.',
      ...result,
    });
  } catch (err) {
    return NextResponse.json({ detail: `Reset failed: ${err.message}` }, { status: 500 });
  } finally {
    globalThis.__appResetInFlight = false;
  }
}
