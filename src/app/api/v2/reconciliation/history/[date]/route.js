import { NextResponse } from 'next/server';
import { ensureDbReady } from '@/lib/db';
import {
  loadSessions,
  getManagerBranch,
  resolveBranchFromText,
  matchesBranchAuditor,
} from '@/lib/reconciliation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, context) {
  try {
    await ensureDbReady();
    const { date } = await context.params;
    const { searchParams } = new URL(request.url);
    const sbu = searchParams.get('sbu');
    const username = searchParams.get('username');

    const db = await loadSessions();

    if (sbu === 'spareparts' && username) {
      const branch = resolveBranchFromText(username);
      if (branch) {
        let session = db.find(
          (s) => s.date === date && s.sbu === sbu && matchesBranchAuditor(branch, s.auditor_id)
        );
        const allSSessions = db.filter((s) => s.date === date && s.sbu === sbu);

        if (!session && allSSessions.length > 0) {
          const refSession = allSSessions[0];
          const seenIds = new Set();
          const mergedBreakdown = [];
          for (const sibling of allSSessions) {
            for (const inv of sibling.breakdown || []) {
              if (inv.invoice_id && !seenIds.has(inv.invoice_id)) {
                seenIds.add(inv.invoice_id);
                mergedBreakdown.push({
                  invoice_id: inv.invoice_id,
                  customer: inv.customer,
                  total_amount: inv.total_amount,
                  manager_name: inv.manager_name,
                  allocations: {
                    cash: 0,
                    card: 0,
                    amex: 0,
                    credit: 0,
                    cancel: 0,
                    driver_commission: 0,
                  },
                });
              }
            }
          }
          const submittedMerged = [];
          for (const sibling of allSSessions) {
            for (const br of sibling.submitted_branches || []) {
              if (!submittedMerged.includes(br)) submittedMerged.push(br);
            }
          }
          session = {
            date,
            sbu: 'spareparts',
            status: 'DRAFT',
            submission_status: 'PENDING',
            submitted_branches: submittedMerged,
            created_at: refSession.created_at,
            updated_at: refSession.updated_at,
            auditor_id: `${branch}@demo`,
            totals: { expected_revenue: 0, declared_ledger: 0, verified_ocr: 0, variance: 0 },
            breakdown: mergedBreakdown,
            uploaded_slips: [],
            issues: [],
            spareparts_breakdown: [],
          };
        }

        if (session) {
          const cloned = structuredClone(session);
          for (const inv of cloned.breakdown || []) {
            const mBranch = getManagerBranch(inv.manager_name);
            if (mBranch && mBranch !== branch) {
              const mSession = allSSessions.find((s) => matchesBranchAuditor(mBranch, s.auditor_id));
              const mInv = mSession?.breakdown?.find((i) => i.invoice_id === inv.invoice_id);
              if (mInv) inv.allocations = structuredClone(mInv.allocations || {});
            }
          }

          const existingIds = new Set((cloned.breakdown || []).map((inv) => inv.invoice_id));
          for (const sibling of allSSessions) {
            const siblingBranch = resolveBranchFromText(sibling.auditor_id);
            if (siblingBranch && siblingBranch !== branch) {
              for (const sInv of sibling.breakdown || []) {
                if (sInv.invoice_id && !existingIds.has(sInv.invoice_id)) {
                  existingIds.add(sInv.invoice_id);
                  cloned.breakdown.push({
                    invoice_id: sInv.invoice_id,
                    customer: sInv.customer,
                    total_amount: sInv.total_amount,
                    manager_name: sInv.manager_name,
                    allocations: structuredClone(
                      sInv.allocations || {
                        cash: 0,
                        card: 0,
                        amex: 0,
                        credit: 0,
                        cancel: 0,
                        driver_commission: 0,
                      }
                    ),
                  });
                }
              }
            }
          }
          return NextResponse.json(cloned);
        }
      }
    }

    const session = sbu
      ? db.find((s) => s.date === date && s.sbu === sbu)
      : db.find((s) => s.date === date);

    if (!session) {
      return NextResponse.json(
        { detail: `Reconciliation session for date '${date}' and SBU '${sbu}' not found.` },
        { status: 404 }
      );
    }
    return NextResponse.json(session);
  } catch (err) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
