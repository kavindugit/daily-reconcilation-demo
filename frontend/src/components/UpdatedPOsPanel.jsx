import React, { useState, useEffect, useCallback } from 'react';
import {
  Search, RefreshCw, FileDiff,
  ArrowUpRight, ArrowDownRight, ChevronRight, X, ExternalLink,
  Calendar, Building2, User, CheckCircle2, AlertCircle, Package,
  FileText, Layers, ArrowRight, Clock, Filter
} from 'lucide-react';

const API = '/api';

const formatLkr = (val, showSign = false) => {
  if (val == null || Number.isNaN(Number(val))) return '—';
  const num = Number(val);
  const absFormatted = Math.abs(num).toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (showSign) {
    if (num > 0.005) return `+LKR ${absFormatted}`;
    if (num < -0.005) return `-LKR ${absFormatted}`;
    return `LKR ${absFormatted}`;
  }
  return `${num < 0 ? '-' : ''}LKR ${absFormatted}`;
};

const formatNum = (val) => {
  if (val == null || Number.isNaN(Number(val))) return '—';
  const n = Number(val);
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 3 });
};

const formatDateTime = (iso) => {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
};

const formatBranchLabel = (branch) => {
  if (!branch) return 'HQ / Unassigned';
  const map = {
    borella: 'Borella',
    maradana: 'Maradana',
    panchikawatta: 'Panchikawaththa',
    panchikawaththa: 'Panchikawaththa',
    spareparts: 'Spare Parts',
    unassigned: 'HQ / Unassigned',
  };
  return map[String(branch).toLowerCase()] || branch;
};

const ChangeTypeBadge = ({ type }) => {
  const t = String(type || '').toUpperCase();
  if (t === 'REMOVED') {
    return (
      <span className="erp-badge bg-red-50 text-red-700 border-red-200">
        Removed (0 Qty)
      </span>
    );
  }
  if (t === 'QTY') {
    return (
      <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
        Qty Changed
      </span>
    );
  }
  if (t === 'PRICE') {
    return (
      <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
        Price Changed
      </span>
    );
  }
  return (
    <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
      Adjusted
    </span>
  );
};

// ── Table Skeleton Loader (Zero CLS) ─────────────────────────────────────────
const TableSkeletonRows = () => (
  <div className="divide-y divide-neutral-200" role="status" aria-label="Loading updated purchase orders">
    {Array.from({ length: 5 }).map((_, idx) => (
      <div key={idx} className="px-5 py-4 grid grid-cols-7 gap-4 items-center">
        <div className="h-4 w-24 bg-neutral-100 rounded" />
        <div className="space-y-1.5">
          <div className="h-3.5 w-36 bg-neutral-100 rounded" />
          <div className="h-3 w-20 bg-neutral-100 rounded" />
        </div>
        <div className="space-y-1.5">
          <div className="h-3.5 w-28 bg-neutral-100 rounded" />
          <div className="h-3 w-24 bg-neutral-100 rounded" />
        </div>
        <div className="h-5 w-24 bg-neutral-100 rounded-md" />
        <div className="h-4 w-24 bg-neutral-100 rounded ml-auto" />
        <div className="h-3.5 w-28 bg-neutral-100 rounded" />
        <div className="h-7 w-20 bg-neutral-100 rounded-lg ml-auto" />
      </div>
    ))}
    <span className="sr-only">Loading updated purchase orders…</span>
  </div>
);

