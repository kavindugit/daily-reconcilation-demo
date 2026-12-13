import React, { useState, useMemo } from 'react';
import {
  Search, RefreshCw, AlertCircle, AlertTriangle, CheckCircle2,
  Clock, ChevronRight, ArrowUpDown, ArrowUp, ArrowDown, FileText,
  Truck, Filter, Layers, CreditCard, Copy
} from 'lucide-react';
import {
  fmt, formatBranchLabel, formatShortDate
} from './analyticsFormatters';

const STATUS_BADGE_CFG = {
  PAID: {
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: CheckCircle2,
    label: 'Paid',
  },
  UNPAID: {
    cls: 'bg-neutral-100 text-neutral-800 border-neutral-300',
    icon: Clock,
    label: 'Unpaid',
  },
  PENDING_SYNC: {
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: AlertCircle,
    label: 'Pending Sync',
  },
  PROCESSING: {
    cls: 'bg-neutral-100 text-neutral-600 border-neutral-200',
    icon: Clock,
    label: 'OCR Processing',
  },
  FAILED: {
    cls: 'bg-red-50 text-red-700 border-red-200',
    icon: AlertTriangle,
    label: 'OCR Failed',
  },
};

const InvoiceListSkeleton = () => (
  <div className="divide-y divide-neutral-200" role="status" aria-label="Loading entered supplier invoices">
    {Array.from({ length: 7 }).map((_, idx) => (
      <div key={idx} className="px-4 py-3.5 grid grid-cols-7 gap-4 items-center">
        <div className="space-y-1.5 col-span-2">
          <div className="h-4 w-32 bg-neutral-100 rounded animate-pulse" />
          <div className="h-3 w-24 bg-neutral-100 rounded animate-pulse" />
        </div>
        <div className="space-y-1.5 col-span-2">
          <div className="h-3.5 w-36 bg-neutral-100 rounded animate-pulse" />
          <div className="h-3 w-20 bg-neutral-100 rounded animate-pulse" />
        </div>
        <div className="h-4 w-12 bg-neutral-100 rounded ml-auto animate-pulse" />
        <div className="h-4 w-24 bg-neutral-100 rounded ml-auto animate-pulse" />
        <div className="h-7 w-20 bg-neutral-100 rounded-lg ml-auto animate-pulse" />
      </div>
    ))}
    <span className="sr-only">Loading supplier invoices…</span>
  </div>
);

const SortHeader = ({ label, sortKey, currentSort, onSort, align = 'left' }) => {
  const active = currentSort.key === sortKey;
  const ariaSort = active ? (currentSort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`py-3 px-3 select-none ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 font-semibold uppercase tracking-wider text-[11px] transition-colors kth-focus-ring rounded px-0.5 ${
          active ? 'text-neutral-900' : 'text-neutral-500 hover:text-neutral-800'
        } ${align === 'right' ? 'flex-row-reverse' : ''}`}
      >
        <span>{label}</span>
        {active ? (
          currentSort.dir === 'asc' ? (
            <ArrowUp size={12} aria-hidden="true" />
          ) : (
            <ArrowDown size={12} aria-hidden="true" />
          )
        ) : (
          <ArrowUpDown size={11} className="opacity-45" aria-hidden="true" />
        )}
      </button>
    </th>
  );
};

