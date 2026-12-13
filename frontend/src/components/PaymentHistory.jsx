import React, { useState, useEffect } from 'react';
import {
  RefreshCw, ChevronDown, ChevronUp, FileText, CheckCircle2,
  Calendar, CreditCard, Printer, ShieldCheck
} from 'lucide-react';
import { toast } from 'react-toastify';
import PaymentErpAuditDrawer from './PaymentErpAuditDrawer';
import { canAccessPayments } from '../utils/permissions';

const API = '/api';

const formatCurrency = (val) => {
  return val != null ? `LKR ${Number(val).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
};

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return (
    d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  );
};

const PaymentHistorySkeleton = () => (
  <div className="erp-panel overflow-hidden">
    <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50">
      <div className="space-y-1.5">
        <div className="h-4 w-36 bg-neutral-200 rounded animate-pulse" />
        <div className="h-3 w-48 bg-neutral-200 rounded animate-pulse" />
      </div>
      <div className="h-8 w-24 bg-neutral-200 rounded-lg animate-pulse" />
    </div>
    <div className="divide-y divide-neutral-100">
      {Array.from({ length: 5 }).map((_, idx) => (
        <div key={idx} className="px-4 py-3.5 grid grid-cols-7 gap-4 items-center">
          <div className="h-3.5 bg-neutral-200 rounded animate-pulse" />
          <div className="h-3.5 bg-neutral-200 rounded animate-pulse col-span-2" />
          <div className="h-3.5 bg-neutral-200 rounded animate-pulse" />
          <div className="h-3.5 bg-neutral-200 rounded animate-pulse" />
          <div className="h-5 bg-neutral-200 rounded animate-pulse" />
          <div className="h-7 bg-neutral-200 rounded animate-pulse" />
        </div>
      ))}
    </div>
  </div>
);

const PaymentHistory = () => {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedRow, setExpandedRow] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [selectedAuditPaymentId, setSelectedAuditPaymentId] = useState(null);

  const username = localStorage.getItem('user') || localStorage.getItem('username') || '';
  const role = localStorage.getItem('role') || '';
  const hasAccess = canAccessPayments(username, role);

  const fetchHistory = async () => {
    if (!hasAccess) return;
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-payments/history`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Failed to fetch payment history');
      const data = await res.json();
      setHistory(data);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenDoc = (recordId, docType) => {
    const token = localStorage.getItem('token');
    const url = `/api/v2/supplier-payments/${recordId}/document/${docType}`;
    const authedUrl = token ? `${url}?token=${encodeURIComponent(token)}` : url;
    window.open(authedUrl, '_blank', 'noopener,noreferrer');
    setOpenMenuId(null);
  };

  useEffect(() => {
    fetchHistory();
  }, []);

  // Close print dropdown when clicking outside
  useEffect(() => {
    const handleGlobalClick = () => setOpenMenuId(null);
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  if (!hasAccess) {
    return (
      <div className="erp-panel p-14 flex flex-col items-center justify-center text-center">
        <div className="w-12 h-12 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl flex items-center justify-center mb-3">
          <ShieldCheck size={24} aria-hidden="true" />
        </div>
        <h3 className="text-sm font-black text-neutral-900 uppercase tracking-tight">Access Restricted</h3>
        <p className="text-xs text-neutral-500 mt-1 max-w-sm">
          Payment history is restricted to accountants and system administrators.
        </p>
      </div>
    );
  }

  if (loading) {
    return <PaymentHistorySkeleton />;
  }

  if (!history || history.length === 0) {
    return (
      <div className="erp-panel p-14 flex flex-col items-center justify-center text-center min-h-[340px]">
        <div className="w-14 h-14 bg-neutral-100 border border-neutral-200 rounded-xl flex items-center justify-center mb-3">
          <CheckCircle2 size={24} className="text-neutral-400" aria-hidden="true" />
        </div>
        <h3 className="text-base font-black text-neutral-900 uppercase tracking-tight">No Payments Found</h3>
        <p className="text-xs font-medium text-neutral-500 max-w-sm mt-1">
          No bulk supplier payments have been processed yet. Completed settlements will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="erp-panel relative">
      {/* Header */}
      <div className="px-5 py-4 border-b border-neutral-200 flex flex-wrap justify-between items-center gap-3 bg-neutral-50 rounded-t-xl">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-white border border-neutral-200 rounded-lg text-neutral-800 flex items-center justify-center">
            <CheckCircle2 size={18} aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-black text-neutral-900 tracking-tight uppercase">Payment History</h2>
            <p className="text-[11px] font-bold text-neutral-500 uppercase tracking-wider tabular-nums">
              {history.length} completed transaction{history.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchHistory}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-neutral-300 text-neutral-700 rounded-lg hover:bg-neutral-100 hover:text-neutral-900 transition-colors text-xs font-bold kth-focus-ring"
        >
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto lg:overflow-visible min-h-[220px] pb-8">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-neutral-50 border-b border-neutral-200">
              <th className="erp-th px-4 py-3">Transaction Date</th>
              <th className="erp-th px-4 py-3">Supplier</th>
              <th className="erp-th px-4 py-3 text-right">Amount</th>
              <th className="erp-th px-4 py-3">Method / Ref</th>
              <th className="erp-th px-4 py-3 text-center">Invoices</th>
              <th className="erp-th px-4 py-3 text-center">ERP Status</th>
              <th className="erp-th px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="text-sm divide-y divide-neutral-100 bg-white">
            {history.map((record) => {
              const isExpanded = expandedRow === record.id;

              return (
                <React.Fragment key={record.id}>
                  <tr
                    className={`hover:bg-neutral-50 transition-colors cursor-pointer ${
                      isExpanded ? 'bg-neutral-50 border-l-2 border-l-[#ee1c24]' : ''
                    }`}
                    onClick={() => setExpandedRow(isExpanded ? null : record.id)}
                  >
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-700 tabular-nums">
                        <Calendar size={13} className="text-neutral-400 shrink-0" aria-hidden="true" />
                        <span>{formatDate(record.created_at)}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-xs font-black text-neutral-900 max-w-[240px] truncate" title={record.supplier_name}>
                      {record.supplier_name}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap text-right">
                      <span className="font-mono tabular-nums text-xs font-black text-neutral-900">
                        {formatCurrency(record.total_amount)}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-xs font-bold text-neutral-800 flex items-center gap-1.5 whitespace-nowrap">
                          <CreditCard size={13} className="text-neutral-400 shrink-0" aria-hidden="true" />
                          {record.payment_method}
                        </span>
                        <span className="text-[11px] font-mono font-semibold text-neutral-500 truncate max-w-[160px] tabular-nums">
                          {record.cheque_number ? `#${record.cheque_number}` : (record.narrative || '—')}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? 'Hide' : 'Show'} ${record.invoices.length} invoices`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedRow(isExpanded ? null : record.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-neutral-100 hover:bg-neutral-200 border border-neutral-200 rounded-md text-neutral-700 font-bold text-xs tabular-nums transition-colors kth-focus-ring"
                      >
                        <FileText size={12} aria-hidden="true" />
                        {record.invoices.length}
                        {isExpanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                      </button>
                    </td>
                    <td className="px-4 py-3.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedAuditPaymentId(record.id);
                        }}
                        className="erp-badge bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 transition-colors kth-focus-ring"
                        title="Click to view live webERP General Ledger audit"
                      >
                        <ShieldCheck size={12} className="text-emerald-600" aria-hidden="true" />
                        {record.erp_reference || 'SYNCED'}
                      </button>
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-2">
                        {/* Print Cheque / Voucher Menu */}
                        <div className="relative">
                          <button
                            type="button"
                            aria-haspopup="menu"
                            aria-expanded={openMenuId === record.id}
                            onClick={() => setOpenMenuId(openMenuId === record.id ? null : record.id)}
                            className="px-2.5 py-1.5 bg-neutral-100 hover:bg-neutral-200 border border-neutral-200 text-neutral-800 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors kth-focus-ring"
                          >
                            <Printer size={13} className="text-neutral-600" aria-hidden="true" />
                            Print
                            <ChevronDown size={12} aria-hidden="true" />
                          </button>

                          {openMenuId === record.id && (() => {
                            const canPrintCheque = record.has_cheque_documents ?? (
                              String(record.payment_method || '').trim().toLowerCase() === 'cheque' ||
                              /GL#?\d+/i.test(String(record.erp_reference || ''))
                            );
                            return (
                              <div
                                role="menu"
                                className="absolute right-0 mt-1.5 w-56 bg-white border border-neutral-200 rounded-xl shadow-lg z-50 p-1.5 text-left text-xs font-bold"
                              >
                                {canPrintCheque && (
                                  <>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => handleOpenDoc(record.id, 'cheque_with_date')}
                                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-neutral-100 text-neutral-800 flex items-center gap-2 transition-colors"
                                    >
                                      <Printer size={14} className="text-emerald-700" aria-hidden="true" />
                                      Print Cheque (With Date)
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => handleOpenDoc(record.id, 'cheque_without_date')}
                                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-neutral-100 text-neutral-800 flex items-center gap-2 transition-colors"
                                    >
                                      <Printer size={14} className="text-neutral-500" aria-hidden="true" />
                                      Print Cheque (Without Date)
                                    </button>
                                    <div className="my-1 border-t border-neutral-100" />
                                  </>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => handleOpenDoc(record.id, 'payment_voucher')}
                                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-neutral-100 text-neutral-800 flex items-center gap-2 transition-colors"
                                >
                                  <FileText size={14} className="text-[#ee1c24]" aria-hidden="true" />
                                  Payment Voucher PDF
                                </button>
                              </div>
                            );
                          })()}
                        </div>

                        {/* ERP Live Audit Button */}
                        <button
                          type="button"
                          onClick={() => setSelectedAuditPaymentId(record.id)}
                          className="px-2.5 py-1.5 bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-800 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors kth-focus-ring"
                          title="Inspect Live ERP Ledger"
                        >
                          <ShieldCheck size={13} className="text-neutral-600" aria-hidden="true" />
                          Audit
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Expanded Invoices Row */}
                  {isExpanded && (
                    <tr>
                      <td colSpan={7} className="p-0 border-0">
                        <div className="bg-neutral-50 border-b border-neutral-200 border-l-2 border-l-[#ee1c24] px-6 py-4">
                          <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-3">
                            Invoices Included in this Payment
                          </h4>
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {record.invoices.map((inv) => (
                              <div key={inv.id} className="bg-white p-3 rounded-lg border border-neutral-200 flex flex-col gap-1">
                                <div className="flex justify-between items-center gap-2">
                                  <span className="text-[10px] font-bold text-neutral-500 uppercase">Invoice No</span>
                                  <span className="text-xs font-mono font-bold text-neutral-900 tabular-nums">{inv.invoice_no || '—'}</span>
                                </div>
                                <div className="flex justify-between items-center gap-2">
                                  <span className="text-[10px] font-bold text-neutral-500 uppercase">PO No</span>
                                  <span className="text-xs font-mono font-bold text-neutral-900 tabular-nums">{inv.po_number || '—'}</span>
                                </div>
                              </div>
                            ))}
                          </div>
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

      {/* Live ERP Audit Drawer */}
      <PaymentErpAuditDrawer
        isOpen={!!selectedAuditPaymentId}
        onClose={() => setSelectedAuditPaymentId(null)}
        paymentId={selectedAuditPaymentId}
      />
    </div>
  );
};

export default PaymentHistory;
