'use client';

import React, { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../context/AuthContext';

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

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const input = 'border border-neutral-200 rounded-lg px-3 py-2 text-xs font-bold outline-none focus:border-[#ee1c24] focus:ring-2 focus:ring-[#ee1c24]/20 transition-all';

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-xl font-black text-neutral-900 uppercase tracking-tight">Accountant Activity</h1>
        <p className="text-xs text-neutral-500 font-bold">Fund transfers and settlements, per accountant.</p>
      </div>

      <div className="flex flex-wrap gap-3 items-end bg-white border border-neutral-200 rounded-xl p-4">
        <input id="activity-user" className={input} placeholder="Accountant (name or login)" value={filters.user}
          onChange={(e) => setFilters({ ...filters, user: e.target.value })} />
        <select id="activity-type" className={input} value={filters.type}
          onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
          <option value="">All actions</option>
          <option value="TRANSFER">Fund transfers</option>
          <option value="SETTLEMENT">Settlements</option>
        </select>
        <input id="activity-from" type="date" className={input} value={filters.start_date}
          onChange={(e) => setFilters({ ...filters, start_date: e.target.value })} />
        <input id="activity-to" type="date" className={input} value={filters.end_date}
          onChange={(e) => setFilters({ ...filters, end_date: e.target.value })} />
        <button id="activity-apply" onClick={load}
          className="px-5 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg text-[10px] font-black uppercase tracking-widest">
          Apply
        </button>
      </div>

      {error && <div className="bg-red-50 border border-red-200 text-[#ee1c24] p-3 rounded-xl text-sm font-medium">{error}</div>}

      <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-neutral-50 border-b border-neutral-100 text-[10px] uppercase tracking-wider text-neutral-400 font-black">
            <tr>
              {['When', 'Accountant', 'Action', 'Session date', 'SBU', 'Detail', 'Amount (LKR)'].map((h) => (
                <th key={h} className={`px-4 py-3 ${h.includes('Amount') ? 'text-right' : ''}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-50">
            {loading && <tr><td colSpan={7} className="px-4 py-6 text-center text-neutral-400 text-xs font-bold">Loading...</td></tr>}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-neutral-400 text-xs font-bold">No activity recorded.</td></tr>
            )}
            {rows.map((r, i) => (
              <tr key={i} className="hover:bg-neutral-50/50">
                <td className="px-4 py-3 font-mono text-xs">{r.at ? new Date(r.at).toLocaleString() : '-'}</td>
                <td className="px-4 py-3 font-black">{r.by_name || r.by || '-'}</td>
                <td className="px-4 py-3">
                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${r.type === 'TRANSFER' ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'}`}>
                    {r.type === 'TRANSFER' ? 'Fund transfer' : 'Settlement'}
                  </span>
                </td>
                <td className="px-4 py-3 font-mono text-xs">{r.session_date}</td>
                <td className="px-4 py-3 uppercase text-xs font-bold">{r.sbu}</td>
                <td className="px-4 py-3 text-xs">{r.detail}</td>
                <td className="px-4 py-3 text-right font-mono text-xs font-black tabular-nums">{Number(r.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AccountantActivity;