const InvoiceAnalyticsList = ({
  invoices = [],
  loading = false,
  error = null,
  isAdmin = false,
  cachedPreviews = {},
  onRefresh,
  onSelectInvoice,
  onOpenSlip,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // all | unpaid | overdue | paid | duplicates
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [sortConfig, setSortConfig] = useState({ key: 'uploaded_at', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const { availableSuppliers, availableBranches, counts } = useMemo(() => {
    const supSet = new Set();
    const brSet = new Set();
    let unpaid = 0;
    let overdue = 0;
    let paid = 0;
    let dups = 0;

    invoices.forEach((inv) => {
      if (inv.supplier_name) supSet.add(inv.supplier_name);
      if (inv.branch) brSet.add(inv.branch);
      if (inv.lifecycle_status === 'UNPAID') unpaid += 1;
      if (inv.is_overdue) overdue += 1;
      if (inv.lifecycle_status === 'PAID') paid += 1;
      if (inv.is_potential_duplicate) dups += 1;
    });

    return {
      availableSuppliers: Array.from(supSet).sort(),
      availableBranches: Array.from(brSet).sort(),
      counts: {
        all: invoices.length,
        unpaid,
        overdue,
        paid,
        dups,
      },
    };
  }, [invoices]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = invoices.filter((inv) => {
      if (supplierFilter !== 'all' && inv.supplier_name !== supplierFilter) return false;
      if (isAdmin && branchFilter !== 'all' && inv.branch !== branchFilter) return false;

      if (statusFilter === 'unpaid' && inv.lifecycle_status !== 'UNPAID') return false;
      if (statusFilter === 'overdue' && !inv.is_overdue) return false;
      if (statusFilter === 'paid' && inv.lifecycle_status !== 'PAID') return false;
      if (statusFilter === 'duplicates' && !inv.is_potential_duplicate) return false;

      if (q) {
        const hay = [
          inv.invoice_number,
          inv.system_invoice_number,
          inv.supplier_name,
          inv.po_number,
          inv.grn_number,
          inv.cheque_number,
          inv.branch,
          ...(Array.isArray(inv.item_codes) ? inv.item_codes : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortConfig.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortConfig.key) {
        case 'invoice_number':
          return String(a.invoice_number || '').localeCompare(String(b.invoice_number || '')) * dir;
        case 'supplier_name':
          return String(a.supplier_name || '').localeCompare(String(b.supplier_name || '')) * dir;
        case 'due_date':
          return String(a.due_date || '9999-99-99').localeCompare(String(b.due_date || '9999-99-99')) * dir;
        case 'items_count':
          return ((a.items_count || 0) - (b.items_count || 0)) * dir;
        case 'grand_total':
          return ((Number(a.grand_total) || 0) - (Number(b.grand_total) || 0)) * dir;
        case 'lifecycle_status':
          return String(a.lifecycle_status || '').localeCompare(String(b.lifecycle_status || '')) * dir;
        case 'uploaded_at':
        default:
          return String(a.uploaded_at || '').localeCompare(String(b.uploaded_at || '')) * dir;
      }
    });

    return list;
  }, [invoices, searchQuery, statusFilter, supplierFilter, branchFilter, isAdmin, sortConfig]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, safePage, pageSize]);

  const handleSort = (key) => {
    setPage(1);
    setSortConfig((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'grand_total' || key === 'items_count' || key === 'uploaded_at' ? 'desc' : 'asc' }
    );
  };

  const hasActiveFilters = Boolean(
    searchQuery.trim() || statusFilter !== 'all' || supplierFilter !== 'all' || branchFilter !== 'all'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setSupplierFilter('all');
    setBranchFilter('all');
    setPage(1);
  };

  // Filtered total for table footer
  const filteredTotalValue = useMemo(
    () => filteredAndSorted.reduce((acc, i) => acc + (Number(i.grand_total) || 0), 0),
    [filteredAndSorted]
  );

  return (
    <div className="space-y-4">
      {/* Search, Filters & Export Toolbar */}
      <div className="erp-panel p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" aria-hidden="true" />
            <input
              type="text"
              aria-label="Search supplier invoices"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search by invoice #, SI #, PO #, GRN #, supplier, cheque #, or item SKU..."
              className="erp-input w-full pl-9 pr-3 py-2"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {availableSuppliers.length > 1 && (
              <div className="inline-flex items-center gap-1.5 bg-white border border-neutral-300 rounded-lg px-2.5 py-1.5">
                <Truck size={12} className="text-neutral-400" aria-hidden="true" />
                <select
                  aria-label="Filter by supplier"
                  value={supplierFilter}
                  onChange={(e) => {
                    setSupplierFilter(e.target.value);
                    setPage(1);
                  }}
                  className="text-xs font-semibold text-neutral-800 bg-transparent focus:outline-none max-w-[180px] cursor-pointer"
                >
                  <option value="all">All Suppliers</option>
                  {availableSuppliers.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            )}

            {isAdmin && availableBranches.length > 1 && (
              <div className="inline-flex items-center gap-1.5 bg-white border border-neutral-300 rounded-lg px-2.5 py-1.5">
                <Filter size={12} className="text-neutral-400" aria-hidden="true" />
                <select
                  aria-label="Filter by branch"
                  value={branchFilter}
                  onChange={(e) => {
                    setBranchFilter(e.target.value);
                    setPage(1);
                  }}
                  className="text-xs font-semibold text-neutral-800 bg-transparent focus:outline-none cursor-pointer"
                >
                  <option value="all">All Branches</option>
                  {availableBranches.map((b) => (
                    <option key={b} value={b}>{formatBranchLabel(b)}</option>
                  ))}
                </select>
              </div>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-2.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 transition-colors kth-focus-ring"
              >
                Clear filters
              </button>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 hover:text-neutral-900 text-xs font-semibold transition-colors disabled:opacity-50 kth-focus-ring"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        {/* Status Filter Chips */}
        <div
          className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-neutral-200"
          role="group"
          aria-label="Filter supplier invoices by status"
        >
          {[
            { id: 'all', label: `All Synced (${counts.all})`, show: true },
            { id: 'unpaid', label: `Unpaid (${counts.unpaid})`, show: true },
            { id: 'overdue', label: `Overdue (${counts.overdue})`, show: counts.overdue > 0, danger: true },
            { id: 'paid', label: `Paid (${counts.paid})`, show: true },
            { id: 'duplicates', label: `Possible Duplicates (${counts.dups})`, show: counts.dups > 0, danger: true },
          ]
            .filter((p) => p.show)
            .map((pill) => {
              const active = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setStatusFilter(pill.id);
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums kth-focus-ring ${
                    active
                      ? pill.danger
                        ? 'bg-[#ee1c24] text-white'
                        : 'bg-neutral-900 text-white'
                      : pill.danger
                        ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                        : 'bg-neutral-100 text-neutral-700 hover:text-neutral-900 hover:bg-neutral-200/70'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
        </div>
      </div>

      {/* Main Entered Supplier Invoices Table */}
      <div className="erp-panel overflow-hidden">
        {loading ? (
          <InvoiceListSkeleton />
        ) : error ? (
          <div className="p-10 flex flex-col items-center justify-center gap-3 text-center" role="alert">
            <AlertCircle size={28} className="text-red-600" aria-hidden="true" />
            <p className="text-sm font-bold text-neutral-900">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
            >
              Retry
            </button>
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center gap-2 text-center">
            <div className="w-11 h-11 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-500 flex items-center justify-center mb-1">
              <Layers size={20} aria-hidden="true" />
            </div>
            <p className="text-sm font-bold text-neutral-900">
              {invoices.length === 0 ? 'No Supplier Invoices Entered Yet' : 'No Invoices Match Your Filters'}
            </p>
            <p className="text-xs text-neutral-500 max-w-md">
              {invoices.length === 0
                ? 'Upload a supplier invoice in the Supplier Invoices tab to start auditing margins, cost drift, and KTH stock impact.'
                : 'Try broadening your search or clearing active status and supplier filters.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-2 px-3.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
              >
                Clear all filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead className="sticky top-0 z-10">
                  <tr className="erp-th">
                    <SortHeader label="Invoice / SI #" sortKey="invoice_number" currentSort={sortConfig} onSort={handleSort} />
                    <SortHeader label="Supplier & Branch" sortKey="supplier_name" currentSort={sortConfig} onSort={handleSort} />
                    <SortHeader label="Dates & Aging" sortKey="due_date" currentSort={sortConfig} onSort={handleSort} />
                    <SortHeader label="Items" sortKey="items_count" currentSort={sortConfig} onSort={handleSort} align="right" />
                    <SortHeader label="Grand Total (LKR)" sortKey="grand_total" currentSort={sortConfig} onSort={handleSort} align="right" />
                    <SortHeader label="Status" sortKey="lifecycle_status" currentSort={sortConfig} onSort={handleSort} />
                    <th scope="col" className="py-3 px-4 text-right text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                      Audit
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 text-xs">
                  {paginatedRows.map((inv) => {
                    const stCfg = STATUS_BADGE_CFG[inv.lifecycle_status] || STATUS_BADGE_CFG.UNPAID;
                    const StatusIcon = stCfg.icon;
                    const cached = cachedPreviews[inv.id] || inv.saved_analytics_summary || null;

                    return (
                      <tr
                        key={inv.id}
                        tabIndex={0}
                        onClick={() => onSelectInvoice(inv, filteredAndSorted)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectInvoice(inv, filteredAndSorted);
                          }
                        }}
                        className={`cursor-pointer transition-colors kth-focus-ring group ${
                          inv.is_overdue
                            ? 'bg-red-50/25 hover:bg-red-50/50'
                            : 'hover:bg-neutral-50'
                        }`}
                      >
                        {/* Invoice / SI # */}
                        <td className="py-3 px-3 align-top border-l-[3px] border-l-transparent group-hover:border-l-[#ee1c24] transition-colors">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-neutral-900">
                              {inv.invoice_number}
                            </span>
                            {inv.is_potential_duplicate && (
                              <span
                                className="erp-badge bg-red-50 text-red-700 border-red-200"
                                title="Another invoice has the same supplier & invoice number or date+amount"
                              >
                                <Copy size={10} aria-hidden="true" /> Dup?
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-mono text-neutral-500 flex-wrap">
                            {inv.system_invoice_number ? (
                              <span className="text-emerald-700 font-semibold">{inv.system_invoice_number}</span>
                            ) : (
                              <span>No SI yet</span>
                            )}
                            {cached && (
                              <>
                                <span aria-hidden="true">·</span>
                                {cached.margin_squeeze_count > 0 ? (
                                  <span className="text-red-700 font-semibold">
                                    {cached.margin_squeeze_count} below cost
                                  </span>
                                ) : cached.margin_dropped_count > 0 ? (
                                  <span className="text-red-700 font-semibold">
                                    {cached.margin_dropped_count} margin drop
                                  </span>
                                ) : Number(cached.total_retail_turnover || 0) > 0 ? (
                                  <span className="text-emerald-700 font-medium">
                                    {Number(cached.avg_gross_margin_pct || 0).toFixed(1)}% avg margin
                                  </span>
                                ) : (
                                  <span className="text-neutral-400 font-sans">
                                    No sell price
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </td>

                        {/* Supplier & Branch */}
                        <td className="py-3 px-3 align-top">
                          <p className="font-semibold text-neutral-900 max-w-[220px] truncate" title={inv.supplier_name}>
                            {inv.supplier_name}
                          </p>
                          <p className="text-[11px] text-neutral-500 mt-0.5">
                            {formatBranchLabel(inv.branch)}
                            {inv.approved_by ? ` · ${inv.approved_by}` : ''}
                          </p>
                        </td>

                        {/* Dates & Aging */}
                        <td className="py-3 px-3 align-top whitespace-nowrap tabular-nums">
                          <p className="text-neutral-800 font-medium">
                            {formatShortDate(inv.invoice_date || inv.uploaded_at)}
                          </p>
                          {inv.is_paid ? (
                            <p className="text-[11px] text-emerald-700 font-medium mt-0.5 flex items-center gap-1">
                              <CreditCard size={10} aria-hidden="true" />
                              {inv.cheque_number ? `Chq #${inv.cheque_number}` : (inv.payment_method || 'Settled')}
                            </p>
                          ) : inv.is_overdue ? (
                            <p className="text-[11px] text-red-700 font-bold mt-0.5 flex items-center gap-1">
                              <AlertTriangle size={10} aria-hidden="true" />
                              Overdue {inv.days_overdue}d (Due {formatShortDate(inv.due_date)})
                            </p>
                          ) : inv.due_date ? (
                            <p className="text-[11px] text-neutral-500 mt-0.5">
                              Due {formatShortDate(inv.due_date)}
                              {inv.days_until_due > 0 ? ` (${inv.days_until_due}d)` : ''}
                            </p>
                          ) : (
                            <p className="text-[11px] text-neutral-400 mt-0.5">No due date</p>
                          )}
                        </td>

                        {/* Line Items Count */}
                        <td className="py-3 px-3 align-top text-right font-mono tabular-nums font-semibold text-neutral-800 whitespace-nowrap">
                          {inv.items_count || 0}
                        </td>

                        {/* Grand Total */}
                        <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="font-bold text-neutral-900">{fmt(inv.grand_total)}</span>
                          {Number(inv.header_discount) > 0 && (
                            <span className="block text-[11px] text-neutral-500">
                              Disc -{fmt(inv.header_discount)}
                            </span>
                          )}
                        </td>

                        {/* Lifecycle Status */}
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <span className={`erp-badge ${stCfg.cls}`}>
                            <StatusIcon size={11} aria-hidden="true" />
                            {stCfg.label}
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {inv.has_slip && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenSlip && onOpenSlip(inv);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-700 text-[11px] font-semibold transition-colors kth-focus-ring"
                                title="Preview Original Scanned Supplier Slip"
                              >
                                <FileText size={12} aria-hidden="true" />
                                Slip
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectInvoice(inv, filteredAndSorted);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-[11px] font-semibold transition-colors kth-focus-ring"
                            >
                              Analyze
                              <ChevronRight size={12} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-neutral-50 border-t border-neutral-300 text-xs font-semibold text-neutral-900">
                  <tr>
                    <td colSpan={3} className="py-2.5 px-3 text-[11px] uppercase tracking-wider text-neutral-600">
                      Filtered Total ({filteredAndSorted.length} invoice{filteredAndSorted.length === 1 ? '' : 's'})
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {filteredAndSorted.reduce((s, i) => s + (Number(i.items_count) || 0), 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      {fmt(filteredTotalValue)}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Pagination Footer */}
            {filteredAndSorted.length > 25 && (
              <div className="px-4 py-3 border-t border-neutral-200 bg-neutral-50/70 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600">
                <div className="flex items-center gap-2 tabular-nums">
                  <span>
                    Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filteredAndSorted.length)} of{' '}
                    <strong className="text-neutral-900">{filteredAndSorted.length}</strong>
                  </span>
                  <select
                    aria-label="Rows per page"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    className="border border-neutral-300 rounded-md bg-white px-2 py-1 text-xs font-semibold text-neutral-800"
                  >
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                  </select>
                </div>

                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 font-semibold disabled:opacity-40 kth-focus-ring"
                  >
                    Previous
                  </button>
                  <span className="px-2 font-mono tabular-nums">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 font-semibold disabled:opacity-40 kth-focus-ring"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default InvoiceAnalyticsList;
