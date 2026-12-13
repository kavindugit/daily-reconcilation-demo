'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { canApprove as canApproveRole } from '../utils/permissions';
import { CheckCircle2, Clock, Eye, RefreshCw, XCircle } from 'lucide-react';
import ConfirmActionModal from './ConfirmActionModal';

// Converts raw sbu + branch into a human-readable display label.
// For spareparts sessions the `branch` column tells us which sub-branch it is.
const getSbuLabel = (sbu, branch) => {
    if (sbu === 'spareparts') {
        if (branch && branch !== 'all') {
            const labels = {
                borella: 'Borella Spareparts',
                maradana: 'Maradana Spareparts',
                spareparts: 'Spareparts Branch',
            };
            return labels[branch] || `${branch.charAt(0).toUpperCase() + branch.slice(1)} Spareparts`;
        }
        return 'Spareparts';
    }
    const globalLabels = {
        borella: 'Borella',
        maradana: 'Maradana',
        panchikawaththa: 'Panchikawaththa',
    };
    return globalLabels[sbu] || (sbu ? sbu.charAt(0).toUpperCase() + sbu.slice(1) : 'â€”');
};

const statusConfig = {
    PENDING: { label: 'Pending Review', color: 'text-amber-700 bg-amber-50 border-amber-200', icon: Clock },
    REVIEWED: { label: 'Reviewed', color: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: CheckCircle2 }
};

