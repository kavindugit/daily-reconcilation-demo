import React, { useState, useEffect } from 'react';
import {
  X, Loader2, TrendingUp, AlertTriangle, CheckCircle2,
  Store, ArrowUpRight, ArrowDownRight,
  FileText, Check, ShieldCheck, ChevronDown, ChevronUp,
  Building2, Eye, ExternalLink, Truck, History, Archive
} from 'lucide-react';
import { toast } from 'react-toastify';
import { PriceHistorySparkline, StockIncreaseBar } from './analytics/TufteMicroCharts';
import { fmt, fmtQty, formatBranchLabel, stockBasisLabel } from './analytics/analyticsFormatters';

const API = '/api';

const BRANCH_LABELS = {
  borella: 'Borella',
  maradana: 'Maradana',
  panchikawaththa: 'Panchikawaththa',
  panchikawatta: 'Panchikawaththa',
  spareparts: 'Spareparts',
  legacy_old_spareparts: 'Spareparts (Legacy)',
  test_spareparts: 'Test Sandbox',
};

const InvoiceItemAnalyticsDrawer = ({
  isOpen,
  onClose,
  invoice,
  initialData = null,
  initialTab = 'matrix',
  isSelected = false,
  onToggleSelect,
}) => {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState(initialTab); // 'matrix' | 'slip'
  const [marginMode, setMarginMode] = useState('compare'); // 'compare' | 'new' | 'old'
  const [expandedCode, setExpandedCode] = useState(null);
  const [lastSuppliersMap, setLastSuppliersMap] = useState({});
  const [loadingSuppliers, setLoadingSuppliers] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !invoice?.id) {
      setData(null);
      setExpandedCode(null);
      setActiveTab(initialTab || 'matrix');
      setLastSuppliersMap({});
      return;
    }

    setActiveTab(initialTab || 'matrix');
    setExpandedCode(null);

    if (initialData && initialData.invoice_id === invoice.id) {
      setData(initialData);
      setLoading(false);
    } else {
      fetchAnalytics(invoice.id);
    }
  }, [isOpen, invoice?.id, initialData, initialTab]);

  const fetchAnalytics = async (invoiceId) => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`${API}/v2/supplier-invoices/${invoiceId}/items-preview`, { headers });
      if (res.ok) {
        const json = await res.json();
        setData(json);
      } else {
        toast.error('Could not load line-item pricing analytics.');
      }
    } catch (e) {
      console.error('Failed to load item analytics drawer', e);
      toast.error('Network error loading pricing analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !data?.items?.length) return;
    const queries = data.items
      .filter((it) => it.item_code && (it.selected_analytics_branch || it.last_po_no))
      .map((it) => ({
        item_code: it.canonical_item_code || it.item_code,
        sbu: it.selected_analytics_branch || 'legacy_old_spareparts',
        last_po_date: it.last_po_date || '',
        last_po_no: it.last_po_no || '',
      }));

    if (queries.length === 0) return;

    let cancelled = false;
    setLoadingSuppliers(true);
    const token = localStorage.getItem('token');
    fetch(`${API}/v2/erp/items/last-suppliers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ items: queries }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.suppliers) {
          setLastSuppliersMap(json.suppliers);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingSuppliers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, data]);

  if (!isOpen || !invoice) return null;

  const ocr = invoice.ocr_data || {};
  const grn = invoice.grn_data || {};
  const si = invoice.erp_supplier_invoice_data || {};

  const supplierName = data?.supplier_name || ocr.supplier || grn.supplier || invoice.supplier_name || 'Supplier';
  const paperSlipNo = data?.invoice_number || ocr.invoice_number || invoice.invoice_no || '—';
  const systemSiNo = data?.system_invoice_number || si.supplier_invoice_number || '—';
  const poNumber = data?.po_number || ocr.po_number || grn.po_number || '—';
  const grnNumber = data?.grn_number || grn.grn_number || '—';
  const grnDate = data?.grn_date || grn.grn_date || grn.date_recd || null;
  const branchName = data?.receiving_branch || invoice.branch || grn.sbu || 'Branch';

  const items = data?.items || [];
  const grandTotal = Number(data?.grand_total ?? ocr.grand_total ?? invoice.grand_total ?? 0);
  const netVarPct = Number(data?.net_cost_variance_pct ?? 0);
  const netVarAmt = Number(data?.net_cost_variance_amt ?? 0);
  const avgMarginPct = Number(data?.avg_gross_margin_pct ?? 0);
  const totalRetailTurnover = Number(data?.total_retail_turnover ?? 0);
  const totalExpectedProfit = Number(data?.total_expected_profit ?? 0);
  const hasAdjustments = Boolean(data?.has_po_adjustments ?? (invoice.adjustment_history?.length > 0));
  const hasMarginSqueeze = Boolean(data?.has_margin_squeeze);
  const hasPriceHike = Boolean(data?.has_price_hike);
  const hasOverstocked = Boolean(data?.has_overstocked);

  const slipUrl = data?.original_slip_url || (
    invoice.invoice_file ? `/uploads/supplier_invoices_v2/${encodeURIComponent(invoice.invoice_file)}` : null
  );
  const slipIsPdf = Boolean(
    data?.original_slip_is_pdf ?? (invoice.invoice_file || '').toLowerCase().endsWith('.pdf')
  );

  // Consolidate audit alerts into one structured findings list (keeps data table above the fold)
  const auditFindings = [];
  if (hasMarginSqueeze) {
    auditFindings.push({
      level: 'critical',
      icon: AlertTriangle,
      title: 'Negative / Squeezed Margin',
      detail: 'One or more SKUs are billed at or above current WebERP retail selling price. Update selling prices before selling at a loss.',
    });
  }
  if (hasPriceHike) {
    const cnt = data?.price_hike_count || 1;
    auditFindings.push({
      level: 'warning',
      icon: TrendingUp,
      title: `Supplier Cost Inflation (${cnt} SKU${cnt === 1 ? '' : 's'} ≥10%)`,
      detail: 'Expand flagged rows below to review prior billed rates, previous supplier, and original scanned slip.',
    });
  }
  if (hasOverstocked) {
    auditFindings.push({
      level: 'warning',
      icon: Archive,
      title: 'High Network Stock / Slow-Moving',
      detail: 'Existing KTH stock is ≥2× invoiced quantity with zero units sold since the previous PO.',
    });
  }
  if (hasAdjustments) {
    auditFindings.push({
      level: 'info',
      icon: FileText,
      title: 'PO Adjusted During Intake',
      detail: 'Line items reflect delivered rates/quantities accepted during warehouse intake (original PO values shown below modified lines).',
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden flex justify-end bg-neutral-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analytics-cockpit-title"
    >
      {/* Backdrop */}
      <div onClick={onClose} className="fixed inset-0" aria-hidden="true" />

      {/* Slide-Over Cockpit Container */}
      <div className="relative w-full max-w-5xl bg-white shadow-lg flex flex-col h-full z-10 border-l border-neutral-200 overflow-hidden transition-transform duration-150 ease-out">
        {/* Top KTH Brand Stripe */}
        <div className="h-1 bg-[#ee1c24] shrink-0" />

        {/* Top Drawer Header */}
        <div className="px-6 py-4 bg-neutral-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0 border-b border-neutral-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h3 id="analytics-cockpit-title" className="text-sm font-bold uppercase tracking-wider text-white">
                Pre-Payment Item Analytics Cockpit
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-white/10 text-neutral-200 border border-white/15 text-[10px] font-semibold uppercase tracking-wider">
                Live WebERP
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1.5 text-xs text-neutral-300 flex-wrap tabular-nums">
              <span className="font-semibold text-white">{supplierName}</span>
              <span className="text-neutral-600" aria-hidden="true">|</span>
              <span className="text-neutral-300 font-mono">Slip: {paperSlipNo}</span>
              {systemSiNo !== '—' && (
                <>
                  <span className="text-neutral-600" aria-hidden="true">|</span>
                  <span className="text-emerald-400 font-mono font-semibold">SI: {systemSiNo}</span>
                </>
              )}
              <span className="text-neutral-600" aria-hidden="true">|</span>
              <span className="text-neutral-300 font-mono">PO: {poNumber}</span>
              <span className="text-neutral-600" aria-hidden="true">|</span>
              <span className="text-neutral-300 font-mono">
                GRN: {grnNumber}{grnDate ? ` (${grnDate})` : ''}
              </span>
              <span className="text-neutral-600" aria-hidden="true">|</span>
              <span className="inline-flex items-center gap-1 text-neutral-200 font-medium text-[11px]">
                <Store size={11} aria-hidden="true" /> {BRANCH_LABELS[String(branchName).toLowerCase()] || branchName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 2-Tab Switcher (Matrix vs Original Scanned Slip) */}
            <div
              role="tablist"
              aria-label="Invoice inspection view"
              className="flex bg-neutral-800 p-1 rounded-lg border border-neutral-700 text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'matrix'}
                onClick={() => setActiveTab('matrix')}
                className={`px-3 py-1.5 rounded-md font-semibold transition-colors flex items-center gap-1.5 kth-focus-ring ${
                  activeTab === 'matrix'
                    ? 'bg-white text-neutral-900'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                <TrendingUp size={13} aria-hidden="true" />
                <span>Item Matrix</span>
                {items.length > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold leading-none tabular-nums ${
                      activeTab === 'matrix' ? 'bg-neutral-900 text-white' : 'bg-neutral-700 text-neutral-200'
                    }`}
                  >
                    {items.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'slip'}
                onClick={() => setActiveTab('slip')}
                className={`px-3 py-1.5 rounded-md font-semibold transition-colors flex items-center gap-1.5 kth-focus-ring ${
                  activeTab === 'slip'
                    ? 'bg-white text-neutral-900'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                <Eye size={13} aria-hidden="true" />
                <span>Original Slip</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice analytics cockpit"
              className="p-2 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-lg transition-colors kth-focus-ring"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-neutral-50/70 custom-scrollbar">
          {loading ? (
            <div className="erp-panel divide-y divide-neutral-200" role="status" aria-label="Loading item pricing analytics">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="px-4 py-4 grid grid-cols-6 gap-4 items-center">
                  <div className="h-4 w-32 bg-neutral-100 rounded col-span-2" />
                  <div className="h-4 w-20 bg-neutral-100 rounded ml-auto" />
                  <div className="h-4 w-20 bg-neutral-100 rounded ml-auto" />
                  <div className="h-5 w-16 bg-neutral-100 rounded mx-auto" />
                  <div className="h-4 w-20 bg-neutral-100 rounded ml-auto" />
                </div>
              ))}
              <span className="sr-only">Retrieving real-time WebERP item history and cross-branch stock…</span>
            </div>
          ) : activeTab === 'slip' ? (
            /* TAB 2: Original Scanned Supplier Paper Slip */
            <div className="erp-panel p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-200">
                <div className="flex items-center gap-2">
                  <FileText size={15} className="text-neutral-500" aria-hidden="true" />
                  <h4 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">
                    Original Uploaded Supplier Invoice Slip
                  </h4>
                </div>
                {slipUrl && (
                  <a
                    href={slipUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
                  >
                    <ExternalLink size={12} aria-hidden="true" />
                    Open Full File
                  </a>
                )}
              </div>

              {slipUrl ? (
                slipIsPdf ? (
                  <div className="rounded-lg border border-neutral-200 overflow-hidden bg-neutral-100 h-[68vh]">
                    <iframe
                      src={slipUrl}
                      title="Original Supplier Invoice PDF"
                      className="w-full h-full"
                    />
                  </div>
                ) : (
                  <div className="max-h-[68vh] overflow-auto rounded-lg border border-neutral-200 bg-neutral-100 p-3 flex justify-center">
                    <img
                      src={slipUrl}
                      alt="Scanned Supplier Slip"
                      className="max-w-full h-auto rounded"
                    />
                  </div>
                )
              ) : (
                <div className="p-14 text-center text-neutral-500 text-xs font-semibold">
                  No physical invoice scan attached to this record.
                </div>
              )}
            </div>
          ) : (
            /* TAB 1: Item Analytics Matrix */
            <>
              {/* Scorecard KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="erp-kpi">
                  <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">Invoiced Buy Total</p>
                  <p className="text-base font-extrabold text-neutral-900 mt-1 font-mono tabular-nums">LKR {fmt(grandTotal)}</p>
                  <span className="text-[11px] text-neutral-500 tabular-nums">
                    {items.length} line item{items.length === 1 ? '' : 's'} billed
                  </span>
                </div>

                <div className="erp-kpi">
                  <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">Cost Drift vs Last Buy</p>
                  <div className="flex items-center gap-1 mt-1">
                    {netVarPct > 0.05 ? (
                      <ArrowUpRight size={15} className="text-red-600" aria-hidden="true" />
                    ) : netVarPct < -0.05 ? (
                      <ArrowDownRight size={15} className="text-emerald-600" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 size={14} className="text-emerald-600" aria-hidden="true" />
                    )}
                    <p
                      className={`text-base font-extrabold font-mono tabular-nums ${
                        netVarPct > 0.05 ? 'text-red-700' : netVarPct < -0.05 ? 'text-emerald-700' : 'text-neutral-900'
                      }`}
                    >
                      {netVarPct > 0 ? `+${netVarPct}%` : `${netVarPct}%`}
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-medium font-mono tabular-nums ${
                      netVarAmt > 0.01 ? 'text-red-700' : netVarAmt < -0.01 ? 'text-emerald-700' : 'text-neutral-500'
                    }`}
                  >
                    {netVarAmt !== 0
                      ? `${netVarAmt > 0 ? '+' : '-'}LKR ${fmt(Math.abs(netVarAmt))} drift`
                      : 'Matches last ERP cost'}
                  </span>
                </div>

                <div className="erp-kpi">
                  <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">Counter Retail Value</p>
                  <p className="text-base font-extrabold text-neutral-900 mt-1 font-mono tabular-nums">
                    {totalRetailTurnover > 0 ? `LKR ${fmt(totalRetailTurnover)}` : '—'}
                  </p>
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      totalRetailTurnover <= 0
                        ? 'text-neutral-500'
                        : totalExpectedProfit >= 0
                          ? 'text-emerald-700'
                          : 'text-red-700'
                    }`}
                  >
                    {totalRetailTurnover <= 0
                      ? 'No counter sell price in ERP'
                      : totalExpectedProfit >= 0
                        ? `+LKR ${fmt(totalExpectedProfit)} est. profit`
                        : `-LKR ${fmt(Math.abs(totalExpectedProfit))} est. loss`}
                  </span>
                </div>

                <div className="erp-kpi">
                  <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">Gross Margin (Old → New)</p>
                  <div className="mt-1 flex items-baseline gap-1.5 flex-wrap font-mono tabular-nums">
                    {totalRetailTurnover > 0 ? (
                      <>
                        {data?.old_avg_gross_margin_pct != null && (
                          <span className="text-xs font-semibold text-neutral-400">
                            {Number(data.old_avg_gross_margin_pct).toFixed(1)}% →
                          </span>
                        )}
                        <span
                          className={`text-base font-extrabold ${
                            (data?.margin_diff_pp != null && data.margin_diff_pp < -0.05) || avgMarginPct < 12
                              ? 'text-red-700'
                              : avgMarginPct >= 15
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {avgMarginPct.toFixed(1)}%
                        </span>
                      </>
                    ) : (
                      <span className="text-base font-extrabold text-neutral-400">—</span>
                    )}
                  </div>
                  <span
                    className={`text-[11px] font-medium tabular-nums ${
                      data?.margin_diff_pp != null && data.margin_diff_pp < -0.05 ? 'text-red-700 font-semibold' : 'text-neutral-500'
                    }`}
                  >
                    {data?.margin_diff_pp != null && Math.abs(data.margin_diff_pp) >= 0.05
                      ? `${data.margin_diff_pp > 0 ? '+' : ''}${Number(data.margin_diff_pp).toFixed(1)} pp vs prior buy`
                      : totalRetailTurnover > 0
                        ? 'On priced retail SKUs'
                        : 'Set sell price in ERP'}
                  </span>
                </div>
              </div>

              {/* Consolidated Compact Audit Findings Strip (replaces 4 stacked banners) */}
              {auditFindings.length > 0 && (
                <div
                  role="alert"
                  className={`erp-panel border-l-4 px-4 py-3 space-y-2 ${
                    hasMarginSqueeze ? 'border-l-[#ee1c24]' : 'border-l-amber-500'
                  }`}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-700">
                    Audit Findings ({auditFindings.length})
                  </p>
                  <div className="divide-y divide-neutral-100">
                    {auditFindings.map((f, idx) => {
                      const Icon = f.icon;
                      const iconColor =
                        f.level === 'critical'
                          ? 'text-[#ee1c24]'
                          : f.level === 'warning'
                            ? 'text-amber-600'
                            : 'text-neutral-500';
                      const titleColor =
                        f.level === 'critical'
                          ? 'text-red-800'
                          : f.level === 'warning'
                            ? 'text-amber-900'
                            : 'text-neutral-800';
                      return (
                        <div key={idx} className="py-1.5 first:pt-0 last:pb-0 flex items-start gap-2.5 text-xs">
                          <Icon size={14} className={`${iconColor} shrink-0 mt-0.5`} aria-hidden="true" />
                          <p className="text-neutral-600 leading-snug">
                            <strong className={`${titleColor} mr-1.5`}>{f.title}:</strong>
                            {f.detail}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Line Items Table with Old vs New Profit/Margin & All KTH Stock */}
              <div className="erp-panel overflow-hidden">
                <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-900">
                      Line-Item Old vs. New Margin &amp; All-KTH Stock Matrix
                    </h4>
                    <span className="text-[11px] font-medium text-neutral-500">
                      Click any row for Last Supplier, Cross-Branch Prices &amp; Price History
                    </span>
                  </div>
                  <div
                    role="group"
                    aria-label="Profit and margin view"
                    className="inline-flex items-center bg-neutral-200/70 p-0.5 rounded-lg border border-neutral-200"
                  >
                    {[
                      { id: 'compare', label: 'Compare' },
                      { id: 'new', label: 'New' },
                      { id: 'old', label: 'Old' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={marginMode === m.id}
                        onClick={() => setMarginMode(m.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors kth-focus-ring ${
                          marginMode === m.id
                            ? 'bg-neutral-900 text-white'
                            : 'text-neutral-600 hover:text-neutral-900'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead>
                      <tr className="erp-th">
                        <th scope="col" className="px-4 py-2.5">Item SKU &amp; Flags</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Qty</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Buy: Last → New (LKR)</th>
                        <th scope="col" className="px-3 py-2.5 text-right">Last Sell (LKR)</th>
                        {(marginMode === 'compare' || marginMode === 'old') && (
                          <th scope="col" className="px-3 py-2.5 text-right bg-neutral-100/60">Old Margin</th>
                        )}
                        {(marginMode === 'compare' || marginMode === 'new') && (
                          <th scope="col" className="px-3 py-2.5 text-right bg-neutral-100/60">New Margin</th>
                        )}
                        {(marginMode === 'compare' || marginMode === 'new') && (
                          <th scope="col" className="px-3 py-2.5 text-right bg-neutral-100/60">Δ Shift</th>
                        )}
                        <th scope="col" className="px-3 py-2.5 text-right">KTH Stock (Old → New)</th>
                        <th scope="col" className="px-2 py-2.5 w-8"><span className="sr-only">Expand</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 text-xs">
                      {items.map((it, idx) => {
                        const code = it.item_code || `row-${idx}`;
                        const rowKey = `${code}-${idx}`;
                        const isExpanded = expandedCode === rowKey;

                        const invQty = Number(it.invoiced_qty ?? it.qty ?? 1);
                        const invPrice = Number(it.invoiced_unit_price ?? it.unit_price ?? 0);
                        const origPoQty = it.original_po_qty;
                        const origPoPrice = Number(it.original_po_price || 0);
                        const lastCost = Number(it.last_cost || 0);
                        const costVarPct = Number(it.cost_var_pct ?? 0);
                        const lastSell = Number(it.last_sell_price || 0);
                        const profitSpread = Number(it.unit_profit_spread ?? 0);
                        const marginPct = Number(it.gross_margin_pct ?? 0);
                        const totalStock = Number(it.live_kth_stock ?? it.total_kth_stock ?? it.branch_stock ?? 0);
                        const oldStock = Number(it.old_kth_stock ?? Math.max(0, totalStock - invQty));
                        const newStock = Number(it.new_kth_stock ?? totalStock);
                        const addedQty = Number(it.kth_stock_increase_qty ?? invQty);

                        const isSqueezed = Boolean(it.is_margin_squeezed);
                        const isOverstocked = Boolean(it.is_overstocked);
                        const drawerColSpan = marginMode === 'compare' ? 9 : marginMode === 'new' ? 8 : 7;

                        const canonicalCode = it.canonical_item_code || code;
                        const lastSupInfo = lastSuppliersMap[canonicalCode] || lastSuppliersMap[code] || null;
                        const lastSupName = lastSupInfo?.last_supplier || '';
                        const isSameSupplier = lastSupName && supplierName &&
                          lastSupName.trim().toLowerCase() === supplierName.trim().toLowerCase();

                        return (
                          <React.Fragment key={rowKey}>
                            <tr
                              tabIndex={0}
                              onClick={() => setExpandedCode(isExpanded ? null : rowKey)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setExpandedCode(isExpanded ? null : rowKey);
                                }
                              }}
                              className={`cursor-pointer transition-colors kth-focus-ring ${
                                isSqueezed
                                  ? 'bg-red-50/40 hover:bg-red-50/70'
                                  : isExpanded
                                    ? 'bg-neutral-100/80'
                                    : 'hover:bg-neutral-50'
                              }`}
                            >
                              {/* SKU & Flags */}
                              <td
                                className={`px-4 py-3 align-top ${
                                  isExpanded ? 'border-l-[3px] border-l-[#ee1c24]' : 'border-l-[3px] border-l-transparent'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono font-bold text-neutral-900 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200 text-[11px]">
                                    {code}
                                  </span>
                                  {lastCost <= 0 && (
                                    <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-300">
                                      First Buy
                                    </span>
                                  )}
                                  {isSqueezed && (
                                    <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                      Below Cost
                                    </span>
                                  )}
                                  {isOverstocked && (
                                    <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
                                      Slow Stock
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-neutral-600 mt-0.5 max-w-[220px] truncate" title={it.description}>
                                  {it.description}
                                </p>
                              </td>

                              {/* Qty */}
                              <td className="px-3 py-3 text-right font-semibold text-neutral-900 font-mono tabular-nums align-top">
                                {fmtQty(invQty)}
                                {origPoQty != null && Math.abs(origPoQty - invQty) > 1e-6 && (
                                  <span className="block text-[11px] text-amber-800 font-medium">
                                    PO: {fmtQty(origPoQty)}
                                  </span>
                                )}
                              </td>

                              {/* Buy: Last -> New */}
                              <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                                <span className="font-bold text-neutral-900">{fmt(invPrice)}</span>
                                {origPoPrice > 0 && Math.abs(invPrice - origPoPrice) > 0.01 && (
                                  <span className="block text-[10px] text-amber-800 font-medium">
                                    PO: {fmt(origPoPrice)}
                                  </span>
                                )}
                                <span className="block text-[11px] text-neutral-500 mt-0.5">
                                  {lastCost > 0 ? (
                                    <>
                                      Last {fmt(lastCost)}
                                      {Math.abs(costVarPct) > 0.05 && (
                                        <span className={`ml-1 font-semibold ${costVarPct > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                                          {costVarPct > 0 ? `↑+${costVarPct}%` : `↓${costVarPct}%`}
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    'No prior'
                                  )}
                                </span>
                                {Array.isArray(it.price_history) && it.price_history.length > 0 && (
                                  <div className="mt-1 flex justify-end">
                                    <PriceHistorySparkline
                                      history={it.price_history}
                                      currentRate={invPrice}
                                      itemCode={code}
                                    />
                                  </div>
                                )}
                              </td>

                              {/* Counter Last Sell Price */}
                              <td className="px-3 py-3 text-right whitespace-nowrap align-top font-mono tabular-nums">
                                {lastSell > 0 ? (
                                  <div>
                                    <span className="font-bold text-neutral-900">{fmt(lastSell)}</span>
                                    {it.last_sell_price_branch && (
                                      <span className="block text-[10px] font-sans text-neutral-500 mt-0.5">
                                        {formatBranchLabel(it.last_sell_price_branch)}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-neutral-400 font-sans">Not set</span>
                                )}
                              </td>

                              {/* Old Margin */}
                              {(marginMode === 'compare' || marginMode === 'old') && (
                                <td className="px-3 py-3 text-right whitespace-nowrap align-top font-mono tabular-nums bg-neutral-50/40">
                                  {it.old_unit_profit != null && it.old_gross_margin_pct != null ? (
                                    <div>
                                      <span className="font-semibold text-neutral-700">
                                        {it.old_unit_profit >= 0 ? `+${fmt(it.old_unit_profit)}` : `-${fmt(Math.abs(it.old_unit_profit))}`}
                                      </span>
                                      <span className="block text-[11px] font-semibold text-neutral-500">
                                        {Number(it.old_gross_margin_pct).toFixed(1)}%
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-neutral-400">—</span>
                                  )}
                                </td>
                              )}

                              {/* New Margin */}
                              {(marginMode === 'compare' || marginMode === 'new') && (
                                <td className="px-3 py-3 text-right whitespace-nowrap align-top font-mono tabular-nums bg-neutral-50/40">
                                  {lastSell > 0 ? (
                                    <div>
                                      <span
                                        className={`font-bold ${
                                          profitSpread < 0 || it.is_margin_dropped ? 'text-red-700' : 'text-emerald-700'
                                        }`}
                                      >
                                        {profitSpread >= 0 ? `+${fmt(profitSpread)}` : `-${fmt(Math.abs(profitSpread))}`}
                                      </span>
                                      <span
                                        className={`block text-[11px] font-bold ${
                                          isSqueezed || it.is_margin_dropped
                                            ? 'text-red-700'
                                            : marginPct >= 15
                                              ? 'text-emerald-700'
                                              : marginPct >= 12
                                                ? 'text-neutral-700'
                                                : 'text-amber-700'
                                        }`}
                                      >
                                        {marginPct.toFixed(1)}%
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-neutral-400">—</span>
                                  )}
                                </td>
                              )}

                              {/* Δ Margin Shift */}
                              {(marginMode === 'compare' || marginMode === 'new') && (
                                <td className="px-3 py-3 text-right whitespace-nowrap align-top font-mono tabular-nums bg-neutral-50/40">
                                  {it.margin_diff_pp != null ? (
                                    it.is_margin_dropped ? (
                                      <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                        <ArrowDownRight size={11} aria-hidden="true" />
                                        {Number(it.margin_diff_pp).toFixed(1)} pp
                                      </span>
                                    ) : it.margin_diff_pp > 0.05 ? (
                                      <span className="erp-badge bg-emerald-50 text-emerald-700 border-emerald-200">
                                        <ArrowUpRight size={11} aria-hidden="true" />
                                        +{Number(it.margin_diff_pp).toFixed(1)} pp
                                      </span>
                                    ) : (
                                      <span className="text-[11px] text-neutral-500">0.0 pp</span>
                                    )
                                  ) : (
                                    <span className="text-neutral-400">—</span>
                                  )}
                                </td>
                              )}

                              {/* All KTH Stock (Old -> New) */}
                              <td className="px-3 py-3 text-right whitespace-nowrap align-top font-mono tabular-nums">
                                <div>
                                  <span className="text-neutral-500">{fmtQty(oldStock)}</span>
                                  <span className="text-neutral-400 mx-1">→</span>
                                  <span className="font-bold text-neutral-900">{fmtQty(newStock)}</span>
                                </div>
                                <span className="block text-[11px] text-neutral-600">
                                  +{fmtQty(addedQty)}
                                  {it.kth_stock_increase_pct != null ? ` (+${it.kth_stock_increase_pct}%)` : ''}
                                </span>
                                <StockIncreaseBar oldStock={oldStock} addedQty={addedQty} isOverstocked={isOverstocked} />
                                {(it.stock_basis === 'projected' || it.stock_basis === 'estimated_from_live') && (
                                  <span className="block text-[10px] font-sans text-neutral-400 mt-0.5">
                                    {stockBasisLabel(it.stock_basis)}
                                  </span>
                                )}
                              </td>

                              {/* Expand Caret */}
                              <td className="px-2 py-3 text-center align-top">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? `Collapse ${code}` : `Expand ${code}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedCode(isExpanded ? null : rowKey);
                                  }}
                                  className="p-1 rounded text-neutral-500 hover:text-neutral-900 kth-focus-ring"
                                >
                                  {isExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                                </button>
                              </td>
                            </tr>

                            {/* Expanded Deep Drilldown Accordion */}
                            {isExpanded && (
                              <tr className="bg-neutral-50">
                                <td colSpan={drawerColSpan} className="p-4 border-b border-neutral-200 border-l-[3px] border-l-[#ee1c24]">
                                  <div className="space-y-3.5">
                                    {/* Last Supplier & Movement Strip */}
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                      <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5 mb-1">
                                          <Truck size={12} className="text-neutral-500" aria-hidden="true" /> Previous Supplier
                                        </p>
                                        {loadingSuppliers && !lastSupName ? (
                                          <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                                            <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Resolving last supplier...
                                          </p>
                                        ) : lastSupName ? (
                                          <div>
                                            <p className="text-xs font-bold text-neutral-900">{lastSupName}</p>
                                            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                              <span
                                                className={`erp-badge ${
                                                  isSameSupplier
                                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                                }`}
                                              >
                                                {isSameSupplier ? 'Same Supplier' : 'Supplier Changed'}
                                              </span>
                                              {lastSupInfo?.last_grn_no && (
                                                <span className="text-[11px] font-mono text-neutral-500">
                                                  GRN: {lastSupInfo.last_grn_no}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                        ) : (
                                          <p className="text-xs text-neutral-500">No prior GRN supplier recorded</p>
                                        )}
                                      </div>

                                      <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                          Sales Velocity (Since Last PO)
                                        </p>
                                        <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                          {fmtQty(it.sold_since_last || 0)} units sold
                                        </p>
                                        <p className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                                          Total KTH Stock: <strong className="text-neutral-900">{fmtQty(totalStock)}</strong>
                                        </p>
                                      </div>

                                      <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                          Line Total Value
                                        </p>
                                        <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                          LKR {fmt(it.invoiced_total)}
                                        </p>
                                        <p className="text-[11px] text-neutral-500 font-mono tabular-nums mt-0.5">
                                          {fmtQty(invQty)} × LKR {fmt(invPrice)}
                                        </p>
                                      </div>
                                    </div>

                                    {/* Cross-Branch Inventory & Cost Cards */}
                                    {(it.branch_stock_breakdown || []).length > 0 && (
                                      <div className="bg-white rounded-lg border border-neutral-200 p-3.5">
                                        <p className="text-[11px] font-semibold text-neutral-700 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                                          <Building2 size={13} className="text-neutral-500" aria-hidden="true" />
                                          Cross-Branch WebERP Stock &amp; Cost Breakdown
                                        </p>
                                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                                          {it.branch_stock_breakdown.map((b) => {
                                            const isCurrent = String(b.key || '').toLowerCase() === String(branchName).toLowerCase();
                                            const hasData = Number(b.available_stock || 0) > 0 || Number(b.last_cost || 0) > 0;
                                            return (
                                              <div
                                                key={b.key}
                                                className={`p-2.5 rounded-lg border text-[11px] ${
                                                  isCurrent
                                                    ? 'bg-neutral-50 border-neutral-300 border-l-2 border-l-neutral-900'
                                                    : hasData
                                                      ? 'bg-white border-neutral-200'
                                                      : 'bg-neutral-50/60 border-neutral-200 opacity-75'
                                                }`}
                                              >
                                                <div className="flex items-center justify-between gap-1 mb-1">
                                                  <span className="font-bold text-neutral-800 truncate">
                                                    {BRANCH_LABELS[b.key] || b.label}
                                                  </span>
                                                  {b.is_sandbox && (
                                                    <span className="px-1 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                                      Test
                                                    </span>
                                                  )}
                                                </div>
                                                <div className="space-y-0.5 text-neutral-600 tabular-nums">
                                                  <p>Stock: <strong className="font-mono text-neutral-900">{fmtQty(b.available_stock)}</strong></p>
                                                  <p>Cost: <strong className="font-mono text-neutral-900">{Number(b.last_cost) > 0 ? fmt(b.last_cost) : '—'}</strong></p>
                                                  <p>Sold: <strong className="font-mono text-emerald-700">{fmtQty(b.sold_since_last)}</strong></p>
                                                  <p className="text-[10px] text-neutral-500 font-mono truncate">{b.last_po_date || 'No PO'}</p>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      </div>
                                    )}

                                    {/* Local Purchase Price History Timeline */}
                                    {(it.price_history || []).length > 0 && (
                                      <div className="bg-white rounded-lg border border-neutral-200 overflow-hidden">
                                        <div className="px-3.5 py-2 bg-neutral-50 border-b border-neutral-200 flex items-center gap-1.5">
                                          <History size={12} className="text-neutral-500" aria-hidden="true" />
                                          <p className="text-[11px] font-semibold text-neutral-700 uppercase tracking-wider">
                                            Recent Billed Price History for {code}
                                          </p>
                                        </div>
                                        <table className="w-full text-left text-xs">
                                          <thead className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 bg-neutral-50/50 border-b border-neutral-200">
                                            <tr>
                                              <th className="px-3.5 py-2">Date</th>
                                              <th className="px-3.5 py-2">PO #</th>
                                              <th className="px-3.5 py-2">Supplier</th>
                                              <th className="px-3.5 py-2 text-center">Qty</th>
                                              <th className="px-3.5 py-2 text-right">Billed Rate</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-neutral-200">
                                            {it.price_history.map((h, hIdx) => (
                                              <tr key={`${h.invoice_id}-${hIdx}`}>
                                                <td className="px-3.5 py-2 font-mono tabular-nums text-neutral-600">{h.date || '—'}</td>
                                                <td className="px-3.5 py-2 font-mono font-semibold text-neutral-800">{h.po_number || '—'}</td>
                                                <td className="px-3.5 py-2 text-neutral-700 truncate max-w-[180px]">{h.supplier}</td>
                                                <td className="px-3.5 py-2 text-center font-mono tabular-nums text-neutral-700">{fmtQty(h.qty)}</td>
                                                <td className="px-3.5 py-2 text-right font-mono tabular-nums font-bold text-neutral-900">LKR {fmt(h.unit_price)}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Drawer Footer Action Bar */}
        <div className="px-6 py-3.5 bg-white border-t border-neutral-200 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-neutral-300 bg-white text-xs font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors kth-focus-ring"
          >
            Close Inspection
          </button>

          {onToggleSelect && (
            <button
              type="button"
              onClick={() => {
                onToggleSelect(invoice.id);
                toast.success(
                  isSelected
                    ? `Invoice ${paperSlipNo} removed from payment batch.`
                    : `Invoice ${paperSlipNo} selected for cheque settlement!`
                );
                onClose();
              }}
              className={`px-5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors kth-focus-ring ${
                isSelected
                  ? 'bg-neutral-900 hover:bg-neutral-800 text-white'
                  : 'bg-[#ee1c24] hover:bg-[#d0141b] text-white'
              }`}
            >
              {isSelected ? (
                <>
                  <Check size={14} aria-hidden="true" /> Remove from Batch
                </>
              ) : (
                <>
                  <ShieldCheck size={14} aria-hidden="true" /> Include in Payment Batch
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default InvoiceItemAnalyticsDrawer;
