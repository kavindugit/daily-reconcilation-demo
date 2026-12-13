import React, { useState, useMemo } from 'react';
import {
  ArrowLeft, ChevronLeft, ChevronRight, FileText, Download,
  AlertTriangle, AlertCircle, CheckCircle2, ArrowUpRight, ArrowDownRight,
  ChevronDown, ChevronUp, Truck, History, Building2, CreditCard, Copy,
  Search, ArrowUpDown, ArrowUp, ArrowDown, Loader2
} from 'lucide-react';
import {
  fmt, fmtQty, formatBranchLabel, formatShortDate, stockBasisLabel, downloadCsv
} from './analyticsFormatters';
import { PriceHistorySparkline } from './TufteMicroCharts';

const API = '/api';

const DetailSkeleton = () => (
  <div className="space-y-4" role="status" aria-label="Loading live invoice analytics">
    <div className="erp-panel divide-y divide-neutral-200">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 grid grid-cols-8 gap-4 items-center">
          <div className="col-span-2 space-y-1.5">
            <div className="h-4 w-24 bg-neutral-100 rounded animate-pulse" />
            <div className="h-3 w-44 bg-neutral-100 rounded animate-pulse" />
          </div>
          <div className="h-4 w-10 bg-neutral-100 rounded ml-auto animate-pulse" />
          <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
          <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
          <div className="h-4 w-16 bg-neutral-100 rounded ml-auto animate-pulse" />
          <div className="h-4 w-16 bg-neutral-100 rounded ml-auto animate-pulse" />
          <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
        </div>
      ))}
    </div>
    <span className="sr-only">Fetching real-time WebERP last sell prices, prior buy costs, and All KTH stock…</span>
  </div>
);

const SortTh = ({ label, sortKey, sortCfg, onSort, align = 'right', className = '' }) => {
  const active = sortCfg.key === sortKey;
  const ariaSort = active ? (sortCfg.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`py-2.5 px-3 select-none ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider transition-colors kth-focus-ring rounded px-0.5 ${
          active ? 'text-neutral-900' : 'text-neutral-500 hover:text-neutral-800'
        } ${align === 'right' ? 'flex-row-reverse' : ''}`}
      >
        <span>{label}</span>
        {active ? (
          sortCfg.dir === 'asc' ? <ArrowUp size={11} aria-hidden="true" /> : <ArrowDown size={11} aria-hidden="true" />
        ) : (
          <ArrowUpDown size={10} className="opacity-40" aria-hidden="true" />
        )}
      </button>
    </th>
  );
};

const computeMonthsCover = (newStock, soldSinceLast, lastPoDate) => {
  const sold = Number(soldSinceLast || 0);
  const stk = Number(newStock || 0);
  if (stk <= 0) return null;
  if (sold <= 0) return { label: 'No sales recorded since last PO', warning: stk >= 4 };
  if (!lastPoDate) return { label: `${fmtQty(sold)} sold since last PO`, warning: false };

  const parsed = new Date(lastPoDate);
  if (Number.isNaN(parsed.getTime())) return { label: `${fmtQty(sold)} sold since last PO`, warning: false };
  const days = Math.max(1, Math.round((Date.now() - parsed.getTime()) / (1000 * 60 * 60 * 24)));
  const dailyRate = sold / days;
  if (dailyRate <= 0) return null;
  const monthsCover = (stk / dailyRate) / 30;
  return {
    label: `~${monthsCover < 1 ? `${Math.round(monthsCover * 30)} days` : `${monthsCover.toFixed(1)} mo`} cover (${days}d window)`,
    warning: monthsCover >= 9,
  };
};