export default function CancelMismatchQueue({ reviewerUsername = 'accountant@kth' }) {
    // Only accountant_higher / superadmin can resolve; others are view-only.
    const canApprove = canApproveRole();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('PENDING');
    const [actingId, setActingId] = useState(null);   // queue_id being processed
    const [previewUrl, setPreviewUrl] = useState(null);
    const [confirmModal, setConfirmModal] = useState({ isOpen: false, queueId: null });

    const fetchQueue = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/v2/reconciliation/cancel-mismatches`);
            if (res.ok) {
                const data = await res.json();
                // Filter client side based on 'filter'
                const filtered = filter === 'ALL' ? data : data.filter(d => d.status === filter);
                setItems(filtered);
            }
        } catch (e) {
            console.error('Failed to fetch cancel mismatches queue', e);
        } finally {
            setLoading(false);
        }
    }, [filter]);

    useEffect(() => { fetchQueue(); }, [fetchQueue]);

    const confirmAction = (queueId) => {
        setConfirmModal({ isOpen: true, queueId });
    };

    const executeAction = async () => {
        const { queueId } = confirmModal;
        setActingId(queueId);
        try {
            const formData = new FormData();
            formData.append('username', reviewerUsername);
            const res = await fetch(`/api/v2/reconciliation/cancel-mismatches/${queueId}/resolve`, {
                method: 'POST',
                body: formData,
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || 'Request failed');

            fetchQueue();
        } catch (e) {
            alert(`Error: ${e.message}`);
        } finally {
            setActingId(null);
            setConfirmModal({ isOpen: false, queueId: null });
        }
    };

    return (
        <div className="w-full h-full flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between mb-6 shrink-0">
                <div className="flex items-center gap-3">
                    <div>
                        <h2 className="text-lg font-black text-neutral-800">Cancel Mismatches</h2>
                        <p className="text-xs text-neutral-500 mt-0.5">
                            Verify evidence slips for cancel invoices flagged with mismatches.
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    {/* Filter */}
                    <div className="flex rounded-xl overflow-hidden border border-neutral-200 bg-white text-xs font-bold">
                        {['PENDING', 'REVIEWED', 'ALL'].map(s => (
                            <button
                                key={s}
                                onClick={() => setFilter(s)}
                                className={`px-4 py-2 transition-colors ${filter === s
                                        ? 'bg-[#ee1c24] text-white'
                                        : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800'
                                    }`}
                            >
                                {s}
                            </button>
                        ))}
                    </div>
                    <button
                        onClick={fetchQueue}
                        disabled={loading}
                        className="p-2.5 bg-neutral-100 hover:bg-neutral-200 rounded-xl text-neutral-600 transition-colors"
                        title="Refresh"
                    >
                        <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                    </button>
                </div>
            </div>

            {/* Table */}
            <div className="flex-1 bg-white rounded-2xl border border-neutral-200 overflow-hidden flex flex-col">
                {loading ? (
                    <div className="flex-1 flex items-center justify-center text-neutral-400 font-bold gap-3">
                        <RefreshCw size={18} className="animate-spin" /> Loading queue...
                    </div>
                ) : items.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-neutral-400 gap-3 p-8">
                        <CheckCircle2 size={40} className="text-emerald-300" />
                        <p className="font-bold text-lg">All clear â€” no items in queue.</p>
                        <p className="text-sm">No slips are currently {filter === 'ALL' ? 'in the system' : `in ${filter} status`}.</p>
                    </div>
                ) : (
                    <div className="overflow-y-auto custom-scrollbar">
                        <table className="w-full text-sm">
                            <thead className="bg-neutral-50 border-b border-neutral-200 sticky top-0 z-10">
                                <tr>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Invoice ID</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Date / SBU</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Mismatch Warning</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Evidence Slips</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Status</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Submitted</th>
                                    <th className="text-left px-5 py-3.5 text-[10px] font-black uppercase tracking-widest text-neutral-500">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                                {items.map(item => {
                                    const cfg = statusConfig[item.status] || statusConfig.PENDING;
                                    const StatusIcon = cfg.icon;
                                    const isActing = actingId === item.queue_id;
                                    const slips = item.uploaded_slips || [];

                                    return (
                                        <tr key={item.queue_id} className="hover:bg-neutral-50/60 transition-colors group">
                                            {/* Invoice ID */}
                                            <td className="px-5 py-4 font-mono text-neutral-800 font-bold">
                                                {item.invoice_id}
                                            </td>

                                            {/* Session Date / SBU */}
                                            <td className="px-5 py-4">
                                                <div className="text-neutral-600 font-mono text-xs font-bold">{item.session_date}</div>
                                                <div className="text-neutral-500 text-[10px] mt-0.5 font-semibold">{getSbuLabel(item.sbu, item.branch)}</div>
                                            </td>

                                            {/* Mismatch Warning */}
                                            <td className="px-5 py-4 text-red-600 font-medium text-xs">
                                                {item.mismatch_note}
                                            </td>

                                            {/* Evidence Slips */}
                                            <td className="px-5 py-4">
                                                <div className="flex gap-2">
                                                    {slips.map((s, idx) => (
                                                        <button
                                                            key={idx}
                                                            onClick={() => setPreviewUrl(s.url || s.file_url)}
                                                            className="flex items-center gap-1 p-1.5 px-2 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors text-xs font-bold"
                                                            title={s.filename || "View slip"}
                                                        >
                                                            <Eye size={12} /> Slip {idx + 1}
                                                        </button>
                                                    ))}
                                                </div>
                                            </td>

                                            {/* Status badge */}
                                            <td className="px-5 py-4">
                                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-black uppercase tracking-wide ${cfg.color}`}>
                                                    <StatusIcon size={11} />
                                                    {cfg.label}
                                                </span>
                                                {item.reviewed_by && (
                                                    <div className="text-[10px] text-neutral-400 mt-1">by {item.reviewed_by}</div>
                                                )}
                                            </td>

                                            {/* Submitted at */}
                                            <td className="px-5 py-4 text-xs text-neutral-500">
                                                {item.created_at ? new Date(item.created_at).toLocaleString('en-GB', {
                                                    day: '2-digit', month: 'short', year: 'numeric',
                                                    hour: '2-digit', minute: '2-digit'
                                                }) : 'â€”'}
                                            </td>

                                            {/* Action buttons */}
                                            <td className="px-5 py-4">
                                                {item.status === 'PENDING' && !canApprove ? (
                                                    <span className="text-neutral-400 text-xs italic">View only</span>
                                                ) : item.status === 'PENDING' ? (
                                                    <button
                                                        onClick={() => confirmAction(item.queue_id)}
                                                        disabled={isActing}
                                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-[11px] font-black uppercase tracking-wide transition-colors disabled:opacity-50 shadow-sm"
                                                    >
                                                        <CheckCircle2 size={12} />
                                                        {isActing ? 'Processing...' : 'Mark Reviewed'}
                                                    </button>
                                                ) : (
                                                    <span className="text-neutral-400 text-xs italic">Reviewed</span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Slip preview modal */}
            {previewUrl && (
                <div
                    className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
                    onClick={() => setPreviewUrl(null)}
                >
                    <div
                        className="relative bg-white rounded-2xl overflow-hidden max-w-2xl max-h-[90vh] shadow-2xl"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between p-4 border-b border-neutral-200">
                            <h3 className="font-black text-neutral-800 flex items-center gap-2">
                                <Eye size={16} className="text-blue-500" /> Slip Preview
                            </h3>
                            <button
                                onClick={() => setPreviewUrl(null)}
                                className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 transition-colors"
                            >
                                <XCircle size={18} />
                            </button>
                        </div>
                        <div className="p-4 overflow-auto max-h-[75vh]">
                            {previewUrl.match(/\.(pdf)$/i) ? (
                                <iframe
                                    src={previewUrl}
                                    className="w-full h-[600px] border-0 rounded-lg"
                                    title="Slip PDF"
                                />
                            ) : (
                                <img
                                    src={previewUrl}
                                    alt="Slip Preview"
                                    className="max-w-full object-contain rounded-lg"
                                />
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Confirmation Modal */}
            <ConfirmActionModal
                isOpen={confirmModal.isOpen}
                title="Mark as Reviewed"
                message="Have you verified the evidence slips? Confirm to mark this mismatch as reviewed."
                confirmText="Mark Reviewed"
                intent="info"
                isProcessing={actingId !== null}
                onConfirm={executeAction}
                onCancel={() => setConfirmModal({ isOpen: false, queueId: null })}
            />
        </div>
    );
}
