'use client';

import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Shield, Search, Calendar, ChevronLeft, ChevronRight, Activity, Smartphone, Hash, AlertTriangle, CheckCircle2 } from 'lucide-react';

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
                limit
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
            console.error("Failed to fetch audit logs", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchLogs();
    }, [page]);

    const handleFilterSubmit = (e) => {
        e.preventDefault();
        setPage(0);
        fetchLogs();
    };

    const getStatusBadge = (status) => {
        if (status === 'SUCCESS') {
            return (
                <span className="erp-badge bg-emerald-50 text-emerald-800 border-emerald-200">
                    <CheckCircle2 size={11} aria-hidden="true" /> {status}
                </span>
            );
        }
        if (status === 'FAILURE') {
            return (
                <span className="erp-badge bg-red-50 text-red-800 border-red-200">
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
        return (
            <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
                {status}
            </span>
        );
    };

    return (
        <div className="p-4 md:p-6 max-w-[1600px] mx-auto min-h-screen bg-neutral-50">
            <div className="flex items-center justify-between mb-6 pb-4 border-b border-neutral-200">
                <div>
                    <h1 className="text-2xl font-black text-neutral-900 tracking-tight uppercase flex items-center gap-2.5">
                        <Shield className="text-[#ee1c24]" size={24} aria-hidden="true" />
                        Enterprise Audit Trail
                    </h1>
                    <p className="text-xs font-medium text-neutral-500 mt-1">
                        Immutable chronological record of all system events and API interactions.
                    </p>
                </div>
            </div>

            {/* Filters */}
            <form onSubmit={handleFilterSubmit} className="erp-panel p-4 mb-5 flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px]">
                    <label htmlFor="audit-user-id" className="block text-[10px] font-black text-neutral-500 uppercase tracking-wider mb-1.5">
                        User ID (Email)
                    </label>
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" size={14} aria-hidden="true" />
                        <input
                            id="audit-user-id"
                            type="text"
                            value={userId}
                            onChange={(e) => setUserId(e.target.value)}
                            className="erp-input w-full pl-9 pr-3 py-2 text-xs font-semibold"
                            placeholder="e.g. borella@kth"
                        />
                    </div>
                </div>

                <div className="flex-1 min-w-[200px]">
                    <label htmlFor="audit-event-cat" className="block text-[10px] font-black text-neutral-500 uppercase tracking-wider mb-1.5">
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

                <div className="flex-1 min-w-[150px]">
                    <label htmlFor="audit-start-date" className="block text-[10px] font-black text-neutral-500 uppercase tracking-wider mb-1.5">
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
                <div className="flex-1 min-w-[150px]">
                    <label htmlFor="audit-end-date" className="block text-[10px] font-black text-neutral-500 uppercase tracking-wider mb-1.5">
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
                    className="px-5 py-2 bg-neutral-900 text-white font-bold text-xs uppercase tracking-wider rounded-lg hover:bg-neutral-800 transition-colors whitespace-nowrap h-[36px] kth-focus-ring"
                >
                    Apply Filters
                </button>
            </form>

            {/* Table */}
            <div className="erp-panel overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead className="bg-neutral-50 border-b border-neutral-200">
                            <tr>
                                <th className="erp-th px-4 py-3 whitespace-nowrap"><Calendar size={12} className="inline mr-1" aria-hidden="true" /> Timestamp (UTC)</th>
                                <th className="erp-th px-4 py-3">User</th>
                                <th className="erp-th px-4 py-3"><Activity size={12} className="inline mr-1" aria-hidden="true" /> Event</th>
                                <th className="erp-th px-4 py-3">Resource / Route</th>
                                <th className="erp-th px-4 py-3"><Hash size={12} className="inline mr-1" aria-hidden="true" /> Correlation ID</th>
                                <th className="erp-th px-4 py-3">Status</th>
                                <th className="erp-th px-4 py-3"><Smartphone size={12} className="inline mr-1" aria-hidden="true" /> Metadata</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                            {loading ? (
                                Array.from({ length: 6 }).map((_, idx) => (
                                    <tr key={idx}>
                                        <td colSpan="7" className="px-4 py-3">
                                            <div className="h-4 bg-neutral-100 rounded animate-pulse w-full" />
                                        </td>
                                    </tr>
                                ))
                            ) : logs.length === 0 ? (
                                <tr>
                                    <td colSpan="7" className="px-6 py-12 text-center text-sm font-medium text-neutral-500">
                                        No events found matching your criteria.
                                    </td>
                                </tr>
                            ) : (
                                logs.map((log) => (
                                    <tr key={log.id} className="hover:bg-neutral-50 transition-colors">
                                        <td className="px-4 py-3 text-xs font-mono tabular-nums text-neutral-700 whitespace-nowrap">
                                            {new Date(log.timestamp).toISOString().replace('T', ' ').substring(0, 23)}
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className="text-xs font-bold text-neutral-900 bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded-md">
                                                {log.user_id || 'Anonymous'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3">
                                            <div className="flex flex-col">
                                                <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider">{log.event_category}</span>
                                                <span className="text-xs font-bold text-neutral-900">{log.event_action || log.event_type}</span>
                                            </div>
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className="text-xs font-mono text-neutral-600 truncate max-w-[200px] block" title={log.resource_accessed || log.route}>
                                                {log.resource_accessed || log.route || '-'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3">
                                            <span className="text-[11px] font-mono text-neutral-500 truncate max-w-[120px] block" title={log.correlation_id || log.session_id}>
                                                {log.correlation_id || log.session_id || '-'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3">
                                            {getStatusBadge(log.action_status || 'SUCCESS')}
                                        </td>
                                        <td className="px-4 py-3">
                                            <details className="text-xs text-neutral-600 max-w-[300px]">
                                                <summary className="cursor-pointer font-bold text-[#ee1c24] hover:text-[#d0141b] outline-none">
                                                    View Payload
                                                </summary>
                                                <pre className="bg-neutral-900 text-emerald-300 p-3 rounded-lg overflow-x-auto text-[10px] font-mono mt-2 border border-neutral-800">
                                                    {JSON.stringify(log.event_metadata, null, 2)}
                                                </pre>
                                            </details>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                <div className="px-4 py-3 border-t border-neutral-200 flex items-center justify-between bg-neutral-50">
                    <span className="text-xs font-semibold text-neutral-600 tabular-nums">
                        Showing {total === 0 ? 0 : Math.min((page * limit) + 1, total)} to {Math.min((page + 1) * limit, total)} of {total} events
                    </span>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            aria-label="Previous page"
                            onClick={() => setPage(p => Math.max(0, p - 1))}
                            disabled={page === 0}
                            className="p-2 rounded-lg bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors kth-focus-ring"
                        >
                            <ChevronLeft size={15} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            aria-label="Next page"
                            onClick={() => setPage(p => p + 1)}
                            disabled={(page + 1) * limit >= total}
                            className="p-2 rounded-lg bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors kth-focus-ring"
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
