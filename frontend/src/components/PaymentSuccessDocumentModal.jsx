import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2, Printer, FileText, Download, X, ExternalLink,
  Loader2, AlertCircle, Hash, DollarSign, Building2, Calendar
} from 'lucide-react';

const formatCurrency = (val) => {
  return val != null ? `LKR ${Number(val).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—';
};

const PaymentSuccessDocumentModal = ({ isOpen, onClose, paymentData }) => {
  const [documents, setDocuments] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [docError, setDocError] = useState(null);

  useEffect(() => {
    if (isOpen && paymentData?.payment_id) {
      fetchDocuments(paymentData.payment_id);
    } else {
      setDocuments([]);
      setDocError(null);
    }
  }, [isOpen, paymentData]);

  const fetchDocuments = async (paymentId) => {
    setLoadingDocs(true);
    setDocError(null);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`/api/v2/supplier-payments/${paymentId}/documents`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Unable to retrieve payment documents');
      const data = await res.json();
      if (data.status === 'success' && data.documents) {
        setDocuments(data.documents);
      } else if (data.status === 'warning') {
        setDocError(data.message || 'Cheque printing not applicable for this payment.');
      }
    } catch (e) {
      setDocError(e.message);
    } finally {
      setLoadingDocs(false);
    }
  };

  const handleOpenDoc = (viewUrl) => {
    if (!viewUrl) return;
    const token = localStorage.getItem('token');
    const sep = viewUrl.includes('?') ? '&' : '?';
    const authedUrl = token ? `${viewUrl}${sep}token=${encodeURIComponent(token)}` : viewUrl;
    window.open(authedUrl, '_blank', 'noopener,noreferrer');
  };

  const handleDownloadDoc = async (downloadUrl, filename = 'payment-voucher.pdf') => {
    if (!downloadUrl) return;
    const token = localStorage.getItem('token');
    setDownloading(true);
    try {
      const res = await fetch(downloadUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename || 'document.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
    } catch (err) {
      console.error('Download error:', err);
      const sep = downloadUrl.includes('?') ? '&' : '?';
      const authedUrl = token ? `${downloadUrl}${sep}token=${encodeURIComponent(token)}` : downloadUrl;
      window.open(authedUrl, '_blank');
    } finally {
      setDownloading(false);
    }
  };

  if (!isOpen) return null;

  const isCheque = paymentData?.payment_method?.toLowerCase() === 'cheque';
  const withDateDoc = documents.find(d => d.name === 'cheque_with_date');
  const withoutDateDoc = documents.find(d => d.name === 'cheque_without_date');
  const voucherDoc = documents.find(d => d.name === 'payment_voucher');

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-900/60 backdrop-blur-sm">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-white rounded-xl shadow-xl border border-neutral-200 w-full max-w-xl overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-emerald-600 to-teal-700 p-6 text-white flex justify-between items-start">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-white/20 rounded-2xl backdrop-blur-md">
                <CheckCircle2 size={26} className="text-white" />
              </div>
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-200">
                  Transaction Synchronized
                </span>
                <h2 className="text-xl font-black tracking-tight">Payment Successfully Posted!</h2>
              </div>
            </div>
            <button
              onClick={onClose}
              className="text-white/80 hover:text-white p-1 rounded-xl hover:bg-white/10 transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          {/* Payment Summary Banner */}
          <div className="p-6 bg-neutral-50 border-b border-neutral-100 grid grid-cols-2 gap-4">
            <div>
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">Supplier</p>
              <p className="text-sm font-black text-neutral-800 truncate">{paymentData?.supplier_name || '—'}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">Total Paid</p>
              <p className="text-sm font-black text-emerald-600">{formatCurrency(paymentData?.total_amount)}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">Method & Reference</p>
              <p className="text-xs font-bold text-neutral-700">
                {paymentData?.payment_method || 'Payment'} {paymentData?.cheque_number ? `(#${paymentData.cheque_number})` : ''}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">ERP Reference</p>
              <span className="inline-flex items-center gap-1 text-[11px] font-black px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                {paymentData?.payment_reference || 'SYNCED'}
              </span>
            </div>
          </div>

          {/* Document Actions Body */}
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wider text-neutral-500">
                {isCheque ? 'Printable Cheque & Creditor Voucher PDFs' : 'Creditor Payment Voucher PDF'}
              </h3>
              {loadingDocs && (
                <div className="flex items-center gap-1.5 text-xs text-blue-600 font-bold">
                  <Loader2 size={13} className="animate-spin" />
                  Generating PDFs...
                </div>
              )}
            </div>

            {loadingDocs ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2 text-neutral-400">
                <Loader2 size={32} className="animate-spin text-emerald-600" />
                <p className="text-xs font-bold uppercase tracking-wider">
                  {isCheque ? 'Generating pre-aligned Cheque & Voucher...' : 'Generating Creditor Payment Voucher...'}
                </p>
              </div>
            ) : docError ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium flex items-start gap-2.5">
                <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Notice regarding document printing</p>
                  <p className="text-amber-700 mt-0.5">{docError}</p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {/* 1. Cheque With Date */}
                {withDateDoc && (
                  <div className="p-4 rounded-2xl border-2 border-emerald-100 hover:border-emerald-300 bg-white hover:bg-emerald-50/20 transition-all flex items-center justify-between shadow-sm group">
                    <div className="flex items-center gap-3">
                      <div className="p-3 bg-emerald-100 text-emerald-700 rounded-xl group-hover:scale-105 transition-transform">
                        <Printer size={20} />
                      </div>
                      <div>
                        <h4 className="text-sm font-black text-neutral-900">Print Cheque (With Date)</h4>
                        <p className="text-xs text-neutral-500">Formatted for pre-printed cheque leaf including date</p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleOpenDoc(withDateDoc.view_url)}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm hover:shadow transition-all"
                    >
                      <ExternalLink size={13} />
                      Print
                    </button>
                  </div>
                )}

                {/* 2. Cheque Without Date */}
                {withoutDateDoc && (
                  <div className="p-4 rounded-2xl border border-neutral-200 hover:border-neutral-300 bg-white hover:bg-neutral-50/50 transition-all flex items-center justify-between shadow-sm group">
                    <div className="flex items-center gap-3">
                      <div className="p-3 bg-neutral-100 text-neutral-700 rounded-xl group-hover:scale-105 transition-transform">
                        <Printer size={20} />
                      </div>
                      <div>
                        <h4 className="text-sm font-black text-neutral-900">Print Cheque (Without Date)</h4>
                        <p className="text-xs text-neutral-500">Formatted for pre-printed '20__' cheque leaves</p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleOpenDoc(withoutDateDoc.view_url)}
                      className="px-4 py-2 bg-neutral-800 hover:bg-neutral-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm hover:shadow transition-all"
                    >
                      <ExternalLink size={13} />
                      Print
                    </button>
                  </div>
                )}

                {/* 3. Payment Voucher */}
                {voucherDoc && (
                  <div className="p-4 rounded-2xl border border-neutral-200 hover:border-neutral-300 bg-white hover:bg-neutral-50/50 transition-all flex items-center justify-between shadow-sm group">
                    <div className="flex items-center gap-3">
                      <div className="p-3 bg-blue-100 text-blue-700 rounded-xl group-hover:scale-105 transition-transform">
                        <FileText size={20} />
                      </div>
                      <div>
                        <h4 className="text-sm font-black text-neutral-900">Creditor Payment Voucher</h4>
                        <p className="text-xs text-neutral-500">Remittance advice with exact cheque #, ERP ref &amp; settled invoices</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleOpenDoc(voucherDoc.view_url)}
                        className="px-3 py-2 bg-white border border-neutral-300 hover:bg-neutral-50 text-neutral-700 rounded-xl text-xs font-bold flex items-center gap-1 transition-all"
                      >
                        <ExternalLink size={13} />
                        View
                      </button>
                      <button
                        onClick={() => handleDownloadDoc(voucherDoc.download_url, voucherDoc.filename)}
                        disabled={downloading}
                        className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 shadow-sm transition-all disabled:opacity-50"
                      >
                        {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                        Download
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-5 bg-neutral-50 border-t border-neutral-100 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="px-6 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-sm hover:shadow transition-all"
            >
              Done & Return to Queue
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default PaymentSuccessDocumentModal;

