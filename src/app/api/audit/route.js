import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    await ensureDbReady();
    const { searchParams } = new URL(request.url);
    const skip = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
    const limit = Math.min(1000, Math.max(1, parseInt(searchParams.get('limit') || '100', 10) || 100));
    const userId = searchParams.get('user_id');
    const eventType = searchParams.get('event_type');
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');

    const where = [];
    const params = [];
    let p = 1;

    if (userId) {
      where.push(`user_id = $${p++}`);
      params.push(userId);
    }
    if (eventType) {
      where.push(`event_category = $${p++}`);
      params.push(eventType);
    }
    if (startDate) {
      where.push(`timestamp >= $${p++}::timestamptz`);
      params.push(startDate);
    }
    if (endDate) {
      where.push(`timestamp <= $${p++}::timestamptz`);
      params.push(endDate);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await query(`SELECT COUNT(*)::int AS total FROM audit_logs ${whereSql}`, params);
    const logsRes = await query(
      `SELECT id, user_id, correlation_id, timestamp, event_category, event_action, action_status, resource_accessed, payload
       FROM audit_logs ${whereSql}
       ORDER BY timestamp DESC
       OFFSET $${p++} LIMIT $${p++}`,
      [...params, skip, limit]
    );

    return NextResponse.json({
      total: countRes.rows[0]?.total || 0,
      logs: logsRes.rows.map((log) => ({
        id: String(log.id),
        user_id: log.user_id,
        correlation_id: log.correlation_id,
        timestamp: log.timestamp ? new Date(log.timestamp).toISOString() : null,
        event_category: log.event_category,
        event_action: log.event_action,
        action_status: log.action_status,
        resource_accessed: log.resource_accessed,
        event_metadata: log.payload,
      })),
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
