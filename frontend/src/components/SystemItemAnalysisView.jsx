import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  AlertCircle, RefreshCw, ChevronDown, ChevronUp, Search, ArrowLeft,
  ArrowUpRight, ArrowDownRight, Truck,
  History, Eye, FileText, Filter, BarChart2, Layers, ListFilter, FileSpreadsheet, Loader2
} from 'lucide-react';
import InvoiceItemAnalyticsDrawer from './InvoiceItemAnalyticsDrawer';
import InvoiceAnalyticsList from './analytics/InvoiceAnalyticsList';
import InvoiceAnalyticsDetail from './analytics/InvoiceAnalyticsDetail';
import { PriceHistorySparkline } from './analytics/TufteMicroCharts';
import {
  fmt, fmtQty, formatBranchLabel, formatShortDate, stockBasisLabel
} from './analytics/analyticsFormatters';

const API = '/api';

const flattenUnpaidResponse = (payload) => {
  if (!Array.isArray(payload)) return [];
  const out = [];
  payload.forEach((entry) => {
    if (Array.isArray(entry?.suppliers)) {
      entry.suppliers.forEach((sup) => {
        (sup.invoices || []).forEach((inv) => {
          out.push({ ...inv, _branch: entry.branch || inv.branch || 'unassigned' });
        });
      });
    } else if (Array.isArray(entry?.invoices)) {
      entry.invoices.forEach((inv) => {
        out.push({ ...inv, _branch: inv.branch || 'unassigned' });
      });
    }
  });
  return out;
};

const AllItemsSkeletonRows = () => (
  <div className="divide-y divide-neutral-200" role="status" aria-label="Loading item analytics">
    {Array.from({ length: 6 }).map((_, idx) => (
      <div key={idx} className="px-4 py-3.5 grid grid-cols-8 gap-4 items-center">
        <div className="space-y-1.5 col-span-2">
          <div className="h-4 w-24 bg-neutral-100 rounded animate-pulse" />
          <div className="h-3 w-44 bg-neutral-100 rounded animate-pulse" />
        </div>
        <div className="space-y-1.5">
          <div className="h-3.5 w-28 bg-neutral-100 rounded animate-pulse" />
          <div className="h-3 w-20 bg-neutral-100 rounded animate-pulse" />
        </div>
        <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
        <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
        <div className="h-5 w-16 bg-neutral-100 rounded-md ml-auto animate-pulse" />
        <div className="h-4 w-20 bg-neutral-100 rounded ml-auto animate-pulse" />
        <div className="h-7 w-16 bg-neutral-100 rounded-lg ml-auto animate-pulse" />
      </div>
    ))}
    <span className="sr-only">Loading live WebERP item analytics…</span>
  </div>
);

