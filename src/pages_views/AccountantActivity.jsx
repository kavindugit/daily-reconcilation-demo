'use client';

import React, { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../context/AuthContext';
import { Activity, Search } from 'lucide-react';

const AccountantActivity = () => {
  const { token } = useContext(AuthContext);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ user: '', type: '', start_date: '', end_date: '' });

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => v && params.append(k, v));
      const res = await fetch(`/api/v2/reconciliation/accountant-activity?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || 'Failed to load activity');
      setRows(body.data || []);
    } catch (e) {
      setError(e.message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input =
    'border border-slate-200 bg-white rounded-lg px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 transition-all';

  return (
    <div className="max-w-[1440px] mx-auto px-4 md:px-6 lg:px-8 py-6 space-y-5">
      <div className="flex items-center justify-between pb-4 border-b border-slate-200/80">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Activity className="text-blue-600" size={20} aria-hidden="true" />
            Accountant Activity
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Fund transfers and discrepancy settlements recorded per accountant.
          </p>
        </div>
      </div>

      <div className="erp-panel p-4 flex flex-wrap gap-3 items-end">
        <div className="flex-1 min-w-[180px]">
          <label htmlFor="activity-user" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Accountant
          </label>
          <input
            id="activity-user"
            className={`${input} w-full`}
            placeholder="Name or login (e.g. accountant@demo)"
            value={filters.user}
            onChange={(e) => setFilters({ ...filters, user: e.target.value })}
          />
        </div>
        <div className="min-w-[160px]">
          <label htmlFor="activity-type" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Action Type
          </label>
          <select
            id="activity-type"
            className={`${input} w-full`}
            value={filters.type}
            onChange={(e) => setFilters({ ...filters, type: e.target.value })}
          >
            <option value="">All actions</option>
            <option value="TRANSFER">Fund transfers</option>
            <option value="SETTLEMENT">Settlements</option>
          </select>
        </div>
        <div>
          <label htmlFor="activity-from" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            From Date
          </label>
          <input
            id="activity-from"
            type="date"
            className={`${input} tabular-nums`}
            value={filters.start_date}
            onChange={(e) => setFilters({ ...filters, start_date: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="activity-to" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            To Date
          </label>
          <input
            id="activity-to"
            type="date"
            className={`${input} tabular-nums`}
            value={filters.end_date}
            onChange={(e) => setFilters({ ...filters, end_date: e.target.value })}
          />
        </div>
        <button
          id="activity-apply"
          type="button"
          onClick={load}
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors app-focus-ring"
        >
          <Search size={13} aria-hidden="true" />
          Apply Filters
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-700 p-3 rounded-xl text-xs font-semibold">
          {error}
        </div>
      )}

      <div className="erp-panel overflow-hidden">
        <table className="w-full table-fixed text-left text-xs border-collapse">
          <colgroup>
            <col className="w-[15%]" />
            <col className="w-[15%]" />
            <col className="w-[11%]" />
            <col className="w-[10%]" />
            <col className="w-[11%]" />
            <col className="w-[25%]" />
            <col className="w-[13%]" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="erp-th px-3.5 py-3">When</th>
              <th scope="col" className="erp-th px-3.5 py-3">Accountant</th>
              <th scope="col" className="erp-th px-3.5 py-3">Action</th>
              <th scope="col" className="erp-th px-3.5 py-3">Session Date</th>
              <th scope="col" className="erp-th px-3.5 py-3">SBU</th>
              <th scope="col" className="erp-th px-3.5 py-3">Detail</th>
              <th scope="col" className="erp-th px-3.5 py-3 text-right">Amount (LKR)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading &&
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={7} className="px-3.5 py-3">
                    <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                  </td>
                </tr>
              ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-400 text-xs font-semibold">
                  No accountant activity recorded for the selected filters.
                </td>
              </tr>
            )}
            {!loading &&
              rows.map((r, i) => (
                <tr key={i} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-3.5 py-3 font-mono text-[11px] text-slate-600 tabular-nums">
                    {r.at
                      ? new Date(r.at).toLocaleString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—'}
                  </td>
                  <td className="px-3.5 py-3 font-bold text-slate-900 truncate" title={r.by_name || r.by || ''}>
                    {r.by_name || r.by || '—'}
                  </td>
                  <td className="px-3.5 py-3">
                    <span
                      className={`erp-badge ${
                        r.type === 'TRANSFER'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {r.type === 'TRANSFER' ? 'Fund Transfer' : 'Settlement'}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 font-mono text-[11px] text-slate-700 tabular-nums">
                    {r.session_date}
                  </td>
                  <td className="px-3.5 py-3 uppercase text-[11px] font-bold text-slate-700 truncate" title={r.sbu}>
                    {r.sbu}
                  </td>
                  <td className="px-3.5 py-3 text-slate-600 break-words leading-snug">{r.detail}</td>
                  <td className="px-3.5 py-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                    {Number(r.amount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AccountantActivity;
