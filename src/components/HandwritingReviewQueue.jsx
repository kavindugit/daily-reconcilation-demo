'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { canApprove as canApproveRole } from '../utils/permissions';
import { CheckCircle2, XCircle, Clock, Eye, RefreshCw, AlertTriangle } from 'lucide-react';
import ConfirmActionModal from './ConfirmActionModal';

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
  return globalLabels[sbu] || (sbu ? sbu.charAt(0).toUpperCase() + sbu.slice(1) : '—');
};

const statusConfig = {
  PENDING: { label: 'Pending Review', color: 'text-amber-800 bg-amber-50 border-amber-200', icon: Clock },
  ACCEPTED: { label: 'Accepted', color: 'text-emerald-800 bg-emerald-50 border-emerald-200', icon: CheckCircle2 },
  REJECTED: { label: 'Rejected', color: 'text-rose-700 bg-rose-50 border-rose-200', icon: XCircle },
};

const categoryLabels = {
  cash: 'Cash',
  card: 'Card',
  amex: 'AMEX',
  credit: 'Credit',
  driver_commission: 'Driver Comm.',
  cancel: 'Cancel',
};

export default function HandwritingReviewQueue({ reviewerUsername = 'admin@demo' }) {
  const canApprove = canApproveRole();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('PENDING');
  const [actingId, setActingId] = useState(null);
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

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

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
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5 shrink-0 pb-4 border-b border-slate-200/80">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">Fraud Guard Review Queue</h2>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Slips flagged by the OCR fraud guard — verify bank credit before accepting or rejecting.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="flex rounded-lg overflow-hidden border border-slate-200 bg-white text-xs font-semibold">
            {['PENDING', 'ACCEPTED', 'REJECTED', 'ALL'].map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={filter === s}
                onClick={() => setFilter(s)}
                className={`px-3.5 py-2 transition-colors app-focus-ring ${
                  filter === s
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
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
            className="p-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-slate-600 transition-colors app-focus-ring"
            title="Refresh"
          >
            <RefreshCw size={15} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="flex-1 erp-panel overflow-hidden flex flex-col">
        {loading ? (
          <div className="flex-1 flex items-center justify-center text-slate-400 font-semibold gap-2.5 py-16 text-sm">
            <RefreshCw size={16} className="animate-spin" aria-hidden="true" /> Loading queue...
          </div>
        ) : items.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-500 gap-2 p-12">
            <CheckCircle2 size={36} className="text-emerald-500" aria-hidden="true" />
            <p className="font-bold text-base text-slate-800">All clear — no items in queue</p>
            <p className="text-xs text-slate-500">
              No slips are currently {filter === 'ALL' ? 'in the system' : `in ${filter} status`}.
            </p>
          </div>
        ) : (
          <div className="overflow-y-auto custom-scrollbar">
            <table className="w-full table-fixed text-xs border-collapse">
              <colgroup>
                <col className="w-[16%]" />
                <col className="w-[13%]" />
                <col className="w-[9%]" />
                <col className="w-[12%]" />
                <col className="w-[15%]" />
                <col className="w-[12%]" />
                <col className="w-[10%]" />
                <col className="w-[13%]" />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr>
                  <th scope="col" className="erp-th text-left px-3 py-3">Slip</th>
                  <th scope="col" className="erp-th text-left px-3 py-3">Date / SBU</th>
                  <th scope="col" className="erp-th text-left px-3 py-3">Category</th>
                  <th scope="col" className="erp-th text-right px-3 py-3">Amount</th>
                  <th scope="col" className="erp-th text-left px-3 py-3">Suspected Fields</th>
                  <th scope="col" className="erp-th text-left px-3 py-3">Status</th>
                  <th scope="col" className="erp-th text-left px-3 py-3">Submitted</th>
                  <th scope="col" className="erp-th text-right px-3 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const cfg = statusConfig[item.status] || statusConfig.PENDING;
                  const StatusIcon = cfg.icon;
                  const rawAmt = item.extracted_data?.amount;
                  const amt = rawAmt != null ? parseFloat(String(rawAmt).replace(/,/g, '')) : null;
                  const isActing = actingId === item.queue_id;

                  return (
                    <tr key={item.queue_id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Slip filename + view */}
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={() => setPreviewUrl(item.file_url)}
                            aria-label={`View slip image ${item.filename}`}
                            className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 transition-colors shrink-0 app-focus-ring"
                            title="View slip image"
                          >
                            <Eye size={13} aria-hidden="true" />
                          </button>
                          <span className="font-semibold text-xs text-slate-800 truncate" title={item.filename}>
                            {item.filename}
                          </span>
                        </div>
                      </td>

                      {/* Session date / SBU */}
                      <td className="px-3 py-3">
                        <div className="text-slate-800 font-mono tabular-nums text-xs font-bold">
                          {item.session_date || '—'}
                        </div>
                        <div className="text-slate-500 text-[11px] font-medium truncate mt-0.5">
                          {getSbuLabel(item.sbu, item.extracted_data?.uploader_branch)}
                        </div>
                      </td>

                      {/* Category */}
                      <td className="px-3 py-3">
                        <span className="erp-badge bg-slate-100 text-slate-700 border-slate-200">
                          {categoryLabels[item.payment_method] || item.payment_method || '—'}
                        </span>
                      </td>

                      {/* Amount */}
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-xs font-bold text-slate-900">
                        {amt != null ? `LKR ${amt.toLocaleString('en-LK', { minimumFractionDigits: 2 })}` : '—'}
                      </td>

                      {/* Suspected fields */}
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(item.suspected_fields || []).length > 0 ? (
                            item.suspected_fields.map((f) => (
                              <span key={f} className="erp-badge bg-rose-50 border-rose-200 text-rose-700">
                                <AlertTriangle size={9} aria-hidden="true" /> {f}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400 text-xs">Unknown</span>
                          )}
                        </div>
                      </td>

                      {/* Status badge */}
                      <td className="px-3 py-3">
                        <span className={`erp-badge ${cfg.color}`}>
                          <StatusIcon size={11} aria-hidden="true" />
                          {cfg.label}
                        </span>
                        {item.reviewed_by && (
                          <div className="text-[10px] text-slate-400 mt-1 truncate" title={item.reviewed_by}>
                            by {item.reviewed_by}
                          </div>
                        )}
                      </td>

                      {/* Submitted at */}
                      <td className="px-3 py-3 text-[11px] text-slate-500 tabular-nums">
                        {item.created_at
                          ? new Date(item.created_at).toLocaleString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—'}
                      </td>

                      {/* Action buttons */}
                      <td className="px-3 py-3 text-right">
                        {item.status === 'PENDING' && !canApprove ? (
                          <span className="text-slate-400 text-xs">View only</span>
                        ) : item.status === 'PENDING' ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => confirmAction(item.queue_id, 'accept', item)}
                              disabled={isActing}
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 app-focus-ring"
                            >
                              <CheckCircle2 size={12} aria-hidden="true" />
                              {isActing && confirmModal.action === 'accept' ? '...' : 'Accept'}
                            </button>
                            <button
                              type="button"
                              onClick={() => confirmAction(item.queue_id, 'reject', item)}
                              disabled={isActing}
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 app-focus-ring"
                            >
                              <XCircle size={12} aria-hidden="true" />
                              {isActing ? '...' : 'Reject'}
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-xs">Reviewed</span>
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
          className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div
            className="relative bg-white rounded-xl overflow-hidden max-w-2xl max-h-[90vh] shadow-xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-1 bg-blue-600" />
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Eye size={15} className="text-blue-600" aria-hidden="true" /> Slip Preview
              </h3>
              <button
                type="button"
                aria-label="Close slip preview"
                onClick={() => setPreviewUrl(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors app-focus-ring"
              >
                <XCircle size={17} aria-hidden="true" />
              </button>
            </div>
            <div className="p-4 overflow-auto max-h-[75vh]">
              {previewUrl.match(/\.(pdf)$/i) ? (
                <iframe src={previewUrl} className="w-full h-[600px] border-0 rounded-lg" title="Slip PDF" />
              ) : (
                <img src={previewUrl} alt="Rejected slip" className="max-w-full object-contain rounded-lg" />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmActionModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.action === 'accept' ? 'Bank & Payment Verification Required' : 'Reject Slip'}
        message={
          confirmModal.action === 'accept'
            ? 'Please check the bank account statement and verify that this payment has been genuinely received and credited to the correct account before accepting this slip into the reconciliation session.'
            : 'Are you sure you want to permanently reject this slip? The file will be deleted and cannot be recovered.'
        }
        details={
          confirmModal.action === 'accept' && confirmModal.item
            ? [
                {
                  label: 'Bank Account No.',
                  value: confirmModal.item.extracted_data?.account_no || 'Not detected (Verify on slip)',
                },
                {
                  label: 'Payment Amount',
                  value:
                    confirmModal.item.extracted_data?.amount != null
                      ? `LKR ${parseFloat(String(confirmModal.item.extracted_data.amount).replace(/,/g, '')).toLocaleString(
                          'en-LK',
                          { minimumFractionDigits: 2 }
                        )}`
                      : '—',
                },
                { label: 'Reference No.', value: confirmModal.item.extracted_data?.reference_no || '—' },
                {
                  label: 'Category / SBU',
                  value: `${categoryLabels[confirmModal.item.payment_method] || confirmModal.item.payment_method || '—'} · ${getSbuLabel(
                    confirmModal.item.sbu,
                    confirmModal.item.extracted_data?.uploader_branch
                  )}`,
                },
              ]
            : null
        }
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