// ── PO Change Details Slide-Over Drawer ───────────────────────────────────────
const PoChangeDetailDrawer = ({ po, onClose, onOpenInvoice }) => {
  useEffect(() => {
    if (!po) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [po, onClose]);

  if (!po) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-neutral-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="po-change-drawer-title"
    >
      {/* Backdrop */}
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />

      <div className="relative w-full max-w-4xl bg-white h-full border-l border-neutral-200 shadow-lg flex flex-col z-10 overflow-hidden transition-transform duration-150 ease-out">
        {/* Top KTH Brand Stripe */}
        <div className="h-1 bg-[#ee1c24] shrink-0" />

        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 bg-white flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 bg-neutral-100 border border-neutral-200 text-neutral-800 rounded-lg flex items-center justify-center shrink-0">
              <FileDiff size={18} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                  PO Adjustment Audit Trail
                </span>
                <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
                  {formatBranchLabel(po.branch)}
                </span>
                {po.sbu && (
                  <span className="text-[11px] font-mono font-medium text-neutral-500">
                    SBU: {po.sbu}
                  </span>
                )}
              </div>
              <h2
                id="po-change-drawer-title"
                className="text-lg font-bold text-neutral-900 tracking-tight flex flex-wrap items-center gap-2"
              >
                <span className="font-mono">{po.po_number}</span>
                <span className="text-neutral-300 font-normal">/</span>
                <span className="truncate">{po.supplier_name}</span>
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PO adjustment drawer"
            className="p-2 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 rounded-lg transition-colors shrink-0 kth-focus-ring"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-neutral-50/70 custom-scrollbar">
          {/* Linked Document Metadata Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-lg bg-white border border-neutral-200">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <FileText size={12} aria-hidden="true" /> Supplier Invoice
              </div>
              <p className="text-xs font-bold text-neutral-900 font-mono truncate">
                {po.invoice_number || '—'}
              </p>
              {po.system_invoice_number && (
                <p className="text-[11px] font-medium text-neutral-600 font-mono mt-0.5 truncate">
                  ERP: {po.system_invoice_number}
                </p>
              )}
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-neutral-200">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <Package size={12} aria-hidden="true" /> GRN &amp; Receipt Date
              </div>
              <p className="text-xs font-bold text-neutral-900 font-mono truncate">
                {po.grn_number || 'Not Generated'}
              </p>
              <p className="text-[11px] font-medium text-neutral-600 font-mono tabular-nums mt-0.5 flex items-center gap-1">
                <Calendar size={11} aria-hidden="true" /> {po.grn_date || '—'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-neutral-200">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <User size={12} aria-hidden="true" /> Updated By
              </div>
              <p className="text-xs font-bold text-neutral-900 truncate">
                {po.updated_by || 'Auto Sync'}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 tabular-nums mt-0.5">
                {po.adjustment_count} sync event{po.adjustment_count === 1 ? '' : 's'}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-white border border-neutral-200">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                <Clock size={12} aria-hidden="true" /> Last Modified
              </div>
              <p className="text-xs font-bold text-neutral-900 tabular-nums">
                {formatDateTime(po.last_updated_at)}
              </p>
              <p className="text-[11px] font-medium text-neutral-500 tabular-nums mt-0.5">
                {po.items_changed_count} line item{po.items_changed_count === 1 ? '' : 's'} affected
              </p>
            </div>
          </div>

          {/* Financial Variance Summary Strip */}
          <div
            className={`px-5 py-4 rounded-xl bg-white border border-neutral-200 border-l-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
              po.net_value_delta > 0.005
                ? 'border-l-[#ee1c24]'
                : po.net_value_delta < -0.005
                ? 'border-l-emerald-600'
                : 'border-l-neutral-400'
            }`}
          >
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Cumulative PO Variance (Affected Lines)
              </p>
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-neutral-900 tabular-nums font-mono">
                <span className="text-neutral-500 line-through">
                  {formatLkr(po.old_total_value)}
                </span>
                <ArrowRight size={14} className="text-neutral-400" aria-hidden="true" />
                <span className="text-neutral-900">
                  {formatLkr(po.new_total_value)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {po.qty_changes_count > 0 && (
                  <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
                    {po.qty_changes_count} Qty
                  </span>
                )}
                {po.price_changes_count > 0 && (
                  <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
                    {po.price_changes_count} Price
                  </span>
                )}
                {po.removed_items_count > 0 && (
                  <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                    {po.removed_items_count} Removed
                  </span>
                )}
              </div>
            </div>

            <div className="text-left md:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Net Value Impact
              </p>
              <p
                className={`text-xl font-extrabold font-mono tabular-nums mt-0.5 flex items-center md:justify-end gap-1 ${
                  po.net_value_delta > 0.005
                    ? 'text-red-700'
                    : po.net_value_delta < -0.005
                    ? 'text-emerald-700'
                    : 'text-neutral-800'
                }`}
              >
                {po.net_value_delta > 0.005 && <ArrowUpRight size={18} aria-hidden="true" />}
                {po.net_value_delta < -0.005 && <ArrowDownRight size={18} aria-hidden="true" />}
                {formatLkr(po.net_value_delta, true)}
              </p>
            </div>
          </div>

          {/* Per-Event Itemized Before vs After Tables */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-600 flex items-center gap-2">
              <Layers size={14} className="text-neutral-500" aria-hidden="true" />
              Itemized PO Changes ({(po.events || []).length} Adjustment Event{(po.events || []).length === 1 ? '' : 's'})
            </h3>

            {(po.events || []).map((ev, evIdx) => {
              const isSuccess = String(ev.erp_status || 'success').toLowerCase() !== 'error';
              return (
                <div
                  key={`${ev.invoice_id}-${ev.sent_at}-${evIdx}`}
                  className="rounded-xl bg-white border border-neutral-200 overflow-hidden"
                >
                  {/* Event Subheader */}
                  <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`erp-badge ${
                          ev.source === 'MANUAL_ADJUST'
                            ? 'bg-neutral-900 text-white border-neutral-900'
                            : 'bg-white text-neutral-700 border-neutral-300'
                        }`}
                      >
                        {ev.source === 'MANUAL_ADJUST' ? 'Manual Adjust' : 'Auto Invoice Sync'}
                      </span>
                      <span className="font-semibold text-neutral-800 tabular-nums">
                        {formatDateTime(ev.sent_at)}
                      </span>
                      <span className="text-neutral-300" aria-hidden="true">|</span>
                      <span className="text-neutral-600">
                        by <strong className="text-neutral-900">{ev.updated_by || 'Auto Sync'}</strong>
                      </span>
                      {ev.invoice_number && (
                        <>
                          <span className="text-neutral-300" aria-hidden="true">|</span>
                          <span className="font-mono font-semibold text-neutral-700">
                            Inv: {ev.invoice_number}
                          </span>
                        </>
                      )}
                    </div>

                    <span
                      className={`erp-badge ${
                        isSuccess
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {isSuccess ? <CheckCircle2 size={12} aria-hidden="true" /> : <AlertCircle size={12} aria-hidden="true" />}
                      {isSuccess ? 'Synced to WebERP' : ev.erp_status}
                    </span>
                  </div>

                  {/* Itemized Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="erp-th">
                          <th className="py-2.5 px-4">Item Code &amp; Description</th>
                          <th className="py-2.5 px-3">Change</th>
                          <th className="py-2.5 px-3 text-right">Qty (Before → After)</th>
                          <th className="py-2.5 px-3 text-right">Unit Price (Before → After)</th>
                          <th className="py-2.5 px-4 text-right">Line Total &amp; Δ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 text-xs">
                        {(ev.changes || []).map((ch, cIdx) => {
                          const qtyChanged = Math.abs(ch.qty_delta || 0) > 1e-6;
                          const priceChanged = Math.abs(ch.price_delta || 0) > 0.005;
                          const isRemoved = (ch.change_types || []).includes('REMOVED');

                          return (
                            <tr
                              key={`${ch.code}-${cIdx}`}
                              className={isRemoved ? 'bg-red-50/40' : 'hover:bg-neutral-50'}
                            >
                              <td className="py-3 px-4 align-top">
                                <div className="font-mono font-bold text-neutral-900 text-xs">
                                  {ch.code}
                                </div>
                                <div className="text-xs text-neutral-600 mt-0.5 max-w-xs">
                                  {ch.name}
                                </div>
                              </td>

                              <td className="py-3 px-3 align-top">
                                <div className="flex flex-wrap gap-1">
                                  {(ch.change_types || []).map((t) => (
                                    <ChangeTypeBadge key={t} type={t} />
                                  ))}
                                </div>
                              </td>

                              <td className="py-3 px-3 text-right align-top font-mono tabular-nums whitespace-nowrap">
                                {qtyChanged ? (
                                  <div>
                                    <span className="text-neutral-500 line-through mr-1.5">
                                      {formatNum(ch.old_qty)}
                                    </span>
                                    <span className="text-neutral-400 mr-1.5" aria-hidden="true">→</span>
                                    <span className={`font-bold ${isRemoved ? 'text-red-700' : 'text-neutral-900'}`}>
                                      {formatNum(ch.new_qty)}
                                    </span>
                                    <div
                                      className={`text-[11px] font-semibold mt-0.5 ${
                                        ch.qty_delta > 0 ? 'text-red-700' : 'text-amber-800'
                                      }`}
                                    >
                                      ({ch.qty_delta > 0 ? '+' : ''}{formatNum(ch.qty_delta)})
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-neutral-600">{formatNum(ch.new_qty)}</span>
                                )}
                              </td>

                              <td className="py-3 px-3 text-right align-top font-mono tabular-nums whitespace-nowrap">
                                {priceChanged ? (
                                  <div>
                                    <span className="text-neutral-500 line-through mr-1">
                                      {formatNum(ch.old_price)}
                                    </span>
                                    <span className="text-neutral-400 mr-1" aria-hidden="true">→</span>
                                    <span className="font-bold text-neutral-900">
                                      {formatNum(ch.new_price)}
                                    </span>
                                    <div
                                      className={`text-[11px] font-semibold mt-0.5 ${
                                        ch.price_delta > 0 ? 'text-red-700' : 'text-emerald-700'
                                      }`}
                                    >
                                      ({ch.price_delta > 0 ? '+' : ''}
                                      {Number(ch.price_delta).toLocaleString('en-LK', {
                                        minimumFractionDigits: 2,
                                        maximumFractionDigits: 2,
                                      })})
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-neutral-600">
                                    {Number(ch.new_price || 0).toLocaleString('en-LK', {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    })}
                                  </span>
                                )}
                              </td>

                              <td className="py-3 px-4 text-right align-top font-mono tabular-nums whitespace-nowrap">
                                <div className="text-[11px] text-neutral-500 line-through">
                                  {formatLkr(ch.old_line_total)}
                                </div>
                                <div className="font-bold text-neutral-900">
                                  {formatLkr(ch.new_line_total)}
                                </div>
                                <div
                                  className={`text-[11px] font-semibold mt-0.5 ${
                                    ch.line_total_delta > 0.005
                                      ? 'text-red-700'
                                      : ch.line_total_delta < -0.005
                                      ? 'text-emerald-700'
                                      : 'text-neutral-500'
                                  }`}
                                >
                                  {formatLkr(ch.line_total_delta, true)}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="bg-neutral-50 border-t border-neutral-200 font-mono tabular-nums text-xs">
                          <td
                            colSpan={4}
                            className="py-2.5 px-4 font-sans text-[11px] font-semibold uppercase tracking-wider text-neutral-600 text-right"
                          >
                            Event Subtotal (Before → After)
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="text-[11px] text-neutral-600">
                              {formatLkr(ev.old_total_value)} → <strong className="text-neutral-900">{formatLkr(ev.new_total_value)}</strong>
                            </div>
                            <div
                              className={`text-xs font-bold ${
                                ev.net_value_delta > 0.005
                                  ? 'text-red-700'
                                  : ev.net_value_delta < -0.005
                                  ? 'text-emerald-700'
                                  : 'text-neutral-700'
                              }`}
                            >
                              {formatLkr(ev.net_value_delta, true)}
                            </div>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="px-6 py-3.5 border-t border-neutral-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-xs text-neutral-500">
            Audit trail reflects PO updates synced to WebERP after supplier invoice intake.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 font-semibold text-xs transition-colors kth-focus-ring"
            >
              Close
            </button>
            {po.latest_invoice_id && onOpenInvoice && (
              <button
                type="button"
                onClick={() => {
                  const invId = po.latest_invoice_id;
                  onClose();
                  onOpenInvoice(invId);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-semibold text-xs transition-colors kth-focus-ring"
              >
                <ExternalLink size={13} aria-hidden="true" />
                Open Source Invoice
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Main Updated POs Panel ────────────────────────────────────────────────────
const UpdatedPOsPanel = ({ isAdmin = false, onOpenInvoice, onLoadedCount, refreshKey = 0 }) => {
  const [items, setItems] = useState([]);
  const [availableBranches, setAvailableBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [changeTypeFilter, setChangeTypeFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [selectedPo, setSelectedPo] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchAdjustments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (changeTypeFilter && changeTypeFilter !== 'all') params.set('change_type', changeTypeFilter);
      if (isAdmin && branchFilter && branchFilter !== 'all') params.set('branch', branchFilter);

      const token = localStorage.getItem('token');
      const qs = params.toString();
      const res = await fetch(`${API}/v2/purchase-orders/adjustments${qs ? `?${qs}` : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.detail || 'Failed to load PO update history');
      }

      setItems(Array.isArray(data?.items) ? data.items : []);
      if (data?.summary) {
        setAvailableBranches(Array.isArray(data.summary.available_branches) ? data.summary.available_branches : []);
        if (!debouncedSearch && changeTypeFilter === 'all' && branchFilter === 'all' && onLoadedCount) {
          onLoadedCount(data.summary.total_updated_pos || 0);
        }
      }
    } catch (e) {
      setError(e.message || 'Unable to load updated POs');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, changeTypeFilter, branchFilter, isAdmin, onLoadedCount]);

  useEffect(() => {
    fetchAdjustments();
  }, [fetchAdjustments, refreshKey]);

  const hasActiveFilters = Boolean(debouncedSearch || changeTypeFilter !== 'all' || branchFilter !== 'all');

  return (
    <div className="space-y-4">
      {/* Filter & Search Toolbar */}
      <div className="erp-panel p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 min-w-0">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
          <input
            type="text"
            aria-label="Search updated purchase orders"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by PO #, supplier, invoice #, GRN #, or item code..."
            className="erp-input w-full pl-9 pr-3 py-2"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Change Type Segmented Filter */}
          <div
            className="inline-flex items-center bg-neutral-100 p-1 rounded-lg border border-neutral-200 gap-0.5"
            role="group"
            aria-label="Filter by adjustment type"
          >
            {[
              { id: 'all', label: 'All' },
              { id: 'qty', label: 'Qty Changed' },
              { id: 'price', label: 'Price Changed' },
              { id: 'removed', label: 'Removed' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                aria-pressed={changeTypeFilter === pill.id}
                onClick={() => setChangeTypeFilter(pill.id)}
                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap kth-focus-ring ${
                  changeTypeFilter === pill.id
                    ? 'bg-neutral-900 text-white'
                    : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* HQ Branch Filter */}
          {isAdmin && availableBranches.length > 0 && (
            <div className="inline-flex items-center gap-1.5 bg-white border border-neutral-300 rounded-lg px-2.5 py-1.5">
              <Filter size={12} className="text-neutral-400" aria-hidden="true" />
              <select
                aria-label="Filter by branch"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="text-xs font-semibold text-neutral-800 bg-transparent focus:outline-none cursor-pointer"
              >
                <option value="all">All Branches</option>
                {availableBranches.map((b) => (
                  <option key={b} value={b}>
                    {formatBranchLabel(b)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setChangeTypeFilter('all');
                setBranchFilter('all');
              }}
              className="px-2.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 transition-colors kth-focus-ring"
            >
              Clear
            </button>
          )}

          <button
            type="button"
            onClick={fetchAdjustments}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 hover:text-neutral-900 text-xs font-semibold transition-colors disabled:opacity-50 kth-focus-ring"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* Main Ledger Table Card */}
      <div className="erp-panel overflow-hidden">
        {loading ? (
          <TableSkeletonRows />
        ) : error ? (
          <div className="p-10 flex flex-col items-center justify-center gap-3 text-center" role="alert">
            <AlertCircle size={28} className="text-red-600" aria-hidden="true" />
            <p className="text-sm font-bold text-neutral-900">{error}</p>
            <button
              type="button"
              onClick={fetchAdjustments}
              className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center gap-2 text-center">
            <div className="w-11 h-11 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-500 flex items-center justify-center mb-1">
              <FileDiff size={20} aria-hidden="true" />
            </div>
            <p className="text-sm font-bold text-neutral-900">
              No Updated Purchase Orders Found
            </p>
            <p className="text-xs text-neutral-500 max-w-md">
              {hasActiveFilters
                ? 'No PO adjustments match your active search or filter criteria.'
                : 'Purchase Orders modified after uploading a supplier invoice (quantity, unit price, or removed items) will appear here.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="erp-th">
                  <th className="py-3 px-4">PO Number</th>
                  <th className="py-3 px-4">Supplier &amp; Branch</th>
                  <th className="py-3 px-4">Linked Invoice &amp; GRN</th>
                  <th className="py-3 px-4">Changes Made</th>
                  <th className="py-3 px-4 text-right">Value Impact</th>
                  <th className="py-3 px-4">Last Updated</th>
                  <th className="py-3 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-xs">
                {items.map((po) => {
                  const delta = Number(po.net_value_delta || 0);
                  return (
                    <tr
                      key={po.po_number}
                      onClick={() => setSelectedPo(po)}
                      className="hover:bg-neutral-50 transition-colors cursor-pointer group"
                    >
                      {/* PO Number */}
                      <td className="py-3.5 px-4 whitespace-nowrap align-top">
                        <div className="font-mono font-bold text-neutral-900 group-hover:text-[#ee1c24] transition-colors">
                          {po.po_number}
                        </div>
                        {po.adjustment_count > 1 && (
                          <div className="text-[11px] font-medium text-neutral-500 mt-0.5 tabular-nums">
                            {po.adjustment_count} updates
                          </div>
                        )}
                      </td>

                      {/* Supplier & Branch */}
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-semibold text-neutral-900 max-w-[220px] truncate" title={po.supplier_name}>
                          {po.supplier_name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-neutral-700 text-[11px] font-medium">
                            <Building2 size={10} aria-hidden="true" />
                            {formatBranchLabel(po.branch)}
                          </span>
                          {po.sbu && (
                            <span className="text-[11px] font-mono text-neutral-500">
                              {po.sbu}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Linked Invoice & GRN */}
                      <td className="py-3.5 px-4 whitespace-nowrap align-top">
                        <div className="font-mono font-semibold text-neutral-800">
                          {po.invoice_number ? `Inv: ${po.invoice_number}` : '—'}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono">
                          {po.system_invoice_number && (
                            <span className="text-neutral-700 font-semibold">{po.system_invoice_number}</span>
                          )}
                          {po.grn_number && (
                            <span className="text-emerald-700 font-medium tabular-nums">
                              {po.grn_number}
                              {po.grn_date ? ` · ${po.grn_date}` : ''}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Changes Made */}
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex flex-wrap items-center gap-1">
                          {po.qty_changes_count > 0 && (
                            <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
                              {po.qty_changes_count} Qty
                            </span>
                          )}
                          {po.price_changes_count > 0 && (
                            <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
                              {po.price_changes_count} Price
                            </span>
                          )}
                          {po.removed_items_count > 0 && (
                            <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                              {po.removed_items_count} Removed
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-1 tabular-nums">
                          {po.items_changed_count} line{po.items_changed_count === 1 ? '' : 's'} modified
                        </div>
                      </td>

                      {/* Value Impact */}
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap align-top">
                        <div
                          className={`font-bold text-xs ${
                            delta > 0.005
                              ? 'text-red-700'
                              : delta < -0.005
                              ? 'text-emerald-700'
                              : 'text-neutral-700'
                          }`}
                        >
                          {formatLkr(delta, true)}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">
                          {formatNum(po.old_total_value)} → {formatNum(po.new_total_value)}
                        </div>
                      </td>

                      {/* Last Updated */}
                      <td className="py-3.5 px-4 whitespace-nowrap align-top">
                        <div className="font-semibold text-neutral-800 tabular-nums">
                          {formatDateTime(po.last_updated_at)}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">
                          by {po.updated_by || 'Auto Sync'}
                        </div>
                      </td>

                      {/* Details CTA */}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedPo(po);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white group-hover:bg-neutral-900 group-hover:border-neutral-900 text-neutral-700 group-hover:text-white text-xs font-semibold transition-colors kth-focus-ring"
                        >
                          Inspect
                          <ChevronRight size={13} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Slide-Over Detail Drawer */}
      <PoChangeDetailDrawer
        po={selectedPo}
        onClose={() => setSelectedPo(null)}
        onOpenInvoice={onOpenInvoice}
      />
    </div>
  );
};

export default UpdatedPOsPanel;
