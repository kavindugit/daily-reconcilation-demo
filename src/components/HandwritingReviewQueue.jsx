'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { canApprove as canApproveRole } from '../utils/permissions';
import { CheckCircle2, XCircle, Clock, Eye, RefreshCw, AlertTriangle } from 'lucide-react';
import ConfirmActionModal from './ConfirmActionModal';

// Converts raw sbu + branch into a human-readable display label.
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
    PENDING: { label: 'Pending Review', color: 'text-amber-800 bg-amber-50 border-amber-200', icon: Clock },
    ACCEPTED: { label: 'Accepted', color: 'text-emerald-800 bg-emerald-50 border-emerald-200', icon: CheckCircle2 },
    REJECTED: { label: 'Rejected', color: 'text-red-700 bg-red-50 border-red-200', icon: XCircle },
};

const getFraudTypeBadge = (item) => {
    const isDigital = item.extracted_data?.fraud_type === 'DIGITAL_MANIPULATION'
        || (item.suspected_fields || []).some(f => f.startsWith('[DIGITAL]'));
    if (isDigital) {
        return { label: 'Digital Manipulation', color: 'text-red-800 bg-red-50 border-red-200' };
    }
    return { label: 'Handwriting', color: 'text-amber-800 bg-amber-50 border-amber-200' };
};

const categoryLabels = {
    cash: 'Cash',
    card: 'Card',
    amex: 'AMEX',
    credit: 'Credit',
    driver_commission: 'Driver Commission',
    cancel: 'Cancel',
};


