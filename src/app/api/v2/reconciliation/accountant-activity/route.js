import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { loadSessions, r2 } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  const { user: currentUser, error } = await requireUser(request);
  if (error) return error;

  if (!['admin', 'superadmin'].includes(currentUser.role)) {
    return NextResponse.json(
      { detail: 'Only Admin or Super Admin can view accountant activity.' },
      { status: 403 }
    );
  }

  try {
    await ensureDbReady();
    const { searchParams } = new URL(request.url);
    const userFilter = searchParams.get('user');
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');
    const typeFilter = searchParams.get('type');

    const sessions = await loadSessions();
    let rows = [];

    for (const s of sessions) {
      const sessDate = s.date || '';
      const sessSbu = s.sbu || 'harbour';
      for (const t of s.transfers || []) {
        if (t.direction !== 'OUT') continue;
        const items = t.items || [];
        rows.push({
          type: 'TRANSFER',
          at: t.performed_at,
          by: t.performed_by,
          by_name: t.performed_by_name,
          session_date: sessDate,
          sbu: sessSbu,
          detail:
            `Transferred to ${t.to_date}: ` +
            items.map((i) => `${String(i.method).toUpperCase()} ${i.amount}`).join(', '),
          amount: r2(items.reduce((sum, i) => sum + Number(i.amount || 0), 0)),
        });
      }
      for (const issue of s.issues || []) {
        for (const log of issue.settlement_log || []) {
          rows.push({
            type: 'SETTLEMENT',
            at: log.at,
            by: log.by,
            by_name: log.by_name,
            session_date: sessDate,
            sbu: sessSbu,
            detail: `${issue.payment_method} - ${log.action} (${log.resulting_status})`,
            amount: log.amount_added || 0,
          });
        }
      }
    }

    if (userFilter) {
      const q = userFilter.toLowerCase();
      rows = rows.filter(
        (r) =>
          String(r.by || '').toLowerCase().includes(q) ||
          String(r.by_name || '').toLowerCase().includes(q)
      );
    }
    if (typeFilter && ['TRANSFER', 'SETTLEMENT'].includes(typeFilter.toUpperCase())) {
      rows = rows.filter((r) => r.type === typeFilter.toUpperCase());
    }
    if (startDate) {
      rows = rows.filter((r) => String(r.at || '').slice(0, 10) >= startDate);
    }
    if (endDate) {
      rows = rows.filter((r) => String(r.at || '').slice(0, 10) <= endDate);
    }

    rows.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    return NextResponse.json({ data: rows, total: rows.length });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
