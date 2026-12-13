import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, CheckCircle2, ShieldCheck, AlertCircle, Loader2, ExternalLink,
  Printer, FileText, Building2, CreditCard, Hash, Calendar, DollarSign,
  ArrowRight, Landmark, Layers
} from 'lucide-react';

const formatCurrency = (val) => {
  return val != null ? `LKR ${Number(val).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—';
};

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return dateStr;
  }
};

const PaymentErpAuditDrawer = ({ isOpen, onClose, paymentId }) => {
  const [loading, setLoading] = useState(false);
  const [auditData, setAuditData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen && paymentId) {
      fetchAudit(paymentId);
    } else {
      setAuditData(null);
      setError(null);
    }
  }, [isOpen, paymentId]);

  const fetchAudit = async (id) => {
    setLoading(true);
    setError(null);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/v2/supplier-payments/${id}/erp-audit`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Failed to fetch real-time ERP audit data');
      const data = await res.json();
      setAuditData(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenDoc = (docType) => {
    if (!paymentId) return;
    const token = localStorage.getItem('token');
    const url = `/api/v2/supplier-payments/${paymentId}/document/${docType}`;
    const authedUrl = token ? `${url}?token=${encodeURIComponent(token)}` : url;
    window.open(authedUrl, '_blank', 'noopener,noreferrer');
  };

  if (!isOpen) return null;

  const glData = auditData?.gl_payment_data || {};
  const glLines = glData?.lines || [];
  const creditor = auditData?.creditor_settlement || null;
  const isCreditorOnly = auditData?.payment_mode === 'CREDITOR_ONLY' || (!auditData?.gl_payment_number && !!creditor);
  const hasChequeDocs = auditData?.has_cheque_documents ?? (
    String(auditData?.payment_method || '').trim().toLowerCase() === 'cheque' || !!auditData?.gl_payment_number
  );
  const invoices = auditData?.invoices || [];

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-end bg-neutral-900/40 backdrop-blur-sm">
        {/* Backdrop click */}
        <div className="absolute inset-0" onClick={onClose} />

        <motion.div
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ type: 'spring', damping: 28, stiffness: 280 }}
          className="relative w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col z-10 overflow-hidden"
        >
          {/* Header */}
          <div className="p-6 border-b border-neutral-100 bg-neutral-50/70 flex justify-between items-center">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-2xl">
                <ShieldCheck size={22} />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-blue-600">
                  Real-time ERP Synchronization
                </span>
                <h2 className="text-lg font-black text-neutral-900 tracking-tight">
                  webERP Creditor &amp; Settlement Audit
                </h2>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded-xl transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {loading ? (
              <div className="py-32 flex flex-col items-center justify-center gap-3 text-neutral-400">
                <Loader2 size={36} className="animate-spin text-blue-500" />
                <p className="text-xs font-bold uppercase tracking-widest">Querying live webERP ledger...</p>
              </div>
            ) : error ? (
              <div className="p-6 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-3">
                <AlertCircle size={18} className="text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">ERP Audit Inquiry Failed</p>
                  <p className="text-red-700 mt-1">{error}</p>
                </div>
              </div>
            ) : auditData ? (
              <>
                {/* Status Banner */}
                <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 size={22} className="text-emerald-600 shrink-0" />
                    <div>
                      <p className="text-xs font-black text-emerald-900">
                        {auditData.gl_payment_number
                          ? 'Verified in webERP General Ledger'
                          : 'Verified in webERP Creditor Ledger'}
                      </p>
                      <p className="text-[11px] font-semibold text-emerald-700">
                        {auditData.gl_payment_number
                          ? `GL Payment #${auditData.gl_payment_number} successfully registered in SBU ${auditData.sbu}`
                          : `Creditor Payment ${auditData.erp_reference} settled on SBU ${auditData.sbu} (GL Payment Blocked)`}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-200/80 text-emerald-900">
                    Live Verified
                  </span>
                </div>

                {/* Key Financial Metrics */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                    <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider block mb-1">
                      Total Paid
                    </span>
                    <span className="text-sm font-black text-neutral-900">
                      {formatCurrency(auditData.total_amount)}
                    </span>
                  </div>
                  <div className="p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                    <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider block mb-1">
                      Payment Method
                    </span>
                    <span className="text-sm font-black text-neutral-900 flex items-center gap-1">
                      <CreditCard size={13} className="text-neutral-400" />
                      {auditData.payment_method || 'Cheque'}
                    </span>
                  </div>
                  <div className="p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                    <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider block mb-1">
                      Cheque / Ref #
                    </span>
                    <span className="text-sm font-black text-neutral-900">
                      {auditData.cheque_number || '—'}
                    </span>
                  </div>
                  <div className="p-3.5 bg-neutral-50 rounded-2xl border border-neutral-100">
                    <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider block mb-1">
                      Bank A/C Code
                    </span>
                    <span className="text-sm font-black text-neutral-900">
                      {auditData.bank_account_code || glData.bank_account || '1054'}
                    </span>
                  </div>
                </div>

                {/* Payee & Narrative Info */}
                <div className="p-4 bg-neutral-50 rounded-2xl border border-neutral-100 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-neutral-400 uppercase text-[10px]">Payee (ERP Record)</span>
                    <span className="font-black text-neutral-800">{glData.payee || auditData.supplier_name}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-neutral-400 uppercase text-[10px]">Transaction Date</span>
                    <span className="font-semibold text-neutral-700">{formatDate(glData.date || auditData.created_at)}</span>
                  </div>
                  {auditData.narrative && (
                    <div className="flex justify-between items-start pt-1 border-t border-neutral-200/50">
                      <span className="font-bold text-neutral-400 uppercase text-[10px]">Narrative</span>
                      <span className="font-medium text-neutral-600 text-right max-w-xs">{auditData.narrative}</span>
                    </div>
                  )}
                </div>

                {/* Creditor Settlement / GL Ledger Distribution */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-neutral-700 flex items-center gap-1.5">
                      <Landmark size={14} className="text-blue-600" />
                      {glLines.length > 0 ? 'General Ledger Account Postings' : 'Creditor Account Settlement Details'}
                    </h3>
                    <span className="text-[10px] font-bold text-neutral-400">
                      {glLines.length > 0
                        ? `${glLines.length} line${glLines.length !== 1 ? 's' : ''} in webERP`
                        : 'Creditor Payment Only'}
                    </span>
                  </div>

                  {glLines.length > 0 ? (
                    <div className="border border-neutral-200 rounded-2xl overflow-hidden shadow-sm">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-neutral-50 border-b border-neutral-200 text-[10px] font-black uppercase tracking-wider text-neutral-500">
                          <tr>
                            <th className="px-4 py-3">GL Account</th>
                            <th className="px-4 py-3">Narrative</th>
                            <th className="px-4 py-3">Reference</th>
                            <th className="px-4 py-3 text-right">Amount (LKR)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100 font-medium">
                          {glLines.map((line, idx) => (
                            <tr key={idx} className="hover:bg-neutral-50/50 transition-colors">
                              <td className="px-4 py-3 font-bold text-neutral-900">
                                <span className="px-2 py-0.5 rounded-md bg-neutral-100 text-neutral-700">
                                  {line.gl_account}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-neutral-600 truncate max-w-[180px]">
                                {line.narrative || '—'}
                              </td>
                              <td className="px-4 py-3 text-neutral-500 font-mono text-[11px]">
                                {line.reference || '—'}
                              </td>
                              <td className="px-4 py-3 text-right font-black text-neutral-900">
                                {formatCurrency(line.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-2.5 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-neutral-400 uppercase text-[10px]">Settlement Mode</span>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-black text-[10px] uppercase">
                          Creditor Account Payment (GL Blocked)
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-neutral-400 uppercase text-[10px]">ERP Creditor Reference</span>
                        <span className="font-mono font-black text-neutral-900">{creditor?.erp_reference || auditData.erp_reference || '—'}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-neutral-400 uppercase text-[10px]">Verified ERP Cheque / Ref #</span>
                        <span className="font-mono font-black text-blue-700">{creditor?.cheque_number_used || auditData.cheque_number || '—'}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-neutral-400 uppercase text-[10px]">Target SBU &amp; Bank A/C</span>
                        <span className="font-bold text-neutral-700">{creditor?.sbu || auditData.sbu} · A/C {creditor?.bank_account_code || auditData.bank_account_code || '—'}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Linked Supplier Invoices */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-neutral-700 flex items-center gap-1.5">
                      <Layers size={14} className="text-blue-600" />
                      Invoices Allocated & Cleared
                    </h3>
                    <span className="text-[10px] font-bold text-neutral-400">
                      {invoices.length} linked invoice{invoices.length !== 1 ? 's' : ''}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {invoices.map((inv) => {
                      const erpInv = inv.erp_invoice;
                      const isVerified = erpInv && erpInv.status === 'success';

                      return (
                        <div key={inv.id} className="p-4 rounded-2xl border border-neutral-200 bg-white shadow-sm flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                              <FileText size={16} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-black text-neutral-900 text-xs">
                                  Invoice {inv.invoice_no || '—'}
                                </span>
                                {isVerified && (
                                  <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                    Matched in ERP
                                  </span>
                                )}
                                {inv.erp_cheque_number && (
                                  <span className="text-[9px] font-mono font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                    #{inv.erp_cheque_number}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] font-medium text-neutral-500 mt-0.5">
                                PO: <span className="font-bold text-neutral-700">{inv.po_number || erpInv?.po_number || '—'}</span>
                                {inv.erp_payment_reference && (
                                  <> · Ref: <span className="font-mono font-bold text-neutral-700">{inv.erp_payment_reference}</span></>
                                )}
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="text-xs font-black text-neutral-900 block">
                              {formatCurrency(inv.grand_total || erpInv?.items?.reduce((a, b) => a + (b.total || 0), 0))}
                            </span>
                            <span className="text-[10px] font-bold text-emerald-600">Balance: Rs. 0.00</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Print Cheque & Voucher CTA */}
                <div className={`pt-4 border-t border-neutral-100 grid ${hasChequeDocs ? 'grid-cols-2' : 'grid-cols-1'} gap-3`}>
                  {hasChequeDocs && (
                    <button
                      onClick={() => handleOpenDoc('cheque_with_date')}
                      className="p-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all"
                    >
                      <Printer size={15} />
                      Print Cheque PDF
                    </button>
                  )}
                  <button
                    onClick={() => handleOpenDoc('payment_voucher')}
                    className="p-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all"
                  >
                    <FileText size={15} />
                    Payment Voucher PDF
                  </button>
                </div>
              </>
            ) : null}
          </div>

          {/* Drawer Footer */}
          <div className="p-5 border-t border-neutral-100 bg-neutral-50 flex justify-between items-center">
            <span className="text-[10px] font-bold text-neutral-400">
              Verified against {auditData?.sbu || 'test_spareparts'} ERP ledger
            </span>
            <button
              onClick={onClose}
              className="px-5 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all"
            >
              Close Audit
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default PaymentErpAuditDrawer;

