import React, { useState, useEffect } from 'react';
import { canApproveInvoice } from '../utils/permissions';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Loader2, X, CheckCircle2, TrendingUp, Package, AlertCircle, AlertTriangle,
  FileText, Hash, DollarSign, Calendar, ChevronDown, ChevronUp, Eye, ShieldAlert,
  CornerUpLeft, Building2, Store, ArrowUpRight, ArrowDownRight
} from 'lucide-react';
import { toast } from 'react-toastify';

const API = '/api';

const fmt = (val) =>
  new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(val) || 0);

const OwnerApprovalModal = ({ isOpen, onClose, invoice, onApprove }) => {
  const canApprove = canApproveInvoice();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  
  // UI interactive state
  const [activeTab, setActiveTab] = useState('matrix'); // 'matrix' | 'slip'
  const [expandedRow, setExpandedRow] = useState(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');

  useEffect(() => {
    if (isOpen && invoice?.id) {
      setPreview(null);
      setExpandedRow(null);
      setActiveTab('matrix');
      setShowConfirmModal(false);
      setShowRejectModal(false);
      setRejectionReason('');
      fetchApprovalPreview();
    }
  }, [isOpen, invoice]);

  const fetchApprovalPreview = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/approval-preview`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const data = await res.json();
        setPreview(data);
      } else {
        toast.error('Failed to load approval preview metrics.');
      }
    } catch (e) {
      console.error('Failed to fetch approval preview', e);
      toast.error('Network error loading approval preview.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmApprove = async () => {
    setApproving(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || 'Failed to approve');
      }
      const responseData = await res.json();
      toast.success('Approved! Official System Supplier Invoice has been posted to WebERP.');
      if (onApprove) onApprove(invoice.id, responseData.record);
      setShowConfirmModal(false);
      onClose();
    } catch (e) {
      toast.error(e.message || 'ERP approval failed');
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectionReason.trim()) {
      toast.error('Please provide a reason for disputing this invoice.');
      return;
    }
    setRejecting(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/reject`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ rejection_reason: rejectionReason.trim() }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || 'Failed to dispute invoice');
      }
      toast.info('Invoice disputed. Returned to warehouse review queue.');
      if (onApprove) onApprove(invoice.id, { approval_status: 'REJECTED' });
      setShowRejectModal(false);
      onClose();
    } catch (e) {
      toast.error(e.message || 'Rejection failed');
    } finally {
      setRejecting(false);
    }
  };

  if (!isOpen || !invoice) return null;

  const ocr = invoice.ocr_data || {};
  const grn = invoice.grn_data || {};
  const items = preview?.items || (grn.si_items || grn.items || []);
  const grandTotal = preview?.grand_total ?? ocr.grand_total ?? 0;
  const netVarPct = preview?.net_cost_variance_pct ?? 0;
  const branchName = preview?.receiving_branch || invoice.branch || grn.sbu || 'Panchikawaththa';
  const hasAdjustments = preview?.has_po_adjustments ?? false;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-3 sm:p-5">
        <motion.div
          initial={{ opacity: 0, scale: 0.98, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: 8 }}
          transition={{ duration: 0.15 }}
          className="bg-white rounded-2xl w-full max-w-6xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden border border-neutral-200"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-100 bg-neutral-900 text-white shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#ee1c24] flex items-center justify-center text-white font-black text-sm">
                KTH
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-black tracking-wide uppercase">
                    Owner Approval &amp; ERP Invoicing Cockpit
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 text-[9px] font-black uppercase tracking-widest">
                    Executive Governance
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-0.5 text-xs text-neutral-300">
                  <span className="font-semibold text-white">{preview?.supplier_name || ocr.supplier || 'Unknown Supplier'}</span>
                  <span>•</span>
                  <span className="font-mono text-neutral-400">Slip: {preview?.invoice_number || ocr.invoice_number || invoice.invoice_file}</span>
                  <span>•</span>
                  <span className="flex items-center gap-1 text-emerald-400 font-bold">
                    <Store size={12} />
                    {branchName.toUpperCase()} BRANCH
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Tab Selector */}
              <div className="flex bg-neutral-800 p-1 rounded-xl border border-neutral-700 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('matrix')}
                  className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                    activeTab === 'matrix' ? 'bg-neutral-900 text-white shadow-sm' : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  Line-Item Matrix
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('slip')}
                  className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition-all ${
                    activeTab === 'slip' ? 'bg-neutral-900 text-white shadow-sm' : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  <Eye size={13} />
                  Original Slip
                </button>
              </div>

              <button
                onClick={onClose}
                className="p-2 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-xl transition-all"
                title="Close"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          {/* Body Content */}
          <div className="p-6 overflow-y-auto flex-1 bg-neutral-50/60 space-y-5">
            {/* Warehouse PO Adjustment Status Banner */}
            {hasAdjustments ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 shadow-xs">
                <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={18} />
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-amber-900 uppercase tracking-wider">
                      Warehouse Receiving Notice · PO Adjusted During Goods Intake
                    </p>
                    <span className="px-2 py-0.5 rounded-md bg-amber-200 text-amber-900 text-[10px] font-black uppercase tracking-wider">
                      Altered Quantities/Prices
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-amber-800 mt-0.5 leading-relaxed">
                    The warehouse officer updated the Purchase Order in WebERP to reflect what was physically delivered and invoiced by the supplier. Please inspect the flagged line items below before authorizing the financial System Supplier Invoice.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between text-emerald-900 text-xs font-bold shadow-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="text-emerald-600 shrink-0" size={16} />
                  <span>Clean Physical Intake: Delivered items, quantities, and prices match the original PO authorization.</span>
                </div>
                <span className="text-[10px] font-mono text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md uppercase font-black">
                  PO: {preview?.po_number || ocr.po_number || '—'}
                </span>
              </div>
            )}

            {/* Executive KPI Grid */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {/* Grand Total */}
              <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-xs">
                <div className="flex items-center justify-between text-neutral-400 mb-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Invoice Grand Total</p>
                  <DollarSign size={14} className="text-emerald-600" />
                </div>
                <p className="text-xl font-black font-mono text-neutral-900">
                  <span className="text-xs font-bold text-neutral-500 mr-1">{preview?.currency || 'LKR'}</span>
                  {fmt(grandTotal)}
                </p>
              </div>

              {/* Net Cost Impact vs Historical ERP */}
              <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-xs">
                <div className="flex items-center justify-between text-neutral-400 mb-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Net Price Impact</p>
                  <TrendingUp size={14} className={netVarPct > 0 ? 'text-red-500' : 'text-emerald-500'} />
                </div>
                <div className="flex items-center gap-2">
                  <p className={`text-xl font-black font-mono ${netVarPct > 0 ? 'text-red-600' : netVarPct < 0 ? 'text-emerald-600' : 'text-neutral-800'}`}>
                    {netVarPct > 0 ? `+${netVarPct}%` : `${netVarPct}%`}
                  </p>
                  {netVarPct > 0 ? (
                    <span className="inline-flex items-center text-[9px] font-black bg-red-50 text-red-700 px-1.5 py-0.5 rounded border border-red-200">
                      <ArrowUpRight size={11} /> Hike
                    </span>
                  ) : netVarPct < 0 ? (
                    <span className="inline-flex items-center text-[9px] font-black bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded border border-emerald-200">
                      <ArrowDownRight size={11} /> Savings
                    </span>
                  ) : (
                    <span className="text-[9px] font-black bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded">Stable</span>
                  )}
                </div>
              </div>

              {/* Receiving Branch under KTH */}
              <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-xs">
                <div className="flex items-center justify-between text-neutral-400 mb-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Receiving Branch</p>
                  <Building2 size={14} className="text-blue-600" />
                </div>
                <p className="text-sm font-black text-neutral-800 uppercase truncate">
                  {branchName}
                </p>
                <p className="text-[9px] font-bold text-neutral-400 uppercase tracking-widest mt-0.5">
                  Kandy Tyre House (KTH)
                </p>
              </div>

              {/* Line Items Count */}
              <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-xs">
                <div className="flex items-center justify-between text-neutral-400 mb-1.5">
                  <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500">Items &amp; PO Reference</p>
                  <Hash size={14} className="text-violet-600" />
                </div>
                <p className="text-sm font-black text-neutral-800 font-mono">
                  {items.length} {items.length === 1 ? 'Part' : 'Parts'} · {preview?.po_number || ocr.po_number || '—'}
                </p>
                <p className="text-[9px] font-bold text-neutral-400 uppercase tracking-widest mt-0.5">
                  Invoice Date: {preview?.invoice_date || ocr.invoice_date || '—'}
                </p>
              </div>
            </div>

            {/* TAB 1: Smart Line-Item Comparison Matrix */}
            {activeTab === 'matrix' && (
              <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs overflow-hidden">
                <div className="px-5 py-3 border-b border-neutral-100 bg-neutral-50/70 flex items-center justify-between">
                  <h4 className="text-xs font-black text-neutral-800 uppercase tracking-wider flex items-center gap-2">
                    <FileText size={15} className="text-neutral-500" />
                    Line Items &amp; Price Comparison Matrix
                  </h4>
                  <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">
                    Click any row to view cross-branch stock &amp; cost drilldown
                  </span>
                </div>

                {loading ? (
                  <div className="p-16 text-center flex flex-col items-center gap-3 text-neutral-400">
                    <Loader2 size={32} className="animate-spin text-neutral-600" />
                    <p className="text-xs font-bold uppercase tracking-wider">Loading cross-branch metrics &amp; PO baselines...</p>
                  </div>
                ) : items.length === 0 ? (
                  <div className="p-10 text-center text-neutral-400 text-xs font-bold">
                    No items available for this invoice.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-neutral-50 border-b border-neutral-200 text-[10px] font-black text-neutral-500 uppercase tracking-wider">
                        <tr>
                          <th className="px-4 py-3">Part Details</th>
                          <th className="px-3 py-3 text-right">Invoiced Qty</th>
                          <th className="px-3 py-3 text-right">Invoiced Price</th>
                          <th className="px-3 py-3 text-right">Last ERP Cost</th>
                          <th className="px-3 py-3 text-center">Price Variance</th>
                          <th className="px-3 py-3 text-right">Branch Stock</th>
                          <th className="px-3 py-3">Other Branches Stock</th>
                          <th className="px-3 py-3 text-right">Projected Margin</th>
                          <th className="px-4 py-3 text-right">Line Total</th>
                          <th className="px-2 py-3 text-center"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {items.map((it, idx) => {
                          const code = it.item_code || it.code || '—';
                          const desc = it.description || it.name || '—';
                          const invQty = it.invoiced_qty ?? it.qty ?? it.quantity ?? 1;
                          const invPrice = it.invoiced_unit_price ?? it.unit_price ?? 0;
                          const invTotal = it.invoiced_total ?? it.total ?? it.amount ?? (invQty * invPrice);
                          const lastCost = it.last_cost ?? 0;
                          const costVarPct = it.cost_var_pct ?? 0;
                          const costVarAmt = it.cost_var_amt ?? 0;
                          const poAdjusted = it.po_adjusted ?? false;
                          const origPoQty = it.original_po_qty;
                          const otherStock = it.other_branches_stock || [];
                          const branchStock = it.branch_stock ?? 0;
                          const grossMargin = it.gross_margin_pct ?? 0;
                          const isExpanded = expandedRow === code;

                          return (
                            <React.Fragment key={idx}>
                              <tr
                                onClick={() => setExpandedRow(isExpanded ? null : code)}
                                className={`cursor-pointer transition-colors ${
                                  isExpanded ? 'bg-neutral-50' : 'hover:bg-neutral-50/60'
                                }`}
                              >
                                {/* Part Code & Name */}
                                <td className="px-4 py-3.5">
                                  <div className="font-mono font-black text-neutral-900 text-xs flex items-center gap-2">
                                    <span>{code}</span>
                                    {lastCost === 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[9px] font-black uppercase">
                                        New Item
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] font-semibold text-neutral-600 uppercase truncate max-w-xs mt-0.5">
                                    {desc}
                                  </p>
                                </td>

                                {/* Quantity & PO Adjustment Flag */}
                                <td className="px-3 py-3.5 text-right tabular-nums">
                                  <div className="font-black text-neutral-900 text-xs">{invQty}</div>
                                  {poAdjusted && origPoQty !== null && origPoQty !== undefined ? (
                                    <span className="inline-flex items-center text-[9px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded mt-0.5">
                                      Orig PO: {origPoQty} ({invQty - origPoQty > 0 ? `+${invQty - origPoQty}` : invQty - origPoQty})
                                    </span>
                                  ) : (
                                    <span className="text-[9px] font-bold text-neutral-400">PO: {origPoQty ?? invQty}</span>
                                  )}
                                </td>

                                {/* Invoiced Unit Price */}
                                <td className="px-3 py-3.5 text-right font-mono font-black text-neutral-900 tabular-nums">
                                  {fmt(invPrice)}
                                </td>

                                {/* Last ERP Cost */}
                                <td className="px-3 py-3.5 text-right font-mono font-bold text-neutral-600 tabular-nums">
                                  {lastCost > 0 ? fmt(lastCost) : '—'}
                                </td>

                                {/* Price Variance Badge */}
                                <td className="px-3 py-3.5 text-center">
                                  {lastCost === 0 ? (
                                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[9px] font-black uppercase">
                                      First Purchase
                                    </span>
                                  ) : costVarPct > 0 ? (
                                    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-black">
                                      <ArrowUpRight size={11} /> +{costVarPct}% (+{fmt(costVarAmt)})
                                    </span>
                                  ) : costVarPct < 0 ? (
                                    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                                      <ArrowDownRight size={11} /> {costVarPct}% ({fmt(costVarAmt)})
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 text-[10px] font-bold">
                                      0% Match
                                    </span>
                                  )}
                                </td>

                                {/* Purchasing Branch Stock */}
                                <td className="px-3 py-3.5 text-right font-mono font-bold text-neutral-800 tabular-nums">
                                  <span className="px-2 py-0.5 rounded-md bg-neutral-100 text-neutral-800 text-[11px] font-black">
                                    {branchStock}
                                  </span>
                                </td>

                                {/* Other Branches Stock */}
                                <td className="px-3 py-3.5">
                                  {otherStock.length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {otherStock.map((b, bIdx) => (
                                        <span
                                          key={bIdx}
                                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-black"
                                        >
                                          <Package size={9} />
                                          {b.branch}: {b.stock}
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-[10px] font-bold text-neutral-400">None in other branches</span>
                                  )}
                                </td>

                                {/* Projected Retail Margin */}
                                <td className="px-3 py-3.5 text-right tabular-nums">
                                  {it.last_sell_price > 0 ? (
                                    <div>
                                      <span className="font-mono font-bold text-neutral-800 text-xs">
                                        {grossMargin}%
                                      </span>
                                      <p className="text-[9px] text-neutral-400 font-mono">
                                        Sell: {fmt(it.last_sell_price)}
                                      </p>
                                    </div>
                                  ) : (
                                    <span className="text-[10px] font-bold text-neutral-400">—</span>
                                  )}
                                </td>

                                {/* Line Total */}
                                <td className="px-4 py-3.5 text-right font-mono font-black text-neutral-900 tabular-nums">
                                  {fmt(invTotal)}
                                </td>

                                {/* Expand Toggle Icon */}
                                <td className="px-2 py-3.5 text-center text-neutral-400">
                                  {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                </td>
                              </tr>

                              {/* Accordion: Full Cross-Branch Details */}
                              {isExpanded && it.all_branches && (
                                <tr className="bg-neutral-50/90 border-b border-neutral-200">
                                  <td colSpan={10} className="p-4 pl-6">
                                    <div className="bg-white rounded-xl border border-neutral-200 p-3.5 shadow-xs">
                                      <p className="text-[10px] font-black text-neutral-600 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                                        <Building2 size={13} className="text-neutral-500" />
                                        Complete WebERP Inventory &amp; Cost Breakdown Across Physical Branches
                                      </p>
                                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {Object.entries(it.all_branches).map(([bKey, bData]) => {
                                          const isPurchasingBranch = bKey.toLowerCase() === branchName.toLowerCase();
                                          return (
                                            <div
                                              key={bKey}
                                              className={`p-2.5 rounded-xl border ${
                                                isPurchasingBranch
                                                  ? 'bg-blue-50/60 border-blue-200'
                                                  : 'bg-neutral-50 border-neutral-200'
                                              }`}
                                            >
                                              <div className="flex items-center justify-between mb-1">
                                                <span className="text-[10px] font-black uppercase text-neutral-700">
                                                  {bKey}
                                                </span>
                                                {isPurchasingBranch && (
                                                  <span className="text-[8px] font-black uppercase bg-blue-600 text-white px-1.5 py-0.2 rounded">
                                                    Current
                                                  </span>
                                                )}
                                              </div>
                                              <div className="text-[10px] space-y-0.5 text-neutral-600">
                                                <p>
                                                  Stock on Hand: <strong className="text-neutral-900 font-mono">{bData.current_stock ?? 0}</strong>
                                                </p>
                                                <p>
                                                  Last Cost: <strong className="text-neutral-900 font-mono">LKR {fmt(bData.last_cost)}</strong>
                                                </p>
                                                <p>
                                                  Last PO: <strong className="text-neutral-900 font-mono">{bData.last_po_date || '—'}</strong>
                                                </p>
                                                <p>
                                                  Sold Since Last: <strong className="text-emerald-700 font-mono">{bData.sold_since_last ?? 0}</strong>
                                                </p>
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                      {/* Table Footer Total */}
                      <tfoot className="bg-neutral-50 border-t border-neutral-200">
                        <tr>
                          <td colSpan={8} className="px-4 py-3 text-[10px] font-black text-neutral-500 uppercase tracking-widest text-right">
                            Total Approved Invoice Amount:
                          </td>
                          <td className="px-4 py-3 font-mono font-black text-neutral-900 text-sm text-right tabular-nums">
                            {fmt(grandTotal)}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Original Scanned Slip View */}
            {activeTab === 'slip' && (
              <div className="bg-white rounded-2xl border border-neutral-200 shadow-xs p-6 text-center">
                <h4 className="text-xs font-black text-neutral-800 uppercase tracking-wider mb-4 flex items-center justify-center gap-2">
                  <FileText size={16} className="text-neutral-500" />
                  Original Scanned Supplier Paper Invoice
                </h4>
                {preview?.original_slip_file ? (
                  <div className="max-h-[60vh] overflow-auto rounded-xl border border-neutral-200 bg-neutral-100 p-2 flex justify-center">
                    <img
                      src={`/api/uploads/${preview.original_slip_file}`}
                      alt="Scanned Supplier Slip"
                      className="max-w-full h-auto rounded-lg shadow-sm"
                    />
                  </div>
                ) : (
                  <div className="p-16 text-neutral-400 text-xs font-bold uppercase tracking-wider">
                    No physical slip image attached to this invoice record.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Modal Footer Controls */}
          <div className="p-5 border-t border-neutral-200 bg-white flex flex-col sm:flex-row justify-between items-center gap-4 shrink-0">
            <div className="flex items-center gap-2 text-neutral-500 text-xs max-w-md">
              <ShieldAlert size={18} className="text-emerald-600 shrink-0" />
              <p className="text-[11px] leading-tight">
                Reviewing as <strong>Owner / Executive Approver</strong>. Approval triggers WebERP System Supplier Invoice creation and commits Accounts Payable.
              </p>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
              {/* Dispute / Reject Button */}
              <button
                type="button"
                onClick={() => setShowRejectModal(true)}
                disabled={approving || rejecting || !canApprove}
                className="px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-black uppercase tracking-wider rounded-xl transition-all disabled:opacity-50 flex items-center gap-1.5"
              >
                <CornerUpLeft size={14} />
                Dispute / Request Revision
              </button>

              {/* Approve Button */}
              <button
                type="button"
                onClick={() => setShowConfirmModal(true)}
                disabled={approving || rejecting || loading || !canApprove}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-lg shadow-emerald-600/20 flex items-center gap-2 transition-all disabled:opacity-50"
              >
                {approving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                Approve &amp; Commit to WebERP
              </button>
            </div>
          </div>
        </motion.div>

        {/* ── Pre-Approval Safety Confirmation Dialog ── */}
        <AnimatePresence>
          {showConfirmModal && (
            <div className="fixed inset-0 bg-black/60 z-60 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200"
              >
                <div className="flex items-center gap-3 text-emerald-600 mb-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                    <CheckCircle2 size={22} />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-neutral-900 uppercase">Confirm ERP Invoice Posting</h4>
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">WebERP Transaction Commitment</p>
                  </div>
                </div>

                <div className="bg-neutral-50 rounded-2xl p-4 border border-neutral-100 space-y-2 text-xs text-neutral-700 mb-5">
                  <p>
                    You are approving Invoice <strong>{preview?.invoice_number || ocr.invoice_number}</strong> for <strong>{preview?.currency || 'LKR'} {fmt(grandTotal)}</strong> from <strong>{preview?.supplier_name || ocr.supplier}</strong>.
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-neutral-600 font-medium">
                    <li>Creates official System Supplier Invoice in WebERP (<span className="font-mono font-bold">supptrans</span>).</li>
                    <li>Commits the legal Accounts Payable debt to this supplier.</li>
                    <li>Updates WebERP moving average cost and last purchase cost.</li>
                  </ul>
                </div>

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowConfirmModal(false)}
                    disabled={approving}
                    className="px-4 py-2 text-xs font-bold text-neutral-600 hover:text-neutral-900 rounded-xl"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmApprove}
                    disabled={approving}
                    className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-md flex items-center gap-2"
                  >
                    {approving ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                    Confirm &amp; Post to ERP
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {/* ── Dispute / Rejection Modal ── */}
        <AnimatePresence>
          {showRejectModal && (
            <div className="fixed inset-0 bg-black/60 z-60 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-neutral-200"
              >
                <div className="flex items-center gap-3 text-amber-600 mb-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center">
                    <AlertTriangle size={22} />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-neutral-900 uppercase">Dispute Supplier Invoice</h4>
                    <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">Return to Warehouse Review</p>
                  </div>
                </div>

                <p className="text-xs text-neutral-600 mb-3 leading-relaxed">
                  Provide notes for the warehouse officer or purchasing clerk explaining the discrepancy (e.g. unapproved price increase, missing items):
                </p>

                <textarea
                  rows={4}
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Price hike of 53% on part SE-N361 is unauthorized. Request supplier credit note..."
                  className="w-full text-xs font-medium p-3 rounded-xl border border-neutral-300 focus:outline-none focus:ring-2 focus:ring-amber-500 mb-4"
                />

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowRejectModal(false)}
                    disabled={rejecting}
                    className="px-4 py-2 text-xs font-bold text-neutral-600 hover:text-neutral-900 rounded-xl"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmReject}
                    disabled={rejecting}
                    className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black uppercase tracking-wider rounded-xl shadow-md flex items-center gap-2"
                  >
                    {rejecting ? <Loader2 size={15} className="animate-spin" /> : <CornerUpLeft size={15} />}
                    Submit Dispute
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>
    </AnimatePresence>
  );
};

export default OwnerApprovalModal;
