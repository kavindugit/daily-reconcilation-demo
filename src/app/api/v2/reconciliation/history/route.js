import { NextResponse } from 'next/server';
import { ensureDbReady, query } from '@/lib/db';
import { FULL_ACCESS_ROLES } from '@/lib/auth';
import { loadSessions } from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    await ensureDbReady();
    const { searchParams } = new URL(request.url);
    const sbu = searchParams.get('sbu');
    const branch = searchParams.get('branch');
    const status = searchParams.get('status');
    const startDate = searchParams.get('start_date');
    const endDate = searchParams.get('end_date');
    const search = searchParams.get('search');
    const user = searchParams.get('user');
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const limit = parseInt(searchParams.get('limit') || '10', 10);

    let isAdmin = false;
    if (user) {
      const u = user.toLowerCase();
      isAdmin = ['admin@demo', 'accountant@demo', 'accountant_higher@demo', 'superadmin@demo'].includes(u);
      if (!isAdmin) {
        const uRes = await query(`SELECT role FROM users WHERE username = $1 LIMIT 1`, [user]);
        if (uRes.rows[0] && FULL_ACCESS_ROLES.includes(uRes.rows[0].role)) {
          isAdmin = true;
        }
      }
    }

    const db = await loadSessions();
    let filtered = db.filter((s) => s.status !== 'DRAFT');

    filtered = filtered.filter((session) => {
      const sessSbu = session.sbu || 'harbour';
      const sessDate = session.date || '';
      const sessStatus = session.status || '';
      const sessAuditor = String(session.auditor_id || '').toLowerCase();
      const submittedBranches = session.submitted_branches || [];

      // RBAC
      if (user && !isAdmin) {
        const u = user.toLowerCase();
        if (u === 'harbour@demo') {
          if (
            sessSbu !== 'harbour' &&
            !(sessSbu === 'spareparts' && (submittedBranches.includes('harbour') || sessAuditor.includes('harbour')))
          ) {
            return false;
          }
        } else if (u === 'central@demo') {
          if (
            sessSbu !== 'central' &&
            !(sessSbu === 'spareparts' && (submittedBranches.includes('central') || sessAuditor.includes('central')))
          ) {
            return false;
          }
        } else if (u === 'airport@demo') {
          if (sessSbu !== 'airport') return false;
        } else if (u === 'spareparts@demo') {
          if (
            sessSbu !== 'spareparts' ||
            (!submittedBranches.includes('spareparts') && !sessAuditor.includes('spareparts'))
          ) {
            return false;
          }
        }
      }

      if (startDate && sessDate < startDate) return false;
      if (endDate && sessDate > endDate) return false;
      if (sbu && sbu !== 'all' && sessSbu !== sbu) return false;
      if (branch && branch !== 'all' && sessSbu === 'spareparts') {
        const hasBranch = submittedBranches.includes(branch) || sessAuditor.includes(branch);
        if (!hasBranch) return false;
      }
      if (status && status !== 'all' && sessStatus !== status) return false;
      if (search) {
        const q = search.toLowerCase().trim();
        if (
          !String(sessDate).toLowerCase().includes(q) &&
          !sessAuditor.includes(q) &&
          !String(sessSbu).toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    filtered.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    const total = filtered.length;
    const effLimit = Number.isNaN(limit) ? 10 : limit;
    const totalPages = effLimit > 0 ? Math.ceil(total / effLimit) || 1 : 1;
    const paginated =
      effLimit > 0 ? filtered.slice((page - 1) * effLimit, page * effLimit) : filtered;

    return NextResponse.json({
      data: paginated,
      total,
      page,
      total_pages: totalPages,
      limit: effLimit,
    });
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