const SystemItemAnalysisView = ({
  isAdmin = false,
  focusContext = null,
  onBackToPayments,
  onClearContext,
  onGoToPayments,
}) => {
  // Primary mode: 'invoices' (Invoice-first master -> detail) | 'items' (All Items cross-invoice)
  const [viewMode, setViewMode] = useState(
    focusContext?.invoiceIds?.length > 1 && !focusContext?.focusedInvoiceId ? 'items' : 'invoices'
  );

  // ── Invoice-First Master -> Detail State ─────────────────────────────────
  const [indexInvoices, setIndexInvoices] = useState([]);
  const [indexSummary, setIndexSummary] = useState(null);
  const [indexLoading, setIndexLoading] = useState(true);
  const [indexError, setIndexError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const [selectedInvoiceMeta, setSelectedInvoiceMeta] = useState(null);
  const [navOrderList, setNavOrderList] = useState([]);
  const [previewCache, setPreviewCache] = useState({});
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  // ── Cross-Invoice "All Items" Mode State ─────────────────────────────────
  const [itemsScope, setItemsScope] = useState('unpaid'); // 'unpaid' | 'all_entered'
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState(null);
  const [invoicesById, setInvoicesById] = useState({});
  const [analyticsMap, setAnalyticsMap] = useState({});

  const [searchQuery, setSearchQuery] = useState('');
  const [riskFilter, setRiskFilter] = useState('all'); // 'all' | 'margin_dropped' | 'below_cost' | 'price_hike' | 'slow_stock'
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [expandedRowKey, setExpandedRowKey] = useState(null);
  const [lastSuppliersCache, setLastSuppliersCache] = useState({});
  const [loadingLastSupplierKey, setLoadingLastSupplierKey] = useState(null);

  // Original Slip & Full Cockpit Drawer
  const [drawerState, setDrawerState] = useState({ open: false, invoice: null, initialTab: 'slip' });

  // ── Load Fast Invoice Index (PostgreSQL, all entered invoices) ───────────
  const loadInvoiceIndex = useCallback(async () => {
    setIndexLoading(true);
    setIndexError(null);
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/analytics-index`, { headers });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || 'Failed to load entered supplier invoices');
      setIndexInvoices(Array.isArray(json?.invoices) ? json.invoices : []);
      setIndexSummary(json?.summary || null);
      setLastUpdated(new Date());
    } catch (e) {
      setIndexError(e.message || 'Unable to load supplier invoices');
      setIndexInvoices([]);
    } finally {
      setIndexLoading(false);
    }
  }, []);

  // ── Load Single Invoice Detailed Live Analytics ──────────────────────────
  const loadSingleInvoiceAnalytics = useCallback(async (invoiceId, { forceRefresh = false } = {}) => {
    if (!invoiceId) return;
    if (!forceRefresh && previewCache[invoiceId]) {
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    setDetailLoading(true);
    setDetailError(null);
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/${invoiceId}/items-preview`, { headers });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail || 'Failed to load live invoice item analytics');
      setPreviewCache((prev) => ({ ...prev, [invoiceId]: json }));
    } catch (e) {
      setDetailError(e.message || 'Unable to load invoice analytics');
    } finally {
      setDetailLoading(false);
    }
  }, [previewCache]);

  // ── Load Cross-Invoice "All Items" Matrix (or Payment Focus Batch) ───────
  const loadAllItemsAnalytics = useCallback(async () => {
    setItemsLoading(true);
    setItemsError(null);
    const token = localStorage.getItem('token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    try {
      if (focusContext?.invoiceIds?.length > 0) {
        const targetIds = focusContext.invoiceIds;
        const invMap = {};
        (focusContext.invoices || []).forEach((inv) => {
          if (targetIds.includes(inv.id)) invMap[inv.id] = inv;
        });
        setInvoicesById(invMap);

        const preloaded = focusContext.preloadedMap || {};
        const missingIds = targetIds.filter((id) => !preloaded[id]);

        if (missingIds.length === 0) {
          const filteredMap = {};
          targetIds.forEach((id) => {
            if (preloaded[id]) filteredMap[id] = preloaded[id];
          });
          setAnalyticsMap(filteredMap);
          setPreviewCache((prev) => ({ ...prev, ...filteredMap }));
          setItemsLoading(false);
          return;
        }

        const batchRes = await fetch(`${API}/v2/supplier-invoices/batch-items-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ invoice_ids: targetIds }),
        });
        const batchJson = await batchRes.json();
        if (!batchRes.ok) throw new Error(batchJson?.detail || 'Failed to load payment item analytics');
        const byInv = batchJson.by_invoice || {};
        setAnalyticsMap(byInv);
        setPreviewCache((prev) => ({ ...prev, ...byInv }));
        return;
      }

      let targetInvoices = [];
      if (itemsScope === 'unpaid') {
        const res = await fetch(`${API}/v2/supplier-invoices/unpaid`, { headers });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.detail || 'Failed to fetch unpaid invoices');
        targetInvoices = flattenUnpaidResponse(json);
      } else {
        const res = await fetch(`${API}/v2/supplier-invoices/analytics-index`, { headers });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.detail || 'Failed to fetch synced invoices');
        const list = Array.isArray(json?.invoices) ? json.invoices : [];
        targetInvoices = list.slice(0, 50);
      }

      const invMap = {};
      targetInvoices.forEach((inv) => {
        invMap[inv.id] = inv;
      });
      setInvoicesById(invMap);

      const ids = targetInvoices.map((i) => i.id);
      if (ids.length === 0) {
        setAnalyticsMap({});
        return;
      }

      const batchRes = await fetch(`${API}/v2/supplier-invoices/batch-items-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ invoice_ids: ids }),
      });
      const batchJson = await batchRes.json();
      if (!batchRes.ok) throw new Error(batchJson?.detail || 'Failed to load live WebERP item analytics');
      const byInv = batchJson.by_invoice || {};
      setAnalyticsMap(byInv);
      setPreviewCache((prev) => ({ ...prev, ...byInv }));
    } catch (e) {
      setItemsError(e.message || 'Unable to load item analytics');
      setAnalyticsMap({});
    } finally {
      setItemsLoading(false);
    }
  }, [focusContext, itemsScope]);

  // Initial load of invoice index
  useEffect(() => {
    loadInvoiceIndex();
  }, [loadInvoiceIndex]);

  // Handle jump-in from Supplier Payments (`focusContext`)
  useEffect(() => {
    if (!focusContext) return;
    const preloaded = focusContext.preloadedMap || {};
    if (Object.keys(preloaded).length > 0) {
      setPreviewCache((prev) => ({ ...prev, ...preloaded }));
    }

    if (focusContext.focusedInvoiceId) {
      const targetMeta =
        (focusContext.invoices || []).find((i) => i.id === focusContext.focusedInvoiceId) || {
          id: focusContext.focusedInvoiceId,
          supplier_name: focusContext.supplierName,
        };
      setViewMode('invoices');
      setSelectedInvoiceMeta(targetMeta);
      setNavOrderList(focusContext.invoices || [targetMeta]);
      loadSingleInvoiceAnalytics(focusContext.focusedInvoiceId);
    } else if (focusContext.invoiceIds?.length > 0) {
      setSelectedInvoiceMeta(null);
      setViewMode('items');
      loadAllItemsAnalytics();
    }
  }, [focusContext]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load All Items when user switches to 'items' mode or changes itemsScope
  useEffect(() => {
    if (viewMode !== 'items') return;
    setExpandedRowKey(null);
    setRiskFilter('all');
    setSearchQuery('');
    setSupplierFilter('all');
    setBranchFilter('all');
    loadAllItemsAnalytics();
  }, [viewMode, itemsScope, loadAllItemsAnalytics]);

  // Handle clicking an invoice from Level 1 list
  const handleSelectInvoice = (invMeta, orderedList = []) => {
    setSelectedInvoiceMeta(invMeta);
    setNavOrderList(orderedList.length > 0 ? orderedList : indexInvoices);
    loadSingleInvoiceAnalytics(invMeta.id);
  };

  // Prev / Next invoice navigation in Level 2
  const invoicePosition = useMemo(() => {
    if (!selectedInvoiceMeta) return null;
    const list = navOrderList.length > 0 ? navOrderList : indexInvoices;
    const idx = list.findIndex((i) => i.id === selectedInvoiceMeta.id);
    if (idx === -1) return null;
    return {
      index: idx,
      total: list.length,
      hasPrev: idx > 0,
      hasNext: idx < list.length - 1,
      list,
    };
  }, [selectedInvoiceMeta, navOrderList, indexInvoices]);

  const handleStepInvoice = (delta) => {
    if (!invoicePosition) return;
    const nextIdx = invoicePosition.index + delta;
    const nextInv = invoicePosition.list[nextIdx];
    if (!nextInv) return;
    setSelectedInvoiceMeta(nextInv);
    loadSingleInvoiceAnalytics(nextInv.id);
  };

  // ── All Items Mode Flattening & KPIs ─────────────────────────────────────
  const { allRows, availableSuppliers, availableBranches } = useMemo(() => {
    const rows = [];
    const supSet = new Set();
    const brSet = new Set();

    Object.entries(analyticsMap).forEach(([invId, an]) => {
      if (!an || !Array.isArray(an.items)) return;
      const rawInv = invoicesById[invId] || { id: invId };
      const supName = an.supplier_name || 'Unknown Supplier';
      const brKey = String(rawInv.branch || rawInv._branch || an.receiving_branch || 'unassigned').toLowerCase();
      supSet.add(supName);
      brSet.add(brKey);

      an.items.forEach((it, idx) => {
        rows.push({
          ...it,
          _rowKey: `${invId}-${it.item_code || idx}-${idx}`,
          _invoiceId: invId,
          _invoice: rawInv,
          _invoicePreview: an,
          _supplierName: supName,
          _invoiceNumber: an.invoice_number || '—',
          _systemSiNumber: an.system_invoice_number || '',
          _poNumber: an.po_number || '—',
          _grnNumber: an.grn_number || '',
          _grnDate: an.grn_date || '',
          _branch: brKey,
        });
      });
    });

    rows.sort((a, b) => {
      const score = (r) =>
        (r.is_margin_squeezed ? 1000 : 0) +
        (r.is_margin_dropped ? 300 : 0) +
        (r.is_severe_price_hike ? 120 : 0) +
        (r.is_price_hike ? 60 : 0) +
        (r.is_overstocked ? 20 : 0);
      return score(b) - score(a);
    });

    return {
      allRows: rows,
      availableSuppliers: Array.from(supSet).sort(),
      availableBranches: Array.from(brSet).sort(),
    };
  }, [analyticsMap, invoicesById]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((r) => {
      if (supplierFilter !== 'all' && r._supplierName !== supplierFilter) return false;
      if (isAdmin && branchFilter !== 'all' && r._branch !== branchFilter) return false;
      if (riskFilter === 'margin_dropped' && !r.is_margin_dropped) return false;
      if (riskFilter === 'below_cost' && !r.is_margin_squeezed) return false;
      if (riskFilter === 'price_hike' && !r.is_price_hike) return false;
      if (riskFilter === 'slow_stock' && !r.is_overstocked) return false;

      if (q) {
        const hay = `${r.item_code} ${r.description} ${r._supplierName} ${r._poNumber} ${r._invoiceNumber} ${r._systemSiNumber} ${r._grnNumber}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, searchQuery, supplierFilter, branchFilter, riskFilter, isAdmin]);

  const handleToggleAllItemsRow = async (row) => {
    const nextKey = expandedRowKey === row._rowKey ? null : row._rowKey;
    setExpandedRowKey(nextKey);
    if (!nextKey) return;

    const canonical = row.canonical_item_code || row.item_code;
    if (!canonical || lastSuppliersCache[canonical]) return;
    if (!row.selected_analytics_branch && !row.last_po_no) return;

    setLoadingLastSupplierKey(canonical);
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
              sbu: row.selected_analytics_branch || 'legacy_old_spareparts',
              last_po_date: row.last_po_date || '',
              last_po_no: row.last_po_no || '',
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
      setLoadingLastSupplierKey((cur) => (cur === canonical ? null : cur));
    }
  };

  const hasAllItemsFilters = Boolean(
    searchQuery.trim() || riskFilter !== 'all' || supplierFilter !== 'all' || branchFilter !== 'all'
  );

  // If Supplier Payments passed focusContext, filter the Invoice List to those focused invoices if user stays in 'invoices' mode
  const effectiveIndexInvoices = useMemo(() => {
    if (!focusContext?.invoiceIds?.length) return indexInvoices;
    const idSet = new Set(focusContext.invoiceIds);
    const matched = indexInvoices.filter((inv) => idSet.has(inv.id));
    return matched.length > 0 ? matched : indexInvoices;
  }, [focusContext, indexInvoices]);

  const selectedInvoiceData = selectedInvoiceMeta ? (previewCache[selectedInvoiceMeta.id] || null) : null;

  return (
    <div className="space-y-4">
      {/* Focused Payment Context Bar (when jumped from Supplier Payments) */}
      {focusContext && (
        <div className="erp-panel border-l-4 border-l-[#ee1c24] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-800 flex items-center justify-center shrink-0">
              <BarChart2 size={17} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#ee1c24]">
                Pre-Payment Analytics Audit
              </p>
              <h3 className="text-sm font-bold text-neutral-900 truncate">
                {focusContext.supplierName} · {focusContext.invoiceIds?.length || 0} Selected Invoice{(focusContext.invoiceIds?.length || 0) === 1 ? '' : 's'}
              </h3>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onClearContext && (
              <button
                type="button"
                onClick={() => {
                  setSelectedInvoiceMeta(null);
                  setViewMode('invoices');
                  onClearContext();
                }}
                className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-semibold transition-colors kth-focus-ring"
              >
                Show All Entered Invoices
              </button>
            )}
            {onBackToPayments && (
              <button
                type="button"
                onClick={onBackToPayments}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
              >
                <ArrowLeft size={13} aria-hidden="true" />
                Back to Supplier Payments
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top View Mode Switcher (hidden while inside a drilled-down single invoice so wayfinding stays clean) */}
      {!selectedInvoiceMeta && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-neutral-900 tracking-tight">
              {viewMode === 'invoices' ? 'Supplier Invoice Analytics Register' : 'Cross-Invoice Item Analytics Matrix'}
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              {viewMode === 'invoices'
                ? 'Select any entered supplier invoice to inspect line items, Old vs New margin shifts, Last Sell prices, and All KTH stock changes.'
                : 'Inspect individual SKUs across multiple invoices with Old vs New margins and All KTH stock deltas.'}
            </p>
          </div>

          <div
            role="group"
            aria-label="Analytics view mode"
            className="inline-flex items-center bg-neutral-200/70 border border-neutral-200 p-1 rounded-lg gap-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'invoices'}
              onClick={() => setViewMode('invoices')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap kth-focus-ring ${
                viewMode === 'invoices'
                  ? 'bg-neutral-900 text-white'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <FileSpreadsheet size={13} aria-hidden="true" />
              By Invoice
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'items'}
              onClick={() => setViewMode('items')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap kth-focus-ring ${
                viewMode === 'items'
                  ? 'bg-neutral-900 text-white'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              <ListFilter size={13} aria-hidden="true" />
              All Items
            </button>
          </div>
        </div>
      )}

      {/* ── VIEW 1: INVOICE-FIRST MASTER -> DETAIL ────────────────────────── */}
      {viewMode === 'invoices' ? (
        selectedInvoiceMeta ? (
          <InvoiceAnalyticsDetail
            invoiceMeta={selectedInvoiceMeta}
            data={selectedInvoiceData}
            loading={detailLoading && !selectedInvoiceData}
            error={detailError}
            invoicePosition={invoicePosition}
            onBack={() => {
              setSelectedInvoiceMeta(null);
              setDetailError(null);
            }}
            onPrevInvoice={() => handleStepInvoice(-1)}
            onNextInvoice={() => handleStepInvoice(1)}
            onRetry={() => loadSingleInvoiceAnalytics(selectedInvoiceMeta.id, { forceRefresh: true })}
            onOpenSlip={() =>
              setDrawerState({
                open: true,
                invoice: selectedInvoiceMeta,
                initialTab: 'slip',
              })
            }
            onGoToPayments={onGoToPayments || onBackToPayments}
          />
        ) : (
          <InvoiceAnalyticsList
            invoices={effectiveIndexInvoices}
            summary={focusContext ? null : indexSummary}
            loading={indexLoading}
            error={indexError}
            lastUpdated={lastUpdated}
            isAdmin={isAdmin}
            cachedPreviews={previewCache}
            onRefresh={loadInvoiceIndex}
            onSelectInvoice={handleSelectInvoice}
            onOpenSlip={(inv) =>
              setDrawerState({
                open: true,
                invoice: inv,
                initialTab: 'slip',
              })
            }
          />
        )
      ) : (
        /* ── VIEW 2: CROSS-INVOICE ALL ITEMS MATRIX ─────────────────────── */
        <div className="space-y-4">
          {/* Search, Scope & Risk Filters */}
          <div className="erp-panel p-3.5 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
                <input
                  type="text"
                  aria-label="Search item analytics"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by SKU, item description, supplier, PO #, or invoice #..."
                  className="erp-input w-full pl-9 pr-3 py-2"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!focusContext && (
                  <div
                    className="inline-flex items-center bg-neutral-100 border border-neutral-200 p-1 rounded-lg gap-0.5"
                    role="group"
                    aria-label="Invoice scope"
                  >
                    <button
                      type="button"
                      aria-pressed={itemsScope === 'unpaid'}
                      onClick={() => setItemsScope('unpaid')}
                      className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap kth-focus-ring ${
                        itemsScope === 'unpaid'
                          ? 'bg-neutral-900 text-white'
                          : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
                      }`}
                    >
                      Unpaid Queue
                    </button>
                    <button
                      type="button"
                      aria-pressed={itemsScope === 'all_entered'}
                      onClick={() => setItemsScope('all_entered')}
                      className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap kth-focus-ring ${
                        itemsScope === 'all_entered'
                          ? 'bg-neutral-900 text-white'
                          : 'text-neutral-600 hover:text-neutral-900 hover:bg-white/60'
                      }`}
                    >
                      Latest 50 Synced
                    </button>
                  </div>
                )}

                {!focusContext && availableSuppliers.length > 1 && (
                  <div className="inline-flex items-center gap-1.5 bg-white border border-neutral-300 rounded-lg px-2.5 py-1.5">
                    <Truck size={12} className="text-neutral-400" aria-hidden="true" />
                    <select
                      aria-label="Filter by supplier"
                      value={supplierFilter}
                      onChange={(e) => setSupplierFilter(e.target.value)}
                      className="text-xs font-semibold text-neutral-800 bg-transparent focus:outline-none max-w-[170px] cursor-pointer"
                    >
                      <option value="all">All Suppliers</option>
                      {availableSuppliers.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                )}

                {!focusContext && isAdmin && availableBranches.length > 1 && (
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
                        <option key={b} value={b}>{formatBranchLabel(b)}</option>
                      ))}
                    </select>
                  </div>
                )}

                {hasAllItemsFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setRiskFilter('all');
                      setSupplierFilter('all');
                      setBranchFilter('all');
                    }}
                    className="px-2.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 kth-focus-ring"
                  >
                    Clear
                  </button>
                )}

                <button
                  type="button"
                  onClick={loadAllItemsAnalytics}
                  disabled={itemsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-semibold disabled:opacity-50 kth-focus-ring"
                >
                  <RefreshCw size={13} className={itemsLoading ? 'animate-spin' : ''} aria-hidden="true" />
                  Refresh
                </button>
              </div>
            </div>

            {/* Risk Pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-neutral-200">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by audit flag">
                {[
                  { id: 'all', label: `All Items (${allRows.length})` },
                  { id: 'margin_dropped', label: `Margin Dropped (${allRows.filter((r) => r.is_margin_dropped).length})`, danger: true },
                  { id: 'below_cost', label: `Below Cost (${allRows.filter((r) => r.is_margin_squeezed).length})`, danger: true },
                  { id: 'price_hike', label: `Cost Hike ≥10% (${allRows.filter((r) => r.is_price_hike).length})` },
                  { id: 'slow_stock', label: `Slow Stock (${allRows.filter((r) => r.is_overstocked).length})` },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={riskFilter === pill.id}
                    onClick={() => setRiskFilter(pill.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums kth-focus-ring ${
                      riskFilter === pill.id
                        ? pill.danger
                          ? 'bg-[#ee1c24] text-white'
                          : 'bg-neutral-900 text-white'
                        : 'bg-neutral-100 text-neutral-700 hover:text-neutral-900 hover:bg-neutral-200/70'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Cross-Invoice Item Table */}
          <div className="erp-panel overflow-hidden">
            {itemsLoading ? (
              <AllItemsSkeletonRows />
            ) : itemsError ? (
              <div className="p-10 flex flex-col items-center justify-center gap-3 text-center" role="alert">
                <AlertCircle size={28} className="text-red-600" aria-hidden="true" />
                <p className="text-sm font-bold text-neutral-900">{itemsError}</p>
                <button
                  type="button"
                  onClick={loadAllItemsAnalytics}
                  className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold kth-focus-ring"
                >
                  Retry
                </button>
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="p-12 flex flex-col items-center justify-center gap-2 text-center">
                <div className="w-11 h-11 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-500 flex items-center justify-center mb-1">
                  <Layers size={20} aria-hidden="true" />
                </div>
                <p className="text-sm font-bold text-neutral-900">No Matching Item Analytics</p>
                <p className="text-xs text-neutral-500 max-w-md">
                  {allRows.length === 0
                    ? 'No invoices with line items were found in this scope. Switch to "By Invoice" or "Latest 50 Entered".'
                    : 'No line items match your active search or risk filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[1120px]">
                  <thead className="sticky top-0 z-10">
                    <tr className="erp-th">
                      <th scope="col" className="py-3 px-4">Item SKU &amp; Flags</th>
                      <th scope="col" className="py-3 px-3">Supplier · Invoice</th>
                      <th scope="col" className="py-3 px-3 text-right">Qty</th>
                      <th scope="col" className="py-3 px-3 text-right">Buy: Last → New (LKR)</th>
                      <th scope="col" className="py-3 px-3 text-right">Last Sell (LKR)</th>
                      <th scope="col" className="py-3 px-3 text-right bg-neutral-100/60">Old Margin</th>
                      <th scope="col" className="py-3 px-3 text-right bg-neutral-100/60">New Margin</th>
                      <th scope="col" className="py-3 px-3 text-right bg-neutral-100/60">Δ Shift</th>
                      <th scope="col" className="py-3 px-3 text-right">KTH Stock (Old → New)</th>
                      <th scope="col" className="py-3 px-4 text-right">Invoice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 text-xs">
                    {filteredRows.map((row) => {
                      const isExpanded = expandedRowKey === row._rowKey;
                      const canonical = row.canonical_item_code || row.item_code;
                      const lastSupInfo = lastSuppliersCache[canonical] || lastSuppliersCache[row.item_code] || null;
                      const lastSupName = lastSupInfo?.last_supplier || '';
                      const isSameSup =
                        lastSupName &&
                        row._supplierName &&
                        lastSupName.trim().toLowerCase() === row._supplierName.trim().toLowerCase();

                      const invQty = Number(row.invoiced_qty || 1);
                      const invPrice = Number(row.invoiced_unit_price || 0);
                      const lastCost = Number(row.last_cost || 0);
                      const costVarPct = Number(row.cost_var_pct || 0);
                      const lastSell = Number(row.last_sell_price || 0);
                      const profitSpread = Number(row.unit_profit_spread || 0);
                      const marginPct = Number(row.gross_margin_pct || 0);
                      const oldStk = Number(row.old_kth_stock ?? 0);
                      const newStk = Number(row.new_kth_stock ?? 0);
                      const addedStk = Number(row.kth_stock_increase_qty ?? invQty);
                      const colSpanCount = 10;

                      return (
                        <React.Fragment key={row._rowKey}>
                          <tr
                            tabIndex={0}
                            onClick={() => handleToggleAllItemsRow(row)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleToggleAllItemsRow(row);
                              }
                            }}
                            className={`cursor-pointer transition-colors kth-focus-ring ${
                              row.is_margin_squeezed
                                ? 'bg-red-50/40 hover:bg-red-50/70'
                                : isExpanded
                                  ? 'bg-neutral-100/80'
                                  : 'hover:bg-neutral-50'
                            }`}
                          >
                            {/* SKU */}
                            <td
                              className={`py-3 px-4 align-top ${
                                isExpanded ? 'border-l-[3px] border-l-[#ee1c24]' : 'border-l-[3px] border-l-transparent'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-mono font-bold text-neutral-900 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200 text-[11px]">
                                  {row.item_code}
                                </span>
                                {row.is_margin_squeezed && (
                                  <span className="erp-badge bg-red-50 text-red-700 border-red-200">Below Cost</span>
                                )}
                                {row.is_overstocked && (
                                  <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200">Slow Stock</span>
                                )}
                              </div>
                              <p className="text-xs text-neutral-600 mt-1 max-w-[220px] truncate" title={row.description}>
                                {row.description}
                              </p>
                            </td>

                            {/* Supplier & Invoice */}
                            <td className="py-3 px-3 align-top">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViewMode('invoices');
                                  setSelectedInvoiceMeta({
                                    ...row._invoice,
                                    id: row._invoiceId,
                                    supplier_name: row._supplierName,
                                    invoice_number: row._invoiceNumber,
                                  });
                                  loadSingleInvoiceAnalytics(row._invoiceId);
                                }}
                                className="text-left group kth-focus-ring rounded"
                                title="Open full analytics for this invoice"
                              >
                                <div className="font-semibold text-neutral-900 group-hover:text-[#ee1c24] max-w-[180px] truncate transition-colors">
                                  {row._supplierName}
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11px] font-mono text-neutral-500">
                                  <span className="font-semibold text-neutral-700">{row._invoiceNumber}</span>
                                  {row._systemSiNumber && (
                                    <span className="text-emerald-700 font-semibold">{row._systemSiNumber}</span>
                                  )}
                                  <span>· {formatBranchLabel(row._branch)}</span>
                                </div>
                              </button>
                            </td>

                            {/* Qty */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-neutral-900 whitespace-nowrap align-top">
                              {fmtQty(invQty)}
                            </td>

                            {/* Buy Rate Last -> New */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              <div className="font-bold text-neutral-900">{fmt(invPrice)}</div>
                              <div className="text-[11px] text-neutral-500 mt-0.5">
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
                                  <span className="font-sans text-neutral-400">First buy</span>
                                )}
                              </div>
                              {Array.isArray(row.price_history) && row.price_history.length > 0 && (
                                <div className="mt-1 flex justify-end">
                                  <PriceHistorySparkline
                                    history={row.price_history}
                                    currentRate={invPrice}
                                    itemCode={row.item_code}
                                  />
                                </div>
                              )}
                            </td>

                            {/* Last Sell Price */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              {lastSell > 0 ? (
                                <>
                                  <span className="font-bold text-neutral-900">{fmt(lastSell)}</span>
                                  {row.last_sell_price_branch && (
                                    <span className="block text-[10px] font-sans text-neutral-500 mt-0.5">
                                      {formatBranchLabel(row.last_sell_price_branch)}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="text-neutral-400 font-sans">Not set</span>
                              )}
                            </td>

                            {/* Old Margin */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40">
                              {row.old_unit_profit != null && row.old_gross_margin_pct != null ? (
                                <>
                                  <span className="font-semibold text-neutral-700">
                                    {row.old_unit_profit >= 0 ? `+${fmt(row.old_unit_profit)}` : `-${fmt(Math.abs(row.old_unit_profit))}`}
                                  </span>
                                  <span className="block text-[11px] font-semibold text-neutral-500 mt-0.5">
                                    {row.old_gross_margin_pct.toFixed(1)}%
                                  </span>
                                </>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            {/* New Margin */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40">
                              {lastSell > 0 ? (
                                <>
                                  <span
                                    className={`font-bold ${
                                      profitSpread < 0 || row.is_margin_dropped ? 'text-red-700' : 'text-emerald-700'
                                    }`}
                                  >
                                    {profitSpread >= 0 ? `+${fmt(profitSpread)}` : `-${fmt(Math.abs(profitSpread))}`}
                                  </span>
                                  <span
                                    className={`block text-[11px] font-bold mt-0.5 ${
                                      row.is_margin_squeezed || row.is_margin_dropped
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
                                </>
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            {/* Δ Shift */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top bg-neutral-50/40">
                              {row.margin_diff_pp != null ? (
                                row.is_margin_dropped ? (
                                  <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                    <ArrowDownRight size={11} aria-hidden="true" />
                                    {row.margin_diff_pp.toFixed(1)} pp
                                  </span>
                                ) : row.margin_diff_pp > 0.05 ? (
                                  <span className="erp-badge bg-emerald-50 text-emerald-700 border-emerald-200">
                                    <ArrowUpRight size={11} aria-hidden="true" />
                                    +{row.margin_diff_pp.toFixed(1)} pp
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-neutral-500">0.0 pp</span>
                                )
                              ) : (
                                <span className="text-neutral-400">—</span>
                              )}
                            </td>

                            {/* All KTH Stock (Old -> New) */}
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap align-top">
                              <div>
                                <span className="text-neutral-500">{fmtQty(oldStk)}</span>
                                <span className="text-neutral-400 mx-1">→</span>
                                <span className="font-bold text-neutral-900">{fmtQty(newStk)}</span>
                              </div>
                              <span className="block text-[11px] text-neutral-600">
                                +{fmtQty(addedStk)}
                                {row.kth_stock_increase_pct != null ? ` (+${row.kth_stock_increase_pct}%)` : ''}
                              </span>
                              {(row.stock_basis === 'projected' || row.stock_basis === 'estimated_from_live') && (
                                <span className="block text-[10px] font-sans text-neutral-400 mt-0.5">
                                  {stockBasisLabel(row.stock_basis)}
                                </span>
                              )}
                            </td>

                            {/* Invoice Actions */}
                            <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDrawerState({
                                      open: true,
                                      invoice: row._invoice,
                                      initialTab: 'slip',
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-900 hover:border-neutral-900 text-neutral-700 hover:text-white text-[11px] font-semibold transition-colors kth-focus-ring"
                                  title="View Original Scanned Supplier Slip"
                                >
                                  <FileText size={12} aria-hidden="true" />
                                  Slip
                                </button>
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? `Collapse ${row.item_code}` : `Expand ${row.item_code}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleAllItemsRow(row);
                                  }}
                                  className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200/70 kth-focus-ring"
                                >
                                  {isExpanded ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expanded Row Detail */}
                          {isExpanded && (
                            <tr className="bg-neutral-50">
                              <td
                                colSpan={colSpanCount}
                                className="p-4 border-b border-neutral-200 border-l-[3px] border-l-[#ee1c24]"
                              >
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                  <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                      Blended Cost (WAC)
                                    </p>
                                    <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                      {row.wac_new_unit_cost != null ? `LKR ${fmt(row.wac_new_unit_cost)}` : '—'}
                                    </p>
                                    <p className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                                      {row.wac_gross_margin_pct != null
                                        ? `Blended margin: ${row.wac_gross_margin_pct.toFixed(1)}%`
                                        : 'Post-receipt average cost'}
                                    </p>
                                  </div>

                                  <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                      Previous Supplier
                                    </p>
                                    {loadingLastSupplierKey === canonical && !lastSupName ? (
                                      <p className="text-xs text-neutral-500 flex items-center gap-1.5">
                                        <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Resolving…
                                      </p>
                                    ) : lastSupName ? (
                                      <div>
                                        <p className="text-xs font-bold text-neutral-900 truncate">{lastSupName}</p>
                                        <span
                                          className={`erp-badge mt-1 ${
                                            isSameSup
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              : 'bg-amber-50 text-amber-800 border-amber-200'
                                          }`}
                                        >
                                          {isSameSup ? 'Same Supplier' : 'Supplier Changed'}
                                        </span>
                                      </div>
                                    ) : (
                                      <p className="text-xs text-neutral-500">No prior supplier recorded</p>
                                    )}
                                  </div>

                                  <div className="bg-white rounded-lg border border-neutral-200 p-3">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 mb-1">
                                      Sales Velocity &amp; Line Total
                                    </p>
                                    <p className="text-sm font-bold font-mono tabular-nums text-neutral-900">
                                      LKR {fmt(row.invoiced_total)}
                                    </p>
                                    <p className="text-[11px] text-neutral-500 mt-0.5 tabular-nums">
                                      {fmtQty(row.sold_since_last || 0)} sold since last PO · {formatShortDate(row._grnDate)}
                                    </p>
                                  </div>

                                  <div className="bg-white rounded-lg border border-neutral-200 p-3 flex flex-col justify-between gap-2">
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                                      Full Invoice Audit
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setViewMode('invoices');
                                        setSelectedInvoiceMeta({
                                          ...row._invoice,
                                          id: row._invoiceId,
                                          supplier_name: row._supplierName,
                                          invoice_number: row._invoiceNumber,
                                        });
                                        loadSingleInvoiceAnalytics(row._invoiceId);
                                      }}
                                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold kth-focus-ring"
                                    >
                                      <Eye size={13} aria-hidden="true" />
                                      Open Full Invoice Analytics
                                    </button>
                                  </div>
                                </div>

                                {(row.price_history || []).length > 0 && (
                                  <div className="mt-3 bg-white rounded-lg border border-neutral-200 overflow-hidden">
                                    <div className="px-3.5 py-2 bg-neutral-50 border-b border-neutral-200 flex items-center gap-1.5">
                                      <History size={12} className="text-neutral-500" aria-hidden="true" />
                                      <p className="text-[11px] font-semibold text-neutral-700 uppercase tracking-wider">
                                        Recent Billed Price History for {row.item_code} (LKR)
                                      </p>
                                    </div>
                                    <table className="w-full text-left text-xs">
                                      <thead className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 border-b border-neutral-200">
                                        <tr>
                                          <th scope="col" className="px-3.5 py-1.5">Date</th>
                                          <th scope="col" className="px-3.5 py-1.5">PO #</th>
                                          <th scope="col" className="px-3.5 py-1.5">Supplier</th>
                                          <th scope="col" className="px-3.5 py-1.5 text-right">Qty</th>
                                          <th scope="col" className="px-3.5 py-1.5 text-right">Rate</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-neutral-100 font-mono tabular-nums">
                                        {row.price_history.map((h, hIdx) => (
                                          <tr key={`${h.invoice_id}-${hIdx}`}>
                                            <td className="px-3.5 py-1.5 text-neutral-600">{formatShortDate(h.date)}</td>
                                            <td className="px-3.5 py-1.5 font-semibold text-neutral-800">{h.po_number || '—'}</td>
                                            <td className="px-3.5 py-1.5 font-sans text-neutral-700 truncate max-w-[200px]">{h.supplier}</td>
                                            <td className="px-3.5 py-1.5 text-right text-neutral-700">{fmtQty(h.qty)}</td>
                                            <td className="px-3.5 py-1.5 text-right font-bold text-neutral-900">{fmt(h.unit_price)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Original Slip & Pre-Payment Cockpit Drawer */}
      <InvoiceItemAnalyticsDrawer
        isOpen={drawerState.open}
        onClose={() => setDrawerState({ open: false, invoice: null, initialTab: 'slip' })}
        invoice={drawerState.invoice}
        initialData={drawerState.invoice ? (previewCache[drawerState.invoice.id] || analyticsMap[drawerState.invoice.id] || null) : null}
        initialTab={drawerState.initialTab}
      />
    </div>
  );
};

export default SystemItemAnalysisView;
