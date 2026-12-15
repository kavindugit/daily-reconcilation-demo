'use client';

import React from 'react';

const SparepartsTable = ({ breakdown, getSbuLabel, session }) => {
  if (!breakdown || breakdown.length === 0) return null;

  const expectedTotal = breakdown.reduce((sum, item) => sum + (item.total_amount || 0), 0);

  return (
    <div className="mt-5 pt-5 border-t border-slate-200 px-4 pb-4">
      <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider mb-3 flex items-center gap-2">
        <span className="w-2 h-2 bg-blue-600 rounded-full" aria-hidden="true" />
        Spareparts Integration ({getSbuLabel(session)})
      </h4>
      <div className="w-full erp-panel overflow-hidden">
        <table className="w-full table-fixed text-left border-collapse">
          <colgroup>
            <col className="w-[28%]" />
            <col className="w-[37%]" />
            <col className="w-[35%]" />
          </colgroup>
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th scope="col" className="erp-th px-4 py-2.5">Invoice</th>
              <th scope="col" className="erp-th px-4 py-2.5">Manager</th>
              <th scope="col" className="erp-th px-4 py-2.5 text-right">Expected Revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {breakdown.map((inv) => (
              <tr key={inv.invoice_id} className="hover:bg-slate-50/80 transition-colors">
                <td className="px-4 py-3 font-mono text-xs font-bold text-slate-900 tabular-nums truncate">
                  {inv.invoice_id}
                </td>
                <td className="px-4 py-3 text-xs font-semibold text-slate-600 uppercase truncate">
                  {inv.manager_name || 'N/A'}
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs font-bold text-slate-900 tabular-nums">
                  LKR {(inv.total_amount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                </td>
              </tr>
            ))}
            <tr className="bg-slate-50 border-t border-slate-200 font-bold">
              <td colSpan={2} className="px-4 py-3 text-[11px] uppercase font-bold text-slate-900">
                Total Spareparts Allocation
              </td>
              <td className="px-4 py-3 text-right font-mono font-extrabold text-blue-700 text-sm tabular-nums">
                LKR {expectedTotal.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs font-medium text-slate-500">
        These spareparts invoices were automatically assigned to {getSbuLabel(session)} by the system scheduler.
      </p>
    </div>
  );
};

export default SparepartsTable;
