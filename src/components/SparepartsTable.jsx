'use client';

import React from 'react';

const SparepartsTable = ({ breakdown, getSbuLabel, session }) => {
    if (!breakdown || breakdown.length === 0) return null;

    const expectedTotal = breakdown.reduce((sum, item) => sum + (item.total_amount || 0), 0);

    return (
        <div className="mt-6 pt-6 border-t border-neutral-200">
            <h4 className="text-xs font-black text-neutral-900 uppercase tracking-widest mb-3 flex items-center gap-2">
                <span className="w-2 h-2 bg-[#ee1c24] rounded-full" aria-hidden="true"></span>
                Spareparts Integration ({getSbuLabel(session)})
            </h4>
            <div className="overflow-x-auto w-full erp-panel overflow-hidden">
                <table className="w-full text-left min-w-[600px] border-collapse">
                    <thead className="bg-neutral-50 border-b border-neutral-200">
                        <tr>
                            <th className="erp-th px-5 py-3">Invoice</th>
                            <th className="erp-th px-5 py-3">Manager</th>
                            <th className="erp-th px-5 py-3 text-right">Expected Revenue</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 bg-white">
                        {breakdown.map((inv) => (
                            <tr key={inv.invoice_id} className="hover:bg-neutral-50 transition-colors">
                                <td className="px-5 py-3.5 font-mono text-xs font-bold text-neutral-900 tabular-nums">{inv.invoice_id}</td>
                                <td className="px-5 py-3.5 text-xs font-bold text-neutral-600 uppercase">{inv.manager_name || 'N/A'}</td>
                                <td className="px-5 py-3.5 text-right font-mono text-xs font-black text-neutral-900 tabular-nums">
                                    LKR {(inv.total_amount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                                </td>
                            </tr>
                        ))}
                        <tr className="bg-neutral-50 border-t border-neutral-200 font-bold">
                            <td colSpan={2} className="px-5 py-3.5 text-[11px] uppercase font-black text-neutral-900">
                                Total Spareparts Allocation
                            </td>
                            <td className="px-5 py-3.5 text-right font-mono font-black text-[#ee1c24] text-sm tabular-nums">
                                LKR {expectedTotal.toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <p className="mt-2.5 text-xs font-medium text-neutral-500">
                These spareparts invoices were automatically assigned to {getSbuLabel(session)} by the system scheduler.
            </p>
        </div>
    );
};

export default SparepartsTable;
