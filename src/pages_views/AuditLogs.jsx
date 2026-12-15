'use client';

import React, { useState, useEffect } from 'react';
import axios from 'axios';
import {
  Shield,
  Search,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Activity,
  Smartphone,
  Hash,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';

const AuditLogs = () => {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const limit = 50;

  // Filters
  const [userId, setUserId] = useState('');
  const [eventType, setEventType] = useState('');
  const [dateRange, setDateRange] = useState({ start: '', end: '' });

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const params = {
        skip: page * limit,
        limit,
      };
      if (userId) params.user_id = userId;
      if (eventType) params.event_type = eventType;
      if (dateRange.start) params.start_date = new Date(dateRange.start).toISOString();
      if (dateRange.end) {
        const end = new Date(dateRange.end);
        end.setHours(23, 59, 59, 999);
        params.end_date = end.toISOString();
      }

      const response = await axios.get('/api/audit', { params });
      setLogs(response.data.logs);
      setTotal(response.data.total);
    } catch (error) {
      console.error('Failed to fetch audit logs', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const handleFilterSubmit = (e) => {
    e.preventDefault();
    setPage(0);
    fetchLogs();
  };

  const getStatusBadge = (status) => {
    if (status === 'SUCCESS') {
      return (
        <span className="erp-badge bg-emerald-50 text-emerald-700 border-emerald-200">
          <CheckCircle2 size={11} aria-hidden="true" /> {status}
        </span>
      );
    }
    if (status === 'FAILURE') {
      return (
        <span className="erp-badge bg-rose-50 text-rose-700 border-rose-200">
          <AlertTriangle size={11} aria-hidden="true" /> {status}
        </span>
      );
    }
    if (status === 'DENIED') {
      return (
        <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
          <Shield size={11} aria-hidden="true" /> {status}
        </span>
      );
    }
    return <span className="erp-badge bg-slate-100 text-slate-700 border-slate-200">{status}</span>;
  };

  return (
    <div className="px-4 md:px-6 lg:px-8 py-6 max-w-[1440px] mx-auto min-h-screen bg-slate-50">
      <div className="flex items-center justify-between mb-5 pb-4 border-b border-slate-200/80">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <Shield className="text-blue-600" size={20} aria-hidden="true" />
            Enterprise Audit Trail
          </h1>
          <p className="text-xs font-medium text-slate-500 mt-0.5">
            Immutable chronological record of all system events and API interactions.
          </p>
        </div>
      </div>

      {/* Filters */}
      <form onSubmit={handleFilterSubmit} className="erp-panel p-4 mb-5 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[180px]">
          <label htmlFor="audit-user-id" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            User ID
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} aria-hidden="true" />
            <input
              id="audit-user-id"
              type="text"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="erp-input w-full pl-9 pr-3 py-2 text-xs font-semibold"
              placeholder="e.g. harbour@demo"
            />
          </div>
        </div>

        <div className="flex-1 min-w-[180px]">
          <label htmlFor="audit-event-cat" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Event Category
          </label>
          <select
            id="audit-event-cat"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            className="erp-input w-full px-3 py-2 text-xs font-semibold"
          >
            <option value="">All Categories</option>
            <option value="AUTHENTICATION">Authentication</option>
            <option value="DATA_ACCESS">Data Access (GET)</option>
            <option value="DATA_MODIFICATION">Data Modification (POST/PUT)</option>
            <option value="UI_INTERACTION">Frontend UI Event</option>
            <option value="SECURITY">Security Alert</option>
          </select>
        </div>

        <div className="w-[155px]">
          <label htmlFor="audit-start-date" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            Start Date
          </label>
          <input
            id="audit-start-date"
            type="date"
            value={dateRange.start}
            onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
            className="erp-input w-full px-3 py-2 text-xs font-semibold tabular-nums"
          />
        </div>
        <div className="w-[155px]">
          <label htmlFor="audit-end-date" className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
            End Date
          </label>
          <input
            id="audit-end-date"
            type="date"
            value={dateRange.end}
            onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
            className="erp-input w-full px-3 py-2 text-xs font-semibold tabular-nums"
          />
        </div>

        <button
          type="submit"
          className="px-4 py-2 bg-blue-600 text-white font-semibold text-xs rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap h-[34px] shadow-sm app-focus-ring"
        >
          Apply Filters
        </button>
      </form>

      {/* Table */}
      <div className="erp-panel overflow-hidden">
        <table className="w-full table-fixed text-left border-collapse">
          <colgroup>
            <col className="w-[15%]" />
            <col className="w-[13%]" />
            <col className="w-[18%]" />
            <col className="w-[19%]" />
            <col className="w-[11%]" />
            <col className="w-[10%]" />
            <col className="w-[14%]" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="erp-th px-3 py-3">
                <Calendar size={12} className="inline mr-1" aria-hidden="true" />
                Timestamp
              </th>
              <th scope="col" className="erp-th px-3 py-3">User</th>
              <th scope="col" className="erp-th px-3 py-3">
                <Activity size={12} className="inline mr-1" aria-hidden="true" />
                Event
              </th>
              <th scope="col" className="erp-th px-3 py-3">Resource / Route</th>
              <th scope="col" className="erp-th px-3 py-3">
                <Hash size={12} className="inline mr-1" aria-hidden="true" />
                Correlation
              </th>
              <th scope="col" className="erp-th px-3 py-3">Status</th>
              <th scope="col" className="erp-th px-3 py-3">
                <Smartphone size={12} className="inline mr-1" aria-hidden="true" />
                Metadata
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={7} className="px-3 py-3">
                    <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                  </td>
                </tr>
              ))
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-6 py-12 text-center text-sm font-medium text-slate-500">
                  No events found matching your criteria.
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/80 transition-colors align-top">
                  <td className="px-3 py-3 text-[11px] font-mono tabular-nums text-slate-600 truncate" title={log.timestamp}>
                    {new Date(log.timestamp).toISOString().replace('T', ' ').substring(0, 19)}
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className="text-[11px] font-semibold text-slate-900 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md block truncate"
                      title={log.user_id || 'Anonymous'}
                    >
                      {log.user_id || 'Anonymous'}
                    </span>
                  </td>
                  <td className="px-3 py-3 min-w-0">
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider truncate">
                        {log.event_category}
                      </span>
                      <span
                        className="text-xs font-bold text-slate-900 truncate"
                        title={log.event_action || log.event_type}
                      >
                        {log.event_action || log.event_type}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-3 min-w-0">
                    <span
                      className="text-[11px] font-mono text-slate-600 truncate block"
                      title={log.resource_accessed || log.route}
                    >
                      {log.resource_accessed || log.route || '—'}
                    </span>
                  </td>
                  <td className="px-3 py-3 min-w-0">
                    <span
                      className="text-[11px] font-mono text-slate-500 truncate block"
                      title={log.correlation_id || log.session_id}
                    >
                      {log.correlation_id || log.session_id || '—'}
                    </span>
                  </td>
                  <td className="px-3 py-3">{getStatusBadge(log.action_status || 'SUCCESS')}</td>
                  <td className="px-3 py-3 min-w-0">
                    <details className="text-xs text-slate-600">
                      <summary className="cursor-pointer font-semibold text-blue-600 hover:text-blue-700 outline-none select-none">
                        View Payload
                      </summary>
                      <pre className="bg-slate-900 text-emerald-300 p-2.5 rounded-lg whitespace-pre-wrap break-all text-[10px] font-mono mt-2 border border-slate-800 max-h-40 overflow-y-auto custom-scrollbar">
                        {JSON.stringify(log.event_metadata, null, 2)}
                      </pre>
                    </details>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between bg-slate-50/70">
          <span className="text-xs font-semibold text-slate-600 tabular-nums">
            Showing {total === 0 ? 0 : Math.min(page * limit + 1, total)} to {Math.min((page + 1) * limit, total)} of{' '}
            {total} events
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label="Previous page"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="p-2 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors app-focus-ring"
            >
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next page"
              onClick={() => setPage((p) => p + 1)}
              disabled={(page + 1) * limit >= total}
              className="p-2 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors app-focus-ring"
            >
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuditLogs;
