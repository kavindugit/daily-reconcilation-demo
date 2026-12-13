'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { canApprove as canApproveRole } from '../utils/permissions';
import { CheckCircle2, Clock, Eye, RefreshCw, XCircle } from 'lucide-react';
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
  PENDING: { label: 'Pending Review', color: 'text-amber-700 bg-amber-50 border-amber-200', icon: Clock },
  REVIEWED: { label: 'Reviewed', color: 'text-emerald-700 bg-emerald-50 border-emerald-200', icon: CheckCircle2 },
};

export default function CancelMismatchQueue({ reviewerUsername = 'accountant@demo' }) {
  const canApprove = canApproveRole();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('PENDING');
  const [actingId, setActingId] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, queueId: null });

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/v2/reconciliation/cancel-mismatches');
      if (res.ok) {
        const data = await res.json();
        const filtered = filter === 'ALL' ? data : data.filter((d) => d.status === filter);
        setItems(filtered);
      }
    } catch (e) {
      console.error('Failed to fetch cancel mismatches queue', e);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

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
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5 shrink-0 pb-4 border-b border-slate-200/80">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">Cancellation Discrepancies</h2>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Verify evidence slips for cancelled invoices flagged with discrepancies.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="flex rounded-lg overflow-hidden border border-slate-200 bg-white text-xs font-semibold">
            {['PENDING', 'REVIEWED', 'ALL'].map((s) => (
              <button
                key={s}
                type="button"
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
            className="p-2 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-slate-600 transition-colors app-focus-ring"
            title="Refresh"
            aria-label="Refresh cancellation discrepancies"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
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
                <col className="w-[10%]" />
                <col className="w-[13%]" />
                <col className="w-[23%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
                <col className="w-[13%]" />
                <col className="w-[13%]" />
              </colgroup>
              <thead className="sticky top-0 z-10">
                <tr>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Invoice ID</th>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Date / SBU</th>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Mismatch Warning</th>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Evidence Slips</th>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Status</th>
                  <th scope="col" className="erp-th text-left px-3.5 py-3">Submitted</th>
                  <th scope="col" className="erp-th text-right px-3.5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => {
                  const cfg = statusConfig[item.status] || statusConfig.PENDING;
                  const StatusIcon = cfg.icon;
                  const isActing = actingId === item.queue_id;
                  const slips = item.uploaded_slips || [];

                  return (
                    <tr key={item.queue_id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-3.5 py-3 font-mono text-slate-900 font-bold tabular-nums truncate">
                        {item.invoice_id}
                      </td>

                      <td className="px-3.5 py-3">
                        <div className="text-slate-800 font-mono text-xs font-bold tabular-nums">{item.session_date}</div>
                        <div className="text-slate-500 text-[11px] mt-0.5 font-medium truncate">
                          {getSbuLabel(item.sbu, item.branch)}
                        </div>
                      </td>

                      <td className="px-3.5 py-3 text-rose-700 font-medium leading-snug break-words">
                        {item.mismatch_note}
                      </td>

                      <td className="px-3.5 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {slips.map((s, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setPreviewUrl(s.url || s.file_url)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 hover:bg-blue-100 transition-colors text-[11px] font-semibold app-focus-ring"
                              title={s.filename || 'View slip'}
                            >
                              <Eye size={12} aria-hidden="true" /> Slip {idx + 1}
                            </button>
                          ))}
                        </div>
                      </td>

                      <td className="px-3.5 py-3">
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

                      <td className="px-3.5 py-3 text-[11px] text-slate-500 tabular-nums">
                        {item.created_at
                          ? new Date(item.created_at).toLocaleString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '—'}
                      </td>

                      <td className="px-3.5 py-3 text-right">
                        {item.status === 'PENDING' && !canApprove ? (
                          <span className="text-slate-400 text-xs">View only</span>
                        ) : item.status === 'PENDING' ? (
                          <button
                            type="button"
                            onClick={() => confirmAction(item.queue_id)}
                            disabled={isActing}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-semibold transition-colors disabled:opacity-50 shadow-sm app-focus-ring"
                          >
                            <CheckCircle2 size={12} aria-hidden="true" />
                            {isActing ? 'Saving...' : 'Mark Reviewed'}
                          </button>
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
          className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div
            className="relative bg-white rounded-2xl overflow-hidden max-w-2xl max-h-[90vh] shadow-xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Eye size={16} className="text-blue-600" aria-hidden="true" /> Slip Preview
              </h3>
              <button
                type="button"
                aria-label="Close slip preview"
                onClick={() => setPreviewUrl(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition-colors app-focus-ring"
              >
                <XCircle size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="p-4 overflow-auto max-h-[75vh]">
              {previewUrl.match(/\.(pdf)$/i) ? (
                <iframe src={previewUrl} className="w-full h-[600px] border-0 rounded-lg" title="Slip PDF" />
              ) : (
                <img src={previewUrl} alt="Slip Preview" className="max-w-full object-contain rounded-lg" />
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