export default function HandwritingReviewQueue({ reviewerUsername = 'admin@kth' }) {
    // Only accountant_higher / superadmin can accept or reject; others are view-only.
    const canApprove = canApproveRole();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('PENDING');
    const [actingId, setActingId] = useState(null);   // queue_id being processed
    const [previewUrl, setPreviewUrl] = useState(null);
    const [confirmModal, setConfirmModal] = useState({ isOpen: false, action: null, queueId: null, item: null });

    const fetchQueue = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/v2/auditor/handwriting-review-queue?status=${filter}`);
            if (res.ok) setItems(await res.json());
        } catch (e) {
            console.error('Failed to fetch handwriting review queue', e);
        } finally {
            setLoading(false);
        }
    }, [filter]);

    useEffect(() => { fetchQueue(); }, [fetchQueue]);

    const confirmAction = (queueId, action, item = null) => {
        setConfirmModal({ isOpen: true, action, queueId, item });
    };

    const executeAction = async () => {
        const { action, queueId } = confirmModal;
        setActingId(queueId);
        try {
            const formData = new FormData();
            formData.append('reviewed_by', reviewerUsername);
            const res = await fetch(`/api/v2/auditor/handwriting-review-queue/${queueId}/${action}`, {
                method: 'POST',
                body: formData,
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || 'Request failed');

            if (action === 'accept' && data.session_status) {
                toast.success(`Slip accepted. Session status is now: ${data.session_status}`);
            } else {
                toast.info('Slip permanently rejected and deleted.');
            }
            fetchQueue();
        } catch (e) {
            toast.error(`Error: ${e.message}`);
        } finally {
            setActingId(null);
            setConfirmModal({ isOpen: false, action: null, queueId: null, item: null });
        }
    };

    return (
        <div className="w-full h-full flex flex-col">
            <ToastContainer position="top-right" autoClose={4000} />
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5 shrink-0">
                <div>
                    <h2 className="text-lg font-black text-neutral-900 uppercase tracking-tight">Fraud Guard Review Queue</h2>
                    <p className="text-xs text-neutral-500 mt-0.5">
                        Slips rejected by the OCR fraud guard â€” review and decide.
                    </p>
                </div>
                <div className="flex items-center gap-2.5">
                    {/* Filter */}
                    <div className="flex rounded-lg overflow-hidden border border-neutral-200 bg-white text-xs font-bold">
                        {['PENDING', 'ACCEPTED', 'REJECTED', 'ALL'].map(s => (
                            <button
                                key={s}
                                type="button"
                                aria-pressed={filter === s}
                                onClick={() => setFilter(s)}
                                className={`px-3.5 py-2 transition-colors kth-focus-ring ${filter === s
                                        ? 'bg-[#ee1c24] text-white'
                                        : 'text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900'
                                    }`}
                            >
                                {s}
                            </button>
                        ))}
                    </div>
                    <button
                        type="button"
                        onClick={fetchQueue}
                        disabled={loading}
                        aria-label="Refresh fraud review queue"
                        className="p-2 bg-white border border-neutral-300 hover:bg-neutral-100 rounded-lg text-neutral-700 transition-colors kth-focus-ring"
                        title="Refresh"
                    >
                        <RefreshCw size={15} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
                    </button>
                </div>
            </div>

            {/* Table */}
            <div className="flex-1 erp-panel overflow-hidden flex flex-col">
                {loading ? (
                    <div className="flex-1 flex items-center justify-center text-neutral-500 font-bold gap-2.5 text-sm">
                        <RefreshCw size={16} className="animate-spin" aria-hidden="true" /> Loading queue...
                    </div>
                ) : items.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-neutral-500 gap-2 p-8">
                        <CheckCircle2 size={34} className="text-emerald-500" aria-hidden="true" />
                        <p className="font-black text-base text-neutral-800 uppercase tracking-tight">All clear â€” no items in queue</p>
                        <p className="text-xs text-neutral-500">No slips are currently {filter === 'ALL' ? 'in the system' : `in ${filter} status`}.</p>
                    </div>
                ) : (
                    <div className="overflow-y-auto custom-scrollbar">
                        <table className="w-full text-sm border-collapse">
                            <thead className="bg-neutral-50 border-b border-neutral-200 sticky top-0 z-10">
                                <tr>
                                    <th className="erp-th text-left px-4 py-3">Slip</th>
                                    <th className="erp-th text-left px-4 py-3">Date</th>
                                    <th className="erp-th text-left px-4 py-3">SBU</th>
                                    <th className="erp-th text-left px-4 py-3">Category</th>
                                    <th className="erp-th text-right px-4 py-3">Amount</th>
                                    <th className="erp-th text-left px-4 py-3">Suspected Fields</th>
                                    <th className="erp-th text-left px-4 py-3">Status</th>
                                    <th className="erp-th text-left px-4 py-3">Submitted</th>
                                    <th className="erp-th text-left px-4 py-3">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                                {items.map(item => {
                                    const cfg = statusConfig[item.status] || statusConfig.PENDING;
                                    const StatusIcon = cfg.icon;
                                    const rawAmt = item.extracted_data?.amount;
                                    const amt = rawAmt != null ? parseFloat(String(rawAmt).replace(/,/g, '')) : null;
                                    const isActing = actingId === item.queue_id;

                                    return (
                                        <tr key={item.queue_id} className="hover:bg-neutral-50 transition-colors">
                                            {/* Slip filename + view */}
                                            <td className="px-4 py-3.5">
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setPreviewUrl(item.file_url)}
                                                        aria-label={`View slip image ${item.filename}`}
                                                        className="p-1.5 rounded-lg bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 transition-colors kth-focus-ring"
                                                        title="View slip image"
                                                    >
                                                        <Eye size={13} aria-hidden="true" />
                                                    </button>
                                                    <span className="font-semibold text-xs text-neutral-800 max-w-[160px] truncate" title={item.filename}>
                                                        {item.filename}
                                                    </span>
                                                </div>
                                            </td>

                                            {/* Session date */}
                                            <td className="px-4 py-3.5 text-neutral-700 font-mono tabular-nums text-xs font-bold whitespace-nowrap">
                                                {item.session_date || 'â€”'}
                                            </td>

                                            {/* SBU */}
                                            <td className="px-4 py-3.5">
                                                <span className="text-neutral-800 font-semibold text-xs">
                                                    {getSbuLabel(item.sbu, item.extracted_data?.uploader_branch)}
                                                </span>
                                            </td>

                                            {/* Category */}
                                            <td className="px-4 py-3.5">
                                                <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-200">
                                                    {categoryLabels[item.payment_method] || item.payment_method || 'â€”'}
                                                </span>
                                            </td>

                                            {/* Amount */}
                                            <td className="px-4 py-3.5 text-right font-mono tabular-nums text-xs font-bold text-neutral-900 whitespace-nowrap">
                                                {amt != null ? `LKR ${amt.toLocaleString('en-LK', { minimumFractionDigits: 2 })}` : 'â€”'}
                                            </td>

                                            {/* Suspected fields */}
                                            <td className="px-4 py-3.5">
                                                <div className="flex flex-wrap gap-1">
                                                    {(item.suspected_fields || []).length > 0 ? (
                                                        item.suspected_fields.map(f => (
                                                            <span key={f} className="erp-badge bg-red-50 border-red-200 text-red-700">
                                                                <AlertTriangle size={9} aria-hidden="true" /> {f}
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <span className="text-neutral-400 text-xs">Unknown</span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* Status badge */}
                                            <td className="px-4 py-3.5">
                                                <span className={`erp-badge ${cfg.color}`}>
                                                    <StatusIcon size={11} aria-hidden="true" />
                                                    {cfg.label}
                                                </span>
                                                {item.reviewed_by && (
                                                    <div className="text-[10px] text-neutral-500 mt-1">by {item.reviewed_by}</div>
                                                )}
                                            </td>

                                            {/* Submitted at */}
                                            <td className="px-4 py-3.5 text-xs text-neutral-500 tabular-nums whitespace-nowrap">
                                                {item.created_at ? new Date(item.created_at).toLocaleString('en-GB', {
                                                    day: '2-digit', month: 'short', year: 'numeric',
                                                    hour: '2-digit', minute: '2-digit'
                                                }) : 'â€”'}
                                            </td>

                                            {/* Action buttons */}
                                            <td className="px-4 py-3.5">
                                                {item.status === 'PENDING' && !canApprove ? (
                                                    <span className="text-neutral-400 text-xs">View only</span>
                                                ) : item.status === 'PENDING' ? (
                                                    <div className="flex items-center gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => confirmAction(item.queue_id, 'accept', item)}
                                                            disabled={isActing}
                                                            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold uppercase tracking-wide transition-colors disabled:opacity-50 kth-focus-ring"
                                                        >
                                                            <CheckCircle2 size={12} aria-hidden="true" />
                                                            {isActing && confirmModal.action === 'accept' ? 'Processing...' : 'Accept'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => confirmAction(item.queue_id, 'reject', item)}
                                                            disabled={isActing}
                                                            className="flex items-center gap-1 px-2.5 py-1.5 bg-[#ee1c24] hover:bg-[#d0141b] text-white rounded-lg text-[11px] font-bold uppercase tracking-wide transition-colors disabled:opacity-50 kth-focus-ring"
                                                        >
                                                            <XCircle size={12} aria-hidden="true" />
                                                            {isActing ? '...' : 'Reject'}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <span className="text-neutral-400 text-xs">Reviewed</span>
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
                    role="dialog"
                    aria-modal="true"
                    aria-label="Slip preview"
                    className="fixed inset-0 z-50 bg-neutral-900/65 flex items-center justify-center p-4"
                    onClick={() => setPreviewUrl(null)}
                >
                    <div
                        className="relative bg-white rounded-xl overflow-hidden max-w-2xl max-h-[90vh] shadow-xl border border-neutral-200"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="h-1 bg-[#ee1c24]" />
                        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
                            <h3 className="font-black text-sm uppercase tracking-tight text-neutral-900 flex items-center gap-2">
                                <Eye size={15} className="text-neutral-600" aria-hidden="true" /> Slip Preview
                            </h3>
                            <button
                                type="button"
                                aria-label="Close slip preview"
                                onClick={() => setPreviewUrl(null)}
                                className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 transition-colors kth-focus-ring"
                            >
                                <XCircle size={17} aria-hidden="true" />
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
                                    alt="Rejected slip"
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
                title={confirmModal.action === 'accept' ? 'Bank & Payment Verification Required' : 'Reject Slip'}
                message={confirmModal.action === 'accept'
                    ? 'Please check the bank account statement and verify that this payment has been genuinely received and credited to the correct account before accepting this slip into the reconciliation session.'
                    : 'Are you sure you want to permanently reject this slip? The file will be deleted and cannot be recovered.'}
                details={confirmModal.action === 'accept' && confirmModal.item ? [
                    { label: 'Bank Account No.', value: confirmModal.item.extracted_data?.account_no || 'Not detected (Verify on slip)' },
                    { label: 'Payment Amount', value: confirmModal.item.extracted_data?.amount != null ? `LKR ${parseFloat(String(confirmModal.item.extracted_data.amount).replace(/,/g, '')).toLocaleString('en-LK', { minimumFractionDigits: 2 })}` : 'â€”' },
                    { label: 'Reference No.', value: confirmModal.item.extracted_data?.reference_no || 'â€”' },
                    { label: 'Category / SBU', value: `${categoryLabels[confirmModal.item.payment_method] || confirmModal.item.payment_method || 'â€”'} â€¢ ${getSbuLabel(confirmModal.item.sbu, confirmModal.item.extracted_data?.uploader_branch)}` },
                ] : null}
                requireCheckbox={confirmModal.action === 'accept'}
                checkboxLabel="I have checked the bank account and verified that this payment is received."
                confirmText={confirmModal.action === 'accept' ? 'Verified & Accept' : 'Reject & Delete'}
                intent={confirmModal.action === 'accept' ? 'success' : 'danger'}
                isProcessing={actingId !== null}
                onConfirm={executeAction}
                onCancel={() => setConfirmModal({ isOpen: false, action: null, queueId: null, item: null })}
            />
        </div>
    );
}