const InvoiceAnalyticsDetail = ({
  invoiceMeta,
  data,
  loading = false,
  error = null,
  invoicePosition = null, // { index, total, hasPrev, hasNext }
  onBack,
  onPrevInvoice,
  onNextInvoice,
  onRetry,
  onOpenSlip,
  onGoToPayments,
}) => {
  const [itemFilter, setItemFilter] = useState('all'); // all | margin_dropped | below_cost | price_hike | slow_stock | unpriced
  const [itemSearch, setItemSearch] = useState('');
  const [sortCfg, setSortCfg] = useState({ key: 'risk', dir: 'desc' });
  const [expandedRowKey, setExpandedRowKey] = useState(null);

  // Async previous supplier lookup cache (only fetched on row expand)
  const [lastSuppliersCache, setLastSuppliersCache] = useState({});
  const [loadingLastSupCode, setLoadingLastSupCode] = useState(null);

  const items = useMemo(
    () =>
      (Array.isArray(data?.items) ? data.items : []).map((it, idx) => ({
        ...it,
        _rowKey: `${it.item_code || idx}-${idx}`,
      })),
    [data]
  );

  const itemCounts = useMemo(() => ({
    all: items.length,
    marginDropped: items.filter((i) => i.is_margin_dropped).length,
    belowCost: items.filter((i) => i.is_margin_squeezed).length,
    priceHike: items.filter((i) => i.is_price_hike).length,
    slowStock: items.filter((i) => i.is_overstocked).length,
    unpriced: items.filter((i) => Number(i.last_sell_price || 0) <= 0).length,
  }), [items]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    const list = items.filter((it) => {
      if (itemFilter === 'margin_dropped' && !it.is_margin_dropped) return false;
      if (itemFilter === 'below_cost' && !it.is_margin_squeezed) return false;
      if (itemFilter === 'price_hike' && !it.is_price_hike) return false;
      if (itemFilter === 'slow_stock' && !it.is_overstocked) return false;
      if (itemFilter === 'unpriced' && Number(it.last_sell_price || 0) > 0) return false;
      if (q) {
        const hay = `${it.item_code} ${it.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortCfg.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortCfg.key) {
        case 'item_code':
          return String(a.item_code || '').localeCompare(String(b.item_code || '')) * dir;
        case 'qty':
          return ((Number(a.invoiced_qty) || 0) - (Number(b.invoiced_qty) || 0)) * dir;
        case 'inv_price':
          return ((Number(a.invoiced_unit_price) || 0) - (Number(b.invoiced_unit_price) || 0)) * dir;
        case 'last_sell':
          return ((Number(a.last_sell_price) || 0) - (Number(b.last_sell_price) || 0)) * dir;
        case 'old_margin':
          return ((a.old_gross_margin_pct ?? -999) - (b.old_gross_margin_pct ?? -999)) * dir;
        case 'new_margin':
          return ((Number(a.gross_margin_pct) || -999) - (Number(b.gross_margin_pct) || -999)) * dir;
        case 'margin_diff':
          return ((a.margin_diff_pp ?? 999) - (b.margin_diff_pp ?? 999)) * dir;
        case 'stock':
          return ((Number(a.new_kth_stock) || 0) - (Number(b.new_kth_stock) || 0)) * dir;
        case 'line_total':
          return ((Number(a.invoiced_total) || 0) - (Number(b.invoiced_total) || 0)) * dir;
        case 'risk':
        default: {
          const riskScore = (r) =>
            (r.is_margin_squeezed ? 1000 : 0) +
            (r.is_margin_dropped ? 300 : 0) +
            (r.is_severe_price_hike ? 120 : 0) +
            (r.is_price_hike ? 60 : 0) +
            (r.is_overstocked ? 20 : 0);
          return (riskScore(a) - riskScore(b)) * dir;
        }
      }
    });
    return list;
  }, [items, itemFilter, itemSearch, sortCfg]);

  // Reconciled table footer totals for currently filtered items
  const footerTotals = useMemo(() => {
    let qtySum = 0;
    let invTotalSum = 0;
    let retailSum = 0;
    let pricedBuySum = 0;
    let oldCompRetail = 0;
    let oldCompBuy = 0;
    let compNewBuy = 0;
    let oldStockSum = 0;
    let newStockSum = 0;
    let addedStockSum = 0;

    filteredItems.forEach((it) => {
      const q = Number(it.invoiced_qty || 0);
      const rate = Number(it.invoiced_unit_price || 0);
      const lastC = Number(it.last_cost || 0);
      const sell = Number(it.last_sell_price || 0);

      qtySum += q;
      invTotalSum += Number(it.invoiced_total || q * rate);
      oldStockSum += Number(it.old_kth_stock || 0);
      newStockSum += Number(it.new_kth_stock || 0);
      addedStockSum += Number(it.kth_stock_increase_qty || q);

      if (sell > 0 && rate > 0) {
        retailSum += sell * q;
        pricedBuySum += rate * q;
        if (lastC > 0) {
          oldCompRetail += sell * q;
          oldCompBuy += lastC * q;
          compNewBuy += rate * q;
        }
      }
    });

    const newProfit = retailSum > 0 ? retailSum - pricedBuySum : null;
    const newMargin = retailSum > 0 ? ((retailSum - pricedBuySum) / retailSum) * 100 : null;
    const oldProfit = oldCompRetail > 0 ? oldCompRetail - oldCompBuy : null;
    const oldMargin = oldCompRetail > 0 ? ((oldCompRetail - oldCompBuy) / oldCompRetail) * 100 : null;
    const compNewProfit = oldCompRetail > 0 ? oldCompRetail - compNewBuy : null;
    const compNewMargin = oldCompRetail > 0 ? ((oldCompRetail - compNewBuy) / oldCompRetail) * 100 : null;
    const profitDiff = oldProfit !== null && compNewProfit !== null ? compNewProfit - oldProfit : null;
    const marginDiff = oldMargin !== null && compNewMargin !== null ? compNewMargin - oldMargin : null;

    return {
      qtySum,
      invTotalSum,
      retailSum,
      newProfit,
      newMargin,
      oldProfit,
      oldMargin,
      profitDiff,
      marginDiff,
      oldStockSum,
      newStockSum,
      addedStockSum,
    };
  }, [filteredItems]);

  const handleSort = (key) => {
    setSortCfg((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'margin_diff' || key === 'item_code' ? 'asc' : 'desc' }
    );
  };

  const handleToggleRow = async (item) => {
    const next = expandedRowKey === item._rowKey ? null : item._rowKey;
    setExpandedRowKey(next);
    if (!next) return;

    const canonical = item.canonical_item_code || item.item_code;
    if (!canonical || lastSuppliersCache[canonical]) return;
    if (!item.selected_analytics_branch && !item.last_po_no) return;

    setLoadingLastSupCode(canonical);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/erp/items/last-suppliers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          items: [
            {
              item_code: canonical,
              sbu: item.selected_analytics_branch || 'legacy_old_spareparts',
              last_po_date: item.last_po_date || '',
              last_po_no: item.last_po_no || '',
            },
          ],
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.suppliers) {
          setLastSuppliersCache((prev) => ({ ...prev, ...json.suppliers }));
        }
      }
    } catch {
      /* non-fatal */
    } finally {
      setLoadingLastSupCode((cur) => (cur === canonical ? null : cur));
    }
  };

  const handleExportAuditCsv = () => {
    const headers = [
      'Invoice #',
      'System SI #',
      'Supplier',
      'SKU',
      'Description',
      'Qty',
      'Last Buy Cost (LKR)',
      'New Net Buy Rate (LKR)',
      'Cost Drift %',
      'Last Sell Price (LKR)',
      'Sell Price Source',
      'Old Unit Profit (LKR)',
      'Old Margin %',
      'New Unit Profit (LKR)',
      'New Margin %',
      'Margin Shift (pp)',
      'Line Profit Impact (LKR)',
      'WAC Blended Cost (LKR)',
      'Old KTH Stock',
      'Added Qty',
      'New KTH Stock',
      'Live KTH Stock',
      'Line Total (LKR)',
      'Flags',
    ];
    const rows = filteredItems.map((it) => {
      const flags = [
        it.is_margin_squeezed ? 'BELOW_COST' : '',
        it.is_margin_dropped ? 'MARGIN_DROPPED' : '',
        it.is_low_margin ? 'LOW_MARGIN' : '',
        it.is_price_hike ? 'COST_HIKE' : '',
        it.is_overstocked ? 'SLOW_STOCK' : '',
        Number(it.last_sell_price || 0) <= 0 ? 'NO_SELL_PRICE' : '',
      ]
        .filter(Boolean)
        .join(' | ');
      return [
        data?.invoice_number || invoiceMeta?.invoice_number || '',
        data?.system_invoice_number || '',
        data?.supplier_name || invoiceMeta?.supplier_name || '',
        it.item_code,
        it.description,
        it.invoiced_qty,
        it.last_cost > 0 ? it.last_cost.toFixed(2) : '',
        it.invoiced_unit_price.toFixed(2),
        it.last_cost > 0 ? `${it.cost_var_pct}%` : '',
        it.last_sell_price > 0 ? it.last_sell_price.toFixed(2) : '',
        it.last_sell_price_branch ? formatBranchLabel(it.last_sell_price_branch) : '',
        it.old_unit_profit != null ? it.old_unit_profit.toFixed(2) : '',
        it.old_gross_margin_pct != null ? `${it.old_gross_margin_pct.toFixed(1)}%` : '',
        it.last_sell_price > 0 ? it.unit_profit_spread.toFixed(2) : '',
        it.last_sell_price > 0 ? `${it.gross_margin_pct.toFixed(1)}%` : '',
        it.margin_diff_pp != null ? `${it.margin_diff_pp > 0 ? '+' : ''}${it.margin_diff_pp.toFixed(1)}` : '',
        it.line_profit_diff != null ? it.line_profit_diff.toFixed(2) : '',
        it.wac_new_unit_cost != null ? it.wac_new_unit_cost.toFixed(2) : '',
        it.old_kth_stock,
        it.kth_stock_increase_qty,
        it.new_kth_stock,
        it.live_kth_stock,
        it.invoiced_total.toFixed(2),
        flags,
      ];
    });
    const safeInv = String(data?.invoice_number || invoiceMeta?.invoice_number || 'invoice').replace(/[^A-Za-z0-9_-]/g, '_');
    downloadCsv(`invoice_audit_${safeInv}.csv`, headers, rows);
  };

  const supplierName = data?.supplier_name || invoiceMeta?.supplier_name || 'Supplier';
  const invoiceNo = data?.invoice_number || invoiceMeta?.invoice_number || '—';
  const systemSiNo = data?.system_invoice_number || invoiceMeta?.system_invoice_number || null;
  const poNumber = data?.po_number || invoiceMeta?.po_number || '—';
  const grnNumber = data?.grn_number || invoiceMeta?.grn_number || null;
  const grnDate = data?.grn_date || invoiceMeta?.grn_date || null;
  const branch = data?.receiving_branch || invoiceMeta?.branch || 'spareparts';
  const paymentStatus = String(data?.payment_status || invoiceMeta?.payment_status || 'UNPAID').toUpperCase();
  const isPaid = paymentStatus === 'PAID' || paymentStatus === 'COMPLETED' || invoiceMeta?.is_paid;
  const isOverdue = Boolean(data?.is_overdue ?? invoiceMeta?.is_overdue);
  const daysOverdue = Number(data?.days_overdue ?? invoiceMeta?.days_overdue ?? 0);
  const dueDate = data?.due_date || invoiceMeta?.due_date || null;
  const chequeNo = data?.cheque_number || invoiceMeta?.cheque_number || null;

  const grandTotal = Number(data?.grand_total ?? invoiceMeta?.grand_total ?? 0);
  const totalColCount = 9;

  return (
    <div className="space-y-4">
      {/* Top Wayfinding & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-semibold transition-colors kth-focus-ring"
          >
            <ArrowLeft size={13} aria-hidden="true" />
            All Supplier Invoices
          </button>

          {invoicePosition && invoicePosition.total > 1 && (
            <div className="inline-flex items-center gap-1 bg-white border border-neutral-200 rounded-lg p-0.5">
              <button
                type="button"
                disabled={!invoicePosition.hasPrev}
                onClick={onPrevInvoice}
                aria-label="Previous invoice"
                className="p-1.5 rounded-md text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 disabled:opacity-35 transition-colors kth-focus-ring"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <span className="px-2 text-[11px] font-mono tabular-nums text-neutral-600">
                {invoicePosition.index + 1} / {invoicePosition.total}
              </span>
              <button
                type="button"
                disabled={!invoicePosition.hasNext}
                onClick={onNextInvoice}
                aria-label="Next invoice"
                className="p-1.5 rounded-md text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 disabled:opacity-35 transition-colors kth-focus-ring"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(data?.original_slip_url || invoiceMeta?.has_slip) && (
            <button
              type="button"
              onClick={onOpenSlip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-semibold transition-colors kth-focus-ring"
            >
              <FileText size={13} aria-hidden="true" />
              Original Slip
            </button>
          )}
          <button
            type="button"
            disabled={loading || filteredItems.length === 0}
            onClick={handleExportAuditCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-semibold transition-colors disabled:opacity-40 kth-focus-ring"
          >
            <Download size={13} aria-hidden="true" />
            Export Audit Sheet
          </button>
          {!isPaid && onGoToPayments && (
            <button
              type="button"
              onClick={onGoToPayments}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
            >
              <CreditCard size={13} aria-hidden="true" />
              Go to Payments
            </button>
          )}
        </div>
      </div>

      {/* Invoice Document Header Box */}
      <div className="bg-white border border-neutral-300 rounded-md overflow-hidden">
        {/* Straight Flat Brand Top Bar (avoids curved CSS border-radius corner miter) */}
        <div className="h-[3px] w-full bg-[#ee1c24]" aria-hidden="true" />

        {/* Top Row: Supplier Identity (Left) + Boxed Invoice Total Cell (Right) */}
        <div className="flex flex-col sm:flex-row sm:items-stretch justify-between">
          <div className="px-5 py-4 min-w-0 flex-1 flex flex-col justify-center gap-2">
            <h3 className="text-lg font-extrabold text-neutral-900 tracking-tight truncate">
              {supplierName}
            </h3>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-bold text-neutral-800 bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded">
                {invoiceNo}
              </span>
              {systemSiNo && (
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                  SI: {systemSiNo}
                </span>
              )}
              {isPaid ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 size={11} aria-hidden="true" />
                  Paid{chequeNo ? ` · Chq #${chequeNo}` : ''}
                </span>
              ) : isOverdue ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                  <AlertTriangle size={11} aria-hidden="true" />
                  Overdue {daysOverdue}d
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-neutral-100 text-neutral-700 border border-neutral-200">
                  Unpaid{dueDate ? ` · Due ${formatShortDate(dueDate)}` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="px-5 py-4 sm:min-w-[230px] bg-neutral-50/70 border-t sm:border-t-0 sm:border-l border-neutral-200 flex flex-col justify-center sm:text-right shrink-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Invoice Total
            </p>
            <p className="text-xl font-extrabold font-mono tabular-nums text-neutral-900 mt-0.5">
              LKR {fmt(grandTotal)}
            </p>
            {!loading && (
              <p className="text-[11px] text-neutral-500 font-mono tabular-nums mt-0.5 flex sm:justify-end items-center gap-2 flex-wrap">
                <span className="font-sans">
                  {items.length} line item{items.length === 1 ? '' : 's'}
                </span>
                {Number(data?.header_discount) > 0 && (
                  <span className="text-emerald-700 font-semibold">
                    Disc -LKR {fmt(data.header_discount)}
                  </span>
                )}
                {Number(data?.tax) > 0 && (
                  <span className="text-neutral-600">
                    Tax +LKR {fmt(data.tax)}
                  </span>
                )}
              </p>
            )}
          </div>
        </div>

        {/* Bottom 4-Column Divided Box Metadata Grid */}
        <div className="bg-neutral-50 border-t border-neutral-200 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
          <div className="px-5 py-2.5 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              PO Number
            </p>
            <p className="text-xs font-mono font-bold text-neutral-900 mt-0.5 truncate tabular-nums">
              {poNumber}
            </p>
          </div>

          <div className="px-5 py-2.5 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              GRN Reference
            </p>
            <p className="text-xs font-mono font-bold text-neutral-900 mt-0.5 truncate tabular-nums">
              {grnNumber || 'Pending'}
              {grnDate && (
                <span className="font-sans font-normal text-neutral-500 ml-1.5">
                  · {formatShortDate(grnDate)}
                </span>
              )}
            </p>
          </div>

          <div className="px-5 py-2.5 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Invoice Date
            </p>
            <p className="text-xs font-bold text-neutral-900 mt-0.5 truncate tabular-nums">
              {formatShortDate(data?.invoice_date || invoiceMeta?.invoice_date)}
            </p>
          </div>

          <div className="px-5 py-2.5 min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Branch
            </p>
            <p className="text-xs font-bold text-neutral-900 mt-0.5 truncate">
              {formatBranchLabel(branch)}
            </p>
          </div>
        </div>

        {/* Duplicate Invoice Alert */}
        {!loading && data?.is_potential_duplicate && (
          <div
            role="alert"
            className="px-5 py-2.5 bg-red-50 border-t border-red-200 flex items-center gap-2.5 text-xs text-red-900"
          >
            <Copy size={15} className="text-[#ee1c24] shrink-0" aria-hidden="true" />
            <span>
              <strong>Potential Duplicate Invoice Detected:</strong> Another invoice record in the system matches this supplier with the same invoice number or date and amount. Verify before authorizing payment.
            </span>
          </div>
        )}
      </div>

      {loading ? (
        <DetailSkeleton />
      ) : error ? (
        <div className="erp-panel p-10 flex flex-col items-center justify-center gap-3 text-center" role="alert">
          <AlertCircle size={28} className="text-red-600" aria-hidden="true" />
          <p className="text-sm font-bold text-neutral-900">{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
            >
              Retry
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Main Invoice Line-Item Table */}
          <div className="erp-panel overflow-hidden">
            {/* Table Controls: Filter Pills + Item Search */}
            <div className="px-4 py-3 border-b border-neutral-200 bg-neutral-50/80 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-900">
                    Invoice Line-Item Margin &amp; All-KTH Stock Audit ({filteredItems.length} of {items.length})
                  </h4>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Click any row to inspect Weighted Average Cost (WAC), sales velocity, previous supplier, and price history
                  </p>
                </div>
                {data?.analytics_source === 'stored_snapshot' && (
                  <span className="text-[11px] font-medium text-neutral-500 bg-white border border-neutral-200 rounded-md px-2.5 py-1 tabular-nums">
                    Saved Analytics{data?.analytics_generated_at ? ` · ${formatShortDate(data.analytics_generated_at)}` : ''}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200/80">
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter line items">
                  {[
                    { id: 'all', label: `All (${itemCounts.all})`, show: true },
                    { id: 'margin_dropped', label: `Margin Dropped (${itemCounts.marginDropped})`, show: itemCounts.marginDropped > 0, danger: true },
                    { id: 'below_cost', label: `Below Cost (${itemCounts.belowCost})`, show: itemCounts.belowCost > 0, danger: true },
                    { id: 'price_hike', label: `Cost Hike ≥10% (${itemCounts.priceHike})`, show: itemCounts.priceHike > 0 },
                    { id: 'slow_stock', label: `Slow Stock (${itemCounts.slowStock})`, show: itemCounts.slowStock > 0 },
                    { id: 'unpriced', label: `No Sell Price (${itemCounts.unpriced})`, show: itemCounts.unpriced > 0 },
                  ]
                    .filter((f) => f.show)
                    .map((pill) => {
                      const active = itemFilter === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setItemFilter(pill.id)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors tabular-nums kth-focus-ring ${
                            active
                              ? pill.danger
                                ? 'bg-[#ee1c24] text-white'
                                : 'bg-neutral-900 text-white'
                              : pill.danger
                                ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                : 'bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-100'
                          }`}
                        >
                          {pill.label}
                        </button>
                      );
                    })}
                </div>

                {items.length > 5 && (
                  <div className="relative w-full sm:w-56">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
                    <input
                      type="text"
                      aria-label="Filter items in this invoice"
                      value={itemSearch}
                      onChange={(e) => setItemSearch(e.target.value)}
                      placeholder="Filter SKU or item..."
                      className="erp-input w-full pl-8 pr-2.5 py-1 text-xs"
                    />
                  </div>
                )}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-bold text-neutral-900">
                  {items.length === 0 ? 'No line items found on this invoice' : 'No line items match this filter'}
                </p>
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setItemFilter('all');
                      setItemSearch('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-semibold kth-focus-ring"
                  >
                    Show all {items.length} items
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[1060px]">
                  <thead className="sticky top-0 z-10">
                    {/* Grouped Super-Header Row */}
                    <tr className="bg-neutral-50 border-b border-neutral-200 text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      <th colSpan={4} className="py-1.5 px-3 text-left border-r border-neutral-200">
                        Line Item &amp; Pricing (LKR)
                      </th>
                      <th
                        colSpan={3}
                        className="py-1.5 px-3 text-center border-r border-neutral-200 bg-neutral-100/70 text-neutral-700"
                      >
                        Profit &amp; Margin at Last Sell Price (LKR / %)
                      </th>
                      <th colSpan={2} className="py-1.5 px-3 text-right">
                        Inventory &amp; Line Value
                      </th>
                    </tr>
                    {/* Column Header Row */}
                    <tr className="erp-th">
                      <SortTh
                        label="Item SKU & Description"
                        sortKey="item_code"
                        sortCfg={sortCfg}
                        onSort={handleSort}
                        align="left"
                        className="sticky left-0 bg-neutral-50 z-10 pl-4"
                      />
                      <SortTh label="Qty" sortKey="qty" sortCfg={sortCfg} onSort={handleSort} />
                      <SortTh label="Buy: Last → New" sortKey="inv_price" sortCfg={sortCfg} onSort={handleSort} />
                      <SortTh
                        label="Last Sell Price"
                        sortKey="last_sell"
                        sortCfg={sortCfg}
                        onSort={handleSort}
                        className="border-r border-neutral-200"
                      />
                      <SortTh
                        label="Old (Last Buy)"
                        sortKey="old_margin"
                        sortCfg={sortCfg}
                        onSort={handleSort}
                        className="bg-neutral-100/40"
                      />
                      <SortTh
                        label="New (This Inv)"
                        sortKey="new_margin"
                        sortCfg={sortCfg}
                        onSort={handleSort}
                        className="bg-neutral-100/40"
                      />
                      <SortTh
                        label="Δ Shift"
                        sortKey="margin_diff"
                        sortCfg={sortCfg}
                        onSort={handleSort}
                        className="bg-neutral-100/40 border-r border-neutral-200"
                      />
                      <SortTh label="KTH Stock (Old → New)" sortKey="stock" sortCfg={sortCfg} onSort={handleSort} />
                      <SortTh label="Line Total" sortKey="line_total" sortCfg={sortCfg} onSort={handleSort} className="pr-4" />
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-neutral-200 text-xs">
                    {filteredItems.map((it) => {
                      const isExpanded = expandedRowKey === it._rowKey;
                      const canonical = it.canonical_item_code || it.item_code;
                      const lastSupInfo = lastSuppliersCache[canonical] || lastSuppliersCache[it.item_code] || null;
                      const lastSupName = lastSupInfo?.last_supplier || '';
                      const isSameSup =
                        lastSupName &&
                        supplierName &&
                        lastSupName.trim().toLowerCase() === supplierName.trim().toLowerCase();

                      const invQty = Number(it.invoiced_qty || 1);
                      const invPrice = Number(it.invoiced_unit_price || 0);
                      const lastCost = Number(it.last_cost || 0);
                      const lastSell = Number(it.last_sell_price || 0);
                      const costVarPct = Number(it.cost_var_pct || 0);
                      const newProfit = Number(it.unit_profit_spread || 0);
                      const newMargin = Number(it.gross_margin_pct || 0);
                      const oldProfit = it.old_unit_profit;
                      const oldMargin = it.old_gross_margin_pct;
                      const marginDiff = it.margin_diff_pp;
                      const lineProfitDiff = it.line_profit_diff;
                      const oldStk = Number(it.old_kth_stock ?? 0);
                      const newStk = Number(it.new_kth_stock ?? 0);
                      const liveStk = Number(it.live_kth_stock ?? it.total_kth_stock ?? 0);
                      const addedStk = Number(it.kth_stock_increase_qty ?? invQty);
                      const stkPct = it.kth_stock_increase_pct;
                      const basisText = stockBasisLabel(it.stock_basis);
                      const soldAfterGrn = Math.round((newStk - liveStk) * 100) / 100;
                      const monthsCover = computeMonthsCover(newStk, it.sold_since_last, it.last_po_date);

                      const rowBg = it.is_margin_squeezed
                        ? 'bg-red-50/45 hover:bg-red-50/75'
                        : isExpanded
                          ? 'bg-neutral-100/80'
                          : 'hover:bg-neutral-50';

                      return (
                        <React.Fragment key={it._rowKey}>
                          <tr
                            id={`inv-item-row-${it._rowKey}`}
                            tabIndex={0}
                            onClick={() => handleToggleRow(it)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleToggleRow(it);
                              }
                            }}
                            className={`cursor-pointer transition-colors kth-focus-ring ${rowBg}`}
                          >
                            {/* 1. SKU & Flags (sticky left) */}
                            <td
                              className={`py-3 pl-4 pr-3 align-top sticky left-0 z-[1] ${
                                isExpanded
                                  ? 'border-l-[3px] border-l-[#ee1c24] bg-neutral-100'
                                  : it.is_margin_squeezed
                                    ? 'border-l-[3px] border-l-[#ee1c24] bg-red-50/70'
                                    : 'border-l-[3px] border-l-transparent bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-neutral-900 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200 text-[11px]">
                                  {it.item_code}
                                </span>
                                {it.is_margin_squeezed && (
                                  <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                    Below Cost
                                  </span>
                                )}
                                {!it.is_margin_squeezed && it.is_low_margin && (
                                  <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
                                    Low Margin
                                  </span>
                                )}
                                {it.is_overstocked && (
                                  <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">
                                    Slow Stock
                                  </span>
                                )}
                                {lastCost <= 0 && (
                                  <span className="erp-badge bg-neutral-100 text-neutral-600 border-neutral-200">
                                    First Buy
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 mt-1">
                                <p className="text-xs text-neutral-600 max-w-[230px] truncate" title={it.description}>
                                  {it.description}
                                </p>
                                {isExpanded ? (
                                  <ChevronUp size={13} className="text-neutral-400 shrink-0" aria-hidden="true" />
                                ) : (
                                  <ChevronDown size={13} className="text-neutral-400 shrink-0" aria-hidden="true" />
                                )}
                              </div>
                            </td>

                            {/* 2. Qty */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-neutral-900 whitespace-nowrap align-top">
                              {fmtQty(invQty)}
                            </td>

                            {/* 3. Buy Rate: Last -> New + Sparkline */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              <div className="font-bold text-neutral-900">
                                {fmt(invPrice)}
                              </div>
                              {it.gross_unit_price && it.gross_unit_price > invPrice + 0.01 && (
                                <span className="block text-[10px] text-neutral-500">
                                  List {fmt(it.gross_unit_price)} (net)
                                </span>
                              )}
                              <div className="flex items-center justify-end gap-1.5 mt-0.5 text-[11px]">
                                {lastCost > 0 ? (
                                  <>
                                    <span className="text-neutral-500">Last {fmt(lastCost)}</span>
                                    {Math.abs(costVarPct) > 0.05 && (
                                      <span
                                        className={`font-semibold ${
                                          costVarPct > 0 ? 'text-red-700' : 'text-emerald-700'
                                        }`}
                                      >
                                        {costVarPct > 0 ? `↑+${costVarPct}%` : `↓${costVarPct}%`}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-neutral-400 font-sans">No prior cost</span>
                                )}
                              </div>
                              {Array.isArray(it.price_history) && it.price_history.length > 0 && (
                                <div className="mt-1 flex justify-end">
                                  <PriceHistorySparkline
                                    history={it.price_history}
                                    currentRate={invPrice}
                                    itemCode={it.item_code}
                                  />
                                </div>
                              )}
                            </td>

                            {/* 4. Counter Sell = Last Sell Price */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top border-r border-neutral-200">
                              {lastSell > 0 ? (
                                <>
                                  <span className="font-bold text-neutral-900">{fmt(lastSell)}</span>
                                  {it.last_sell_price_branch && (
                                    <span className="block text-[10px] font-sans text-neutral-500 mt-0.5">
                                      Last Sell · {formatBranchLabel(it.last_sell_price_branch)}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="text-neutral-400 font-sans text-[11px]">Not set</span>
                              )}
                            </td>

                            {/* 5A. Old Profit & Margin (Last Buy) */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40">
                              {oldProfit != null && oldMargin != null ? (
                                <>
                                  <span className={`font-semibold ${oldProfit >= 0 ? 'text-neutral-700' : 'text-red-700'}`}>
                                    {oldProfit >= 0 ? `+${fmt(oldProfit)}` : `-${fmt(Math.abs(oldProfit))}`}
                                  </span>
                                  <span className="block text-[11px] font-semibold text-neutral-500 mt-0.5">
                                    {oldMargin.toFixed(1)}%
                                  </span>
                                </>
                              ) : (
                                <span className="text-neutral-400 font-sans text-[11px]">
                                  {lastSell <= 0 ? '—' : 'First buy'}
                                </span>
                              )}
                            </td>

                            {/* 5B. New Profit & Margin (This Invoice) */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40">
                              {lastSell > 0 ? (
                                <>
                                  <span
                                    className={`font-bold ${
                                      newProfit < 0 || it.is_margin_dropped
                                        ? 'text-red-700'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {newProfit >= 0 ? `+${fmt(newProfit)}` : `-${fmt(Math.abs(newProfit))}`}
                                  </span>
                                  <span
                                    className={`block text-[11px] font-bold mt-0.5 ${
                                      it.is_margin_squeezed || it.is_margin_dropped
                                        ? 'text-red-700'
                                        : newMargin >= 15
                                          ? 'text-emerald-700'
                                          : newMargin >= 12
                                            ? 'text-neutral-700'
                                            : 'text-amber-700'
                                    }`}
                                  >
                                    {newMargin.toFixed(1)}%
                                  </span>
                                </>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            {/* 5C. Δ Margin Shift (RED whenever New Margin < Old Margin!) */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40 border-r border-neutral-200">
                              {marginDiff != null ? (
                                <div>
                                  {it.is_margin_dropped ? (
                                    <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                      <ArrowDownRight size={11} aria-hidden="true" />
                                      {marginDiff.toFixed(1)} pp
                                    </span>
                                  ) : marginDiff > 0.05 ? (
                                    <span className="erp-badge bg-emerald-50 text-emerald-700 border-emerald-200">
                                      <ArrowUpRight size={11} aria-hidden="true" />
                                      +{marginDiff.toFixed(1)} pp
                                    </span>
                                  ) : (
                                    <span className="text-[11px] text-neutral-500 font-medium">
                                      0.0 pp
                                    </span>
                                  )}
                                  {lineProfitDiff != null && Math.abs(lineProfitDiff) >= 0.5 && (
                                    <span
                                      className={`block text-[11px] font-semibold mt-0.5 ${
                                        lineProfitDiff < 0 ? 'text-red-700' : 'text-emerald-700'
                                      }`}
                                      title={`Total line profit impact across ${fmtQty(invQty)} unit(s)`}
                                    >
                                      {lineProfitDiff > 0 ? '+' : '-'}{fmt(Math.abs(lineProfitDiff))}
                                    </span>
                                  )}
                                </div>
                              ) : it.is_margin_squeezed ? (
                                <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                  <AlertTriangle size={10} aria-hidden="true" /> Loss
                                </span>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            {/* 6. All KTH Network Stock (Old -> New) */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              <div className="flex items-baseline justify-end gap-1">
                                <span className="text-neutral-500">{fmtQty(oldStk)}</span>
                                <span className="text-neutral-400">→</span>
                                <span className="font-bold text-neutral-900">{fmtQty(newStk)}</span>
                              </div>
                              <div className="text-[11px] text-neutral-600 mt-0.5">
                                <span className="font-semibold text-neutral-800">+{fmtQty(addedStk)}</span>
                                {stkPct != null ? (
                                  <span className="text-neutral-500 ml-1">(+{stkPct}%)</span>
                                ) : (
                                  <span className="text-neutral-500 ml-1 font-sans">(New)</span>
                                )}
                              </div>
                              <div className="text-[10px] font-sans text-neutral-500 mt-0.5 flex items-center justify-end gap-1.5">
                                {data?.analytics_source !== 'stored_snapshot' && Math.abs(soldAfterGrn) > 0.01 && it.stock_basis !== 'projected' && (
                                  <span className="font-mono text-neutral-700">Now: {fmtQty(liveStk)}</span>
                                )}
                                {(it.stock_basis === 'projected' || it.stock_basis === 'estimated_from_live') && (
                                  <span className="text-neutral-400">{basisText}</span>
                                )}
                              </div>
                            </td>

                            {/* 7. Line Total */}
                            <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              <span className="font-bold text-neutral-900">{fmt(it.invoiced_total)}</span>
                            </td>
                          </tr>

                          {/* Expanded Accountant Deep-Dive Panel */}
                          {isExpanded && (
                            <tr className="bg-neutral-50">
                              <td
                                colSpan={totalColCount}
                                className="p-4 sm:p-5 border-b border-neutral-200 border-l-[3px] border-l-[#ee1c24]"
                              >
                                <div className="space-y-4">
                                  {/* 3 Accountant Decision Cards */}
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    {/* Card 1: Weighted Average Cost (WAC) */}
                                    <div className="bg-white rounded-lg border border-neutral-200 p-3.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                        Blended Cost (WAC)
                                      </p>
                                      <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                        {it.wac_new_unit_cost != null ? `LKR ${fmt(it.wac_new_unit_cost)}` : '—'}
                                      </p>
                                      <p className="text-[11px] text-neutral-600 mt-1 tabular-nums">
                                        {it.wac_gross_margin_pct != null
                                          ? `Blended margin: ${it.wac_gross_margin_pct.toFixed(1)}% across ${fmtQty(newStk)} units`
                                          : 'Post-receipt inventory valuation basis'}
                                      </p>
                                    </div>

                                    {/* Card 2: Sales Velocity & Working Capital Cover */}
                                    <div className="bg-white rounded-lg border border-neutral-200 p-3.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                        Velocity &amp; Stock Cover
                                      </p>
                                      <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                        {fmtQty(it.sold_since_last || 0)} sold since last PO
                                      </p>
                                      <p
                                        className={`text-[11px] mt-1 tabular-nums ${
                                          monthsCover?.warning ? 'text-amber-800 font-semibold' : 'text-neutral-600'
                                        }`}
                                      >
                                        {monthsCover ? monthsCover.label : `Live KTH Stock: ${fmtQty(liveStk)}`}
                                      </p>
                                    </div>

                                    {/* Card 4: Previous Supplier Audit */}
                                    <div className="bg-white rounded-lg border border-neutral-200 p-3.5">
                                      <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5 mb-1">
                                        <Truck size={12} aria-hidden="true" />
                                        Previous Supplier
                                      </p>
                                      {loadingLastSupCode === canonical && !lastSupName ? (
                                        <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                                          <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Resolving…
                                        </p>
                                      ) : lastSupName ? (
                                        <div>
                                          <p className="text-xs font-bold text-neutral-900 truncate" title={lastSupName}>
                                            {lastSupName}
                                          </p>
                                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                            <span
                                              className={`erp-badge ${
                                                isSameSup
                                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                                              }`}
                                            >
                                              {isSameSup ? 'Same Supplier' : 'Supplier Changed'}
                                            </span>
                                            {it.last_po_date && (
                                              <span className="text-[10px] font-mono text-neutral-500">
                                                {it.last_po_date}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      ) : (
                                        <p className="text-xs text-neutral-500">
                                          {it.last_po_no ? `Last PO: ${it.last_po_no}` : 'No prior GRN recorded'}
                                        </p>
                                      )}
                                    </div>
                                  </div>

                                  {/* Counter Sell Price Consistency Across WebERP Branches */}
                                  {(it.branch_stock_breakdown || []).some(
                                    (b) => Number(b.last_sell_price || 0) > 0 || Number(b.last_cost || 0) > 0
                                  ) && (
                                    <div className="bg-white rounded-lg border border-neutral-200 overflow-hidden">
                                      <div className="px-3.5 py-2 bg-neutral-50 border-b border-neutral-200 flex items-center gap-1.5">
                                        <Building2 size={12} className="text-neutral-500" aria-hidden="true" />
                                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-700">
                                          WebERP Counter Sell Price &amp; Prior Cost Check (LKR)
                                        </p>
                                      </div>
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-left text-xs">
                                          <thead className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 border-b border-neutral-200">
                                            <tr>
                                              <th scope="col" className="px-3.5 py-1.5">SBU / Branch</th>
                                              <th scope="col" className="px-3.5 py-1.5 text-right">Last Sell Price</th>
                                              <th scope="col" className="px-3.5 py-1.5 text-right">Last Buy Cost</th>
                                              <th scope="col" className="px-3.5 py-1.5 text-right">Sold Since PO</th>
                                              <th scope="col" className="px-3.5 py-1.5 text-right">Last PO Date</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-neutral-100 font-mono tabular-nums">
                                            {it.branch_stock_breakdown
                                              .filter(
                                                (b) =>
                                                  Number(b.last_sell_price || 0) > 0 ||
                                                  Number(b.last_cost || 0) > 0 ||
                                                  Number(b.sold_since_last || 0) > 0
                                              )
                                              .map((b) => (
                                                <tr key={b.key}>
                                                  <td className="px-3.5 py-1.5 font-sans font-semibold text-neutral-800">
                                                    {formatBranchLabel(b.key)}
                                                    {b.key === it.last_sell_price_branch && (
                                                      <span className="ml-1.5 text-[10px] text-neutral-500 font-normal">
                                                        (used)
                                                      </span>
                                                    )}
                                                  </td>
                                                  <td className="px-3.5 py-1.5 text-right font-bold text-neutral-900">
                                                    {Number(b.last_sell_price) > 0 ? fmt(b.last_sell_price) : '—'}
                                                  </td>
                                                  <td className="px-3.5 py-1.5 text-right text-neutral-700">
                                                    {Number(b.last_cost) > 0 ? fmt(b.last_cost) : '—'}
                                                  </td>
                                                  <td className="px-3.5 py-1.5 text-right text-neutral-700">
                                                    {fmtQty(b.sold_since_last)}
                                                  </td>
                                                  <td className="px-3.5 py-1.5 text-right text-neutral-500">
                                                    {b.last_po_date || '—'}
                                                  </td>
                                                </tr>
                                              ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  )}

                                  {/* Local Purchase Price History Timeline */}
                                  {(it.price_history || []).length > 0 && (
                                    <div className="bg-white rounded-lg border border-neutral-200 overflow-hidden">
                                      <div className="px-3.5 py-2 bg-neutral-50 border-b border-neutral-200 flex items-center gap-1.5">
                                        <History size={12} className="text-neutral-500" aria-hidden="true" />
                                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-700">
                                          Recent Purchase Price History for {it.item_code} (LKR)
                                        </p>
                                      </div>
                                      <table className="w-full text-left text-xs">
                                        <thead className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 border-b border-neutral-200">
                                          <tr>
                                            <th scope="col" className="px-3.5 py-1.5">Date</th>
                                            <th scope="col" className="px-3.5 py-1.5">Invoice / PO #</th>
                                            <th scope="col" className="px-3.5 py-1.5">Supplier</th>
                                            <th scope="col" className="px-3.5 py-1.5 text-right">Qty</th>
                                            <th scope="col" className="px-3.5 py-1.5 text-right">Billed Rate</th>
                                            <th scope="col" className="px-3.5 py-1.5 text-right">vs Current</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-neutral-100 font-mono tabular-nums">
                                          {it.price_history.map((h, hIdx) => {
                                            const hPrice = Number(h.unit_price || 0);
                                            const delta = hPrice > 0 ? ((invPrice - hPrice) / hPrice) * 100 : 0;
                                            return (
                                              <tr key={`${h.invoice_id}-${hIdx}`}>
                                                <td className="px-3.5 py-1.5 text-neutral-600">{formatShortDate(h.date)}</td>
                                                <td className="px-3.5 py-1.5 font-semibold text-neutral-800">
                                                  {h.invoice_number || h.po_number || '—'}
                                                </td>
                                                <td className="px-3.5 py-1.5 font-sans text-neutral-700 truncate max-w-[200px]">
                                                  {h.supplier}
                                                </td>
                                                <td className="px-3.5 py-1.5 text-right text-neutral-700">{fmtQty(h.qty)}</td>
                                                <td className="px-3.5 py-1.5 text-right font-bold text-neutral-900">
                                                  {fmt(hPrice)}
                                                </td>
                                                <td
                                                  className={`px-3.5 py-1.5 text-right font-semibold ${
                                                    delta > 0.1
                                                      ? 'text-red-700'
                                                      : delta < -0.1
                                                        ? 'text-emerald-700'
                                                        : 'text-neutral-500'
                                                  }`}
                                                >
                                                  {delta > 0.1 ? `+${delta.toFixed(1)}%` : delta < -0.1 ? `${delta.toFixed(1)}%` : '0%'}
                                                </td>
                                              </tr>
                                            );
                                          })}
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

                  {/* Invoice Totals Reconciliation Footer */}
                  <tfoot className="bg-neutral-50 border-t-2 border-neutral-300 text-xs font-mono tabular-nums">
                    <tr>
                      <td className="py-3 pl-4 pr-3 font-sans font-bold text-[11px] uppercase tracking-wider text-neutral-700 sticky left-0 bg-neutral-50">
                        Invoice Totals ({filteredItems.length} SKU{filteredItems.length === 1 ? '' : 's'})
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-neutral-900">
                        {fmtQty(footerTotals.qtySum)}
                      </td>
                      <td className="py-3 px-3 text-right text-[11px] text-neutral-500 font-sans">
                        Net Total
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-neutral-900 border-r border-neutral-200">
                        {footerTotals.retailSum > 0 ? fmt(footerTotals.retailSum) : '—'}
                      </td>

                      <td className="py-3 px-3 text-right bg-neutral-100/50">
                        {footerTotals.oldProfit != null ? (
                          <>
                            <span className="font-bold text-neutral-800 block">
                              {footerTotals.oldProfit >= 0 ? '+' : '-'}{fmt(Math.abs(footerTotals.oldProfit))}
                            </span>
                            <span className="text-[11px] text-neutral-500">
                              {footerTotals.oldMargin.toFixed(1)}%
                            </span>
                          </>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right bg-neutral-100/50">
                        {footerTotals.newProfit != null ? (
                          <>
                            <span
                              className={`font-bold block ${
                                footerTotals.newProfit < 0 || (footerTotals.marginDiff != null && footerTotals.marginDiff < -0.05)
                                  ? 'text-red-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {footerTotals.newProfit >= 0 ? '+' : '-'}{fmt(Math.abs(footerTotals.newProfit))}
                            </span>
                            <span
                              className={`text-[11px] font-bold ${
                                footerTotals.marginDiff != null && footerTotals.marginDiff < -0.05
                                  ? 'text-red-700'
                                  : footerTotals.newMargin >= 15
                                    ? 'text-emerald-700'
                                    : footerTotals.newMargin >= 12
                                      ? 'text-neutral-700'
                                      : 'text-red-700'
                              }`}
                            >
                              {footerTotals.newMargin.toFixed(1)}%
                            </span>
                          </>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right bg-neutral-100/50 border-r border-neutral-200">
                        {footerTotals.marginDiff != null ? (
                          <>
                            <span
                              className={`font-bold block ${
                                footerTotals.marginDiff < -0.05
                                  ? 'text-red-700'
                                  : footerTotals.marginDiff > 0.05
                                    ? 'text-emerald-700'
                                    : 'text-neutral-600'
                              }`}
                            >
                              {footerTotals.marginDiff > 0 ? '+' : ''}{footerTotals.marginDiff.toFixed(1)} pp
                            </span>
                            {footerTotals.profitDiff != null && (
                              <span
                                className={`text-[11px] font-semibold ${
                                  footerTotals.profitDiff < 0 ? 'text-red-700' : 'text-emerald-700'
                                }`}
                              >
                                {footerTotals.profitDiff > 0 ? '+' : '-'}{fmt(Math.abs(footerTotals.profitDiff))}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right font-bold text-neutral-900">
                        <span className="text-neutral-500 font-semibold">{fmtQty(footerTotals.oldStockSum)}</span>
                        <span className="text-neutral-400 mx-1">→</span>
                        <span>{fmtQty(footerTotals.newStockSum)}</span>
                        <span className="block text-[11px] font-semibold text-neutral-600">
                          +{fmtQty(footerTotals.addedStockSum)} added
                        </span>
                      </td>

                      <td className="py-3 pl-3 pr-4 text-right font-extrabold text-neutral-900">
                        {fmt(footerTotals.invTotalSum)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default InvoiceAnalyticsDetail;
