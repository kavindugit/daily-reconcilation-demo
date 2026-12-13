import React from 'react';
import { X, Calendar, User, FileText, CheckCircle2, AlertCircle, AlertTriangle, Files } from 'lucide-react';

const PODetailsModal = ({ isOpen, onClose, poData, onPreviewDoc }) => {
  if (!isOpen || !poData) return null;

  const getStatusBadge = (status, invFiles, grnFiles) => {
    const configs = {
      MATCHED: { color: 'bg-emerald-50 text-emerald-800 border-emerald-200', label: 'Matched' },
      MISMATCH: { color: 'bg-red-50 text-red-700 border-red-200', label: 'Mismatch' },
      PENDING_UPLOADS: {
        color: 'bg-amber-50 text-amber-800 border-amber-200',
        label: (invFiles?.length > 0 || grnFiles?.length > 0) ? 'Processing (OCR)' : 'Pending Uploads'
      }
    };
    const c = configs[status] || configs.PENDING_UPLOADS;
    return <span className={`erp-badge ${c.color}`}>{c.label}</span>;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="po-details-title"
      className="fixed inset-0 bg-neutral-900/50 z-50 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-xl w-[95vw] md:w-full md:max-w-4xl shadow-xl border border-neutral-200 overflow-hidden flex flex-col max-h-[92vh]">
        <div className="h-1 bg-[#ee1c24] shrink-0" />
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-6 py-4 border-b border-neutral-200 bg-neutral-50 gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h3 id="po-details-title" className="text-lg font-black text-neutral-900 uppercase tracking-tight leading-none">
                PO Reconciliation
              </h3>
              {getStatusBadge(poData.status, poData.invoice_files, poData.grn_files)}
            </div>
            <p className="text-xs font-mono font-bold text-neutral-600 mt-1.5 uppercase tracking-wider tabular-nums">
              {poData.po_number}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PO reconciliation details"
            className="text-neutral-500 hover:text-neutral-900 transition-colors bg-white p-2 rounded-lg border border-neutral-200 kth-focus-ring"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 md:p-6 flex-1 min-h-0 overflow-y-auto space-y-5">
          {/* Discrepancies Highlights Box */}
          {poData.mismatches && poData.mismatches.length > 0 && poData.status === 'MISMATCH' && (
            <div className="p-4 bg-red-50 border border-red-200 border-l-4 border-l-[#ee1c24] rounded-xl">
              <div className="flex items-center gap-2 mb-2.5 text-[#ee1c24]">
                <AlertCircle size={16} aria-hidden="true" />
                <h4 className="text-xs font-black uppercase tracking-wider">Identified Discrepancies</h4>
              </div>
              <ul className="space-y-1.5">
                {poData.mismatches.map((m, idx) => (
                  <li key={idx} className="text-xs font-semibold text-red-900 flex items-start gap-2">
                    <AlertTriangle size={13} className="text-[#ee1c24] shrink-0 mt-0.5" aria-hidden="true" />
                    <span dangerouslySetInnerHTML={{ __html: m.replace(/'([^']+)'/g, "<span class='text-red-950 bg-red-100 px-1 rounded font-bold'>$1</span>") }} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Documents Collection Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-200">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <FileText size={15} className="text-neutral-700" aria-hidden="true" />
                  <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">Invoices</h4>
                </div>
                <span className="erp-badge bg-white border-neutral-200 text-neutral-900 tabular-nums">
                  {poData.invoice_files?.length || 0}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {poData.invoice_files?.map((f, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onPreviewDoc(f, 'invoices', poData.id)}
                    className="px-2.5 py-1.5 bg-white border border-neutral-200 text-[10px] font-bold text-neutral-700 rounded-lg hover:border-[#ee1c24] hover:text-[#ee1c24] transition-colors truncate max-w-[140px] kth-focus-ring"
                  >
                    {f.split('_').pop()}
                  </button>
                ))}
                {(!poData.invoice_files || poData.invoice_files.length === 0) && (
                  <p className="text-[11px] font-medium text-neutral-400">No invoices attached</p>
                )}
              </div>
            </div>

            <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-200">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600" aria-hidden="true" />
                  <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">GRNs</h4>
                </div>
                <span className="erp-badge bg-white border-neutral-200 text-emerald-700 tabular-nums">
                  {poData.grn_files?.length || 0}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {poData.grn_files?.map((f, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onPreviewDoc(f, 'grns', poData.id)}
                    className="px-2.5 py-1.5 bg-white border border-neutral-200 text-[10px] font-bold text-neutral-700 rounded-lg hover:border-emerald-600 hover:text-emerald-700 transition-colors truncate max-w-[140px] kth-focus-ring"
                  >
                    {f.split('_').pop()}
                  </button>
                ))}
                {(!poData.grn_files || poData.grn_files.length === 0) && (
                  <p className="text-[11px] font-medium text-neutral-400">No GRNs attached</p>
                )}
              </div>
            </div>
          </div>

          {/* Reconciliation Highlights */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="erp-kpi">
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5">Original PO Date</p>
              <p className="font-bold text-sm text-neutral-900 tabular-nums flex items-center gap-1.5">
                <Calendar size={14} className="text-neutral-400" aria-hidden="true" /> {poData.date}
              </p>
            </div>
            <div className="erp-kpi">
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5">Primary Supplier</p>
              <p className="font-bold text-sm text-neutral-900 flex items-center gap-1.5 truncate" title={poData.supplier}>
                <User size={14} className="text-neutral-400 shrink-0" aria-hidden="true" /> <span className="truncate">{poData.supplier}</span>
              </p>
            </div>
            <div className="erp-kpi">
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5">Total PO Amount</p>
              <p className="font-mono font-black text-sm text-neutral-900 tabular-nums">
                LKR {Number(poData.amount).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="erp-panel p-4 flex flex-col justify-between">
              <div className="flex items-center gap-2 mb-2.5">
                <CheckCircle2 size={15} className="text-emerald-600" aria-hidden="true" />
                <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">GRW / GRN Number Match</p>
              </div>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="w-full sm:flex-1">
                  <p className="text-[9px] text-neutral-500 uppercase tracking-wider mb-0.5">Expected (from PO)</p>
                  <p className="font-mono text-xs font-bold text-neutral-900 border-b border-dashed border-neutral-200 pb-1 truncate" title={poData.grw_no}>
                    {poData.grw_no || 'N/A'}
                  </p>
                </div>
                <div className="w-full sm:flex-1">
                  <p className="text-[9px] text-neutral-500 uppercase tracking-wider mb-0.5">OCR Scanned (Aggregated)</p>
                  <p
                    className={`font-mono text-xs font-bold pb-1 truncate ${
                      poData.grw_no && poData.aggregated_grn?.grn_number && poData.grw_no !== poData.aggregated_grn.grn_number
                        ? 'text-[#ee1c24]'
                        : 'text-emerald-700'
                    }`}
                    title={poData.aggregated_grn?.grn_number}
                  >
                    {poData.aggregated_grn?.grn_number || (poData.grn_files?.length > 0 ? 'Processing...' : 'Pending Upload')}
                  </p>
                </div>
              </div>
            </div>

            <div className="erp-panel p-4 flex flex-col justify-between">
              <div className="flex items-center gap-2 mb-2.5">
                <FileText size={15} className="text-neutral-700" aria-hidden="true" />
                <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">Supplier Invoice No Match</p>
              </div>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <div className="w-full sm:flex-1">
                  <p className="text-[9px] text-neutral-500 uppercase tracking-wider mb-0.5">Expected (from PO)</p>
                  <p className="font-mono text-xs font-bold text-neutral-900 border-b border-dashed border-neutral-200 pb-1 truncate" title={poData.invoice_no}>
                    {poData.invoice_no || 'N/A'}
                  </p>
                </div>
                <div className="w-full sm:flex-1">
                  <p className="text-[9px] text-neutral-500 uppercase tracking-wider mb-0.5">OCR Scanned (Aggregated)</p>
                  <p
                    className={`font-mono text-xs font-bold pb-1 truncate ${
                      poData.invoice_no && poData.aggregated_invoice?.invoice_number && poData.invoice_no !== poData.aggregated_invoice.invoice_number
                        ? 'text-[#ee1c24]'
                        : 'text-emerald-700'
                    }`}
                    title={poData.aggregated_invoice?.invoice_number}
                  >
                    {poData.aggregated_invoice?.invoice_number || (poData.invoice_files?.length > 0 ? 'Processing...' : 'Pending Upload')}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Line Item Detailed View */}
          <div>
            <div className="mb-3 flex items-center gap-2">
              <Files size={15} className="text-neutral-500" aria-hidden="true" />
              <h4 className="text-[10px] font-black text-neutral-700 uppercase tracking-widest">Line Item Reconciliation Table</h4>
            </div>
            <div className="erp-panel overflow-hidden overflow-x-auto w-full">
              <table className="w-full text-left min-w-[680px] border-collapse">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200">
                    <th className="erp-th px-4 py-3 w-[30%]">Item</th>
                    <th className="erp-th px-3 py-3 text-right">PO Qty</th>
                    <th className="erp-th px-3 py-3 text-right">Inv Qty</th>
                    <th className="erp-th px-3 py-3 text-right">GRN Qty</th>
                    <th className="erp-th px-4 py-3 text-right">PO Unit Price</th>
                    <th className="erp-th px-4 py-3 text-right">Inv Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {poData.items.map((poItem, idx) => {
                    const itemKey = poItem.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
                    const grnNode = poData.aggregated_grn?.items?.[itemKey];
                    const invNode = poData.aggregated_invoice?.items?.[itemKey];

                    return (
                      <tr key={idx} className="hover:bg-neutral-50 transition-colors text-xs font-semibold">
                        <td className="px-4 py-3 text-neutral-900 break-words">{poItem.name}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-neutral-700 font-bold">{poItem.quantity}</td>
                        <td className={`px-3 py-3 text-right font-mono tabular-nums font-bold ${invNode && invNode.quantity !== 0 ? 'text-amber-700' : 'text-neutral-400'}`}>
                          {poData.invoice_files?.length > 0 && !invNode ? '0' : (invNode ? invNode.quantity : '—')}
                        </td>
                        <td className={`px-3 py-3 text-right font-mono tabular-nums font-bold ${grnNode && grnNode.quantity !== 0 ? 'text-emerald-700' : 'text-neutral-400'}`}>
                          {poData.grn_files?.length > 0 && !grnNode ? '0' : (grnNode ? grnNode.quantity : '—')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-neutral-700 font-bold whitespace-nowrap">
                          LKR {Number(poItem.price).toLocaleString('en-LK', { minimumFractionDigits: 2 })}
                        </td>
                        <td className={`px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${invNode && invNode.price !== 0 ? 'text-amber-700' : 'text-neutral-400'}`}>
                          {invNode && invNode.price > 0 ? `LKR ${Number(invNode.price).toLocaleString('en-LK', { minimumFractionDigits: 2 })}` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PODetailsModal;
