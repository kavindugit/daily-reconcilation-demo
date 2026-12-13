import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  try {
    await ensureDbReady();
    const events = await request.json();
    if (!Array.isArray(events) || events.length === 0) {
      return NextResponse.json({ status: 'success', inserted: 0 }, { status: 201 });
    }
    const authUser = await getCurrentUser(request);

    const params = [];
    const tuples = [];
    let p = 1;
    for (const ev of events.slice(0, 100)) {
      const ts = ev.timestamp ? new Date(ev.timestamp) : new Date();
      const safeTs = Number.isNaN(ts.getTime()) ? new Date() : ts;
      tuples.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, 'SUCCESS', $${p++}, $${p++}::jsonb)`);
      params.push(
        crypto.randomUUID(),
        ev.event_metadata?.correlation_id || ev.correlation_id || ev.session_id || null,
        ev.user_id || authUser?.username || null,
        safeTs.toISOString(),
        ev.event_category || 'UI_INTERACTION',
        ev.event_action || 'EVENT',
        ev.route || ev.element_identifier || null,
        JSON.stringify({ frontend_data: ev.event_metadata || {} })
      );
    }

    await query(
      `INSERT INTO audit_logs
         (id, correlation_id, user_id, timestamp, event_category, event_action, action_status, resource_accessed, payload)
       VALUES ${tuples.join(', ')}`,
      params
    );

    return NextResponse.json({ status: 'success', inserted: tuples.length }, { status: 201 });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
