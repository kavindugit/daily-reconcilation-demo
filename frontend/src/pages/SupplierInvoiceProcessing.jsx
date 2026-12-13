import React, { useState, useEffect, useRef } from 'react';
import {
  Settings, Trash2, Upload, Loader2, Cpu,
  CheckCircle2, AlertCircle, Clock, ChevronRight, RefreshCw, FilePlus, Truck
} from 'lucide-react';
const DraftPOReviewModal = React.lazy(() => import('../components/DraftPOReviewModal'));
const ImmediateSalesPOModal = React.lazy(() => import('../components/ImmediateSalesPOModal'));
const SupplierInvoiceV2Modal = React.lazy(() => import('../components/SupplierInvoiceV2Modal'));
import SupplierPayments from './SupplierPayments';
import PaymentHistory from '../components/PaymentHistory';
import SystemItemAnalysisView from '../components/SystemItemAnalysisView';
import UpdatedPOsPanel from '../components/UpdatedPOsPanel';
import { hasFullAccess, canAccessPayments } from '../utils/permissions';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';

const API = '/api';

const normalizeListPayload = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
};

// ── OCR Status Badge ─────────────────────────────────────────────────────────
const OcrStatusBadge = ({ status }) => {
  const cfg = {
    PROCESSING: { color: 'bg-amber-50 text-amber-800 border-amber-200', icon: <Loader2 size={11} className="animate-spin" aria-hidden="true" />, label: 'Processing' },
    DONE:       { color: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <CheckCircle2 size={11} aria-hidden="true" />, label: 'Extracted' },
    NEEDS_REVIEW: { color: 'bg-amber-50 text-amber-800 border-amber-200', icon: <AlertCircle size={11} aria-hidden="true" />, label: 'Needs Review' },
    ACCEPTED:   { color: 'bg-neutral-100 text-neutral-800 border-neutral-300', icon: <CheckCircle2 size={11} aria-hidden="true" />, label: 'Approved & Synced' },
    FAILED:     { color: 'bg-red-50 text-red-700 border-red-200', icon: <AlertCircle size={11} aria-hidden="true" />, label: 'OCR Failed' },
  }[status] || { color: 'bg-neutral-100 text-neutral-600 border-neutral-200', icon: <Clock size={11} aria-hidden="true" />, label: status };

  return (
    <span className={`erp-badge ${cfg.color}`}>
      {cfg.icon}{cfg.label}
    </span>
  );
};

const AdjStatusBadge = ({ status }) => {
  if (!status || status === 'NONE') return null;
  const s = String(status).toUpperCase();
  const cls =
    s === 'SENT'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : 'bg-neutral-100 text-neutral-700 border-neutral-200';
  return (
    <span className={`erp-badge ${cls}`}>
      <ChevronRight size={11} aria-hidden="true" />Adjustment {status}
    </span>
  );
};

// ── Upload Zone ───────────────────────────────────────────────────────────────
const UploadZone = ({ onUploaded }) => {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef();

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/upload`, { 
        method: 'POST', 
        body: formData,
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Upload failed');
      const record = await res.json();
      toast.info('Document uploaded successfully. Data extraction in progress.');
      onUploaded(record);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <label className="flex flex-col items-center justify-center gap-3.5 p-6 md:p-8 border-2 border-dashed border-neutral-300 hover:border-neutral-400 rounded-2xl bg-white hover:bg-neutral-50/70 cursor-pointer transition-all group">
      <input ref={inputRef} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png" onChange={handleFile} disabled={uploading} />
      <div className="w-12 h-12 bg-neutral-100 group-hover:bg-neutral-200 rounded-xl flex items-center justify-center text-neutral-700 transition-all">
        {uploading ? <Loader2 size={22} className="animate-spin" /> : <Upload size={22} />}
      </div>
      <div className="text-center">
        <p className="text-sm font-black text-neutral-900 uppercase tracking-wide">
          {uploading ? 'Uploading & extracting data…' : 'Upload Supplier Invoice'}
        </p>
        <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mt-1">
          PDF · JPG · PNG — Automated OCR Extraction
        </p>
      </div>
    </label>
  );
};

// ── Upload / Create Draft PO Zone (Two Methods: OCR Upload & Manual Search/Select) ──
const UploadDraftPOZone = ({ onUploaded, onOpenManual, onOpenImmediate, ocrEnabled = false }) => {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef();

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/purchase-orders/upload-draft`, { 
        method: 'POST', 
        body: formData,
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.detail || 'Upload failed');
      }
      const draftRecord = await res.json();
      toast.success('Draft document digitized and matched with ERP catalog.');
      onUploaded(draftRecord);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* Section 1: Warehouse PO Draft (connected to product catalog & inventory analytics) */}
      <div className="erp-panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <p className="text-xs font-bold text-neutral-900 uppercase tracking-wider">
              Warehouse PO Draft
            </p>
            <p className="text-xs text-neutral-500 mt-0.5">
              For regular warehouse stock replenishment · Connected to ERP product catalog &amp; stock analytics
            </p>
          </div>
          <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
            Warehouse Stock
          </span>
        </div>

        {!ocrEnabled ? (
          <button
            type="button"
            onClick={onOpenManual}
            className="w-full flex flex-col sm:flex-row items-center justify-center gap-4 p-5 border border-dashed border-neutral-300 hover:border-neutral-900 rounded-xl bg-neutral-50/50 hover:bg-neutral-50 cursor-pointer transition-colors group text-center sm:text-left kth-focus-ring"
          >
            <div className="w-11 h-11 bg-white border border-neutral-200 group-hover:bg-neutral-900 group-hover:border-neutral-900 rounded-lg flex items-center justify-center text-neutral-700 group-hover:text-white transition-colors shrink-0">
              <FilePlus size={20} aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                <p className="text-sm font-bold text-neutral-900 tracking-tight">
                  Create Warehouse PO Draft (Manual Search &amp; Select)
                </p>
                <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
                  Direct ERP
                </span>
              </div>
              <p className="text-xs text-neutral-500 mt-1">
                Select Supplier, pick item codes from ERP catalog · Auto-fills Last Cost, Selling Price &amp; Cross-Branch Stock
              </p>
            </div>
          </button>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Method 1: OCR Upload */}
            <label className="flex flex-col items-center justify-center gap-2.5 p-5 border border-dashed border-neutral-300 hover:border-neutral-900 rounded-xl bg-neutral-50/50 hover:bg-neutral-50 cursor-pointer transition-colors group">
              <input ref={inputRef} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png" onChange={handleFile} disabled={uploading} />
              <div className="w-11 h-11 bg-white border border-neutral-200 group-hover:bg-neutral-900 group-hover:border-neutral-900 rounded-lg flex items-center justify-center text-neutral-700 group-hover:text-white transition-colors">
                {uploading ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
              </div>
              <div className="text-center">
                <p className="text-xs font-bold text-neutral-900 uppercase tracking-wide">
                  {uploading ? 'Digitizing & Matching Items…' : 'Method 1: Digitize Draft PO (OCR)'}
                </p>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Upload handwritten/printed PO · Auto-matches ERP item codes
                </p>
              </div>
            </label>

            {/* Method 2: Manual Search & Select */}
            <button
              type="button"
              onClick={onOpenManual}
              className="flex flex-col items-center justify-center gap-2.5 p-5 border border-dashed border-neutral-300 hover:border-neutral-900 rounded-xl bg-neutral-50/50 hover:bg-neutral-50 cursor-pointer transition-colors group text-center kth-focus-ring"
            >
              <div className="w-11 h-11 bg-white border border-neutral-200 group-hover:bg-neutral-900 group-hover:border-neutral-900 rounded-lg flex items-center justify-center text-neutral-700 group-hover:text-white transition-colors">
                <FilePlus size={20} aria-hidden="true" />
              </div>
              <div>
                <p className="text-xs font-bold text-neutral-900 uppercase tracking-wide">
                  Method 2: Manual Filling (Search &amp; Select)
                </p>
                <p className="text-[11px] text-neutral-500 mt-1">
                  Search Supplier &amp; Item Code/Description · Auto-fills Last Cost &amp; Analytics
                </p>
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Section 2: Immediate Sales PO Draft (separate section, zero product DB connection) */}
      <div className="erp-panel border-l-[3px] border-l-neutral-900 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <p className="text-xs font-bold text-neutral-900 uppercase tracking-wider">
              Immediate Sales PO Draft
            </p>
            <p className="text-xs text-neutral-500 mt-0.5">
              For direct customer/vehicle sales · Enter Manager No, Vehicle No, Item Name, Part No &amp; Model directly without product DB or ledger sync
            </p>
          </div>
          <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
            PO Creation Only
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenImmediate}
          className="w-full flex flex-col sm:flex-row items-center justify-center gap-4 p-5 border border-dashed border-neutral-300 hover:border-neutral-900 rounded-xl bg-neutral-50/50 hover:bg-neutral-50 cursor-pointer transition-colors group text-center sm:text-left kth-focus-ring"
        >
          <div className="w-11 h-11 bg-white border border-neutral-200 group-hover:bg-neutral-900 group-hover:border-neutral-900 rounded-lg flex items-center justify-center text-neutral-700 group-hover:text-white transition-colors shrink-0">
            <Truck size={20} aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
              <p className="text-sm font-bold text-neutral-900 tracking-tight">
                Create Immediate Sales PO Draft
              </p>
              <span className="erp-badge bg-neutral-100 text-neutral-700 border-neutral-200">
                No Item Ledger
              </span>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              Code: Manager No, Vehicle No, Item Name · Desc: Item, Part Number, Vehicle Model, Date · Calls only PO creation
            </p>
          </div>
        </button>
      </div>
    </div>
  );
};

// ── Invoice List ──────────────────────────────────────────────────────────────
const InvoiceList = ({ invoices, onSettings, onDelete }) => {
  const safeInvoices = Array.isArray(invoices) ? invoices : [];

  if (safeInvoices.length === 0) return (
    <div className="p-12 text-center flex flex-col items-center gap-3">
      <div className="w-12 h-12 bg-neutral-100 border border-neutral-200 rounded-xl flex items-center justify-center text-neutral-400">
        <Cpu size={22} aria-hidden="true" />
      </div>
      <div>
        <p className="text-neutral-900 font-bold text-sm">No Supplier Invoices Yet</p>
        <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
          Upload a supplier invoice above. Line items and totals will be extracted automatically via OCR.
        </p>
      </div>
    </div>
  );

  return (
    <div className="overflow-x-auto w-full">
      <table className="w-full text-left min-w-[800px]">
        <thead className="bg-neutral-50 border-b border-neutral-100">
        <tr>
          {[
            { label: 'Invoice / Supplier', className: '' },
            { label: 'PO Number', className: '' },
            { label: 'Grand Total', className: 'text-right' },
            { label: 'OCR Status', className: '' },
            { label: 'Adjustment', className: '' },
            { label: 'Actions', className: 'text-right' },
          ].map(({ label, className }) => (
            <th key={label} className={`px-7 py-5 font-black text-neutral-400 uppercase tracking-wider text-[10px] ${className}`}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-50">
        {safeInvoices.map((inv, i) => {
          const ocr = inv.ocr_data;
          return (
            <tr
              key={inv.id}
              className="hover:bg-neutral-50/60 transition-colors"
            >
              {/* Invoice / Supplier */}
              <td className="px-7 py-5">
                <p className="font-black text-neutral-900 text-sm tracking-tight">
                  {ocr?.invoice_number ? (
                    <span className="flex items-center gap-1.5 flex-wrap">
                      <span>{ocr.invoice_number}</span>
                      {inv.erp_supplier_invoice_data?.supplier_invoice_number && (
                        <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200" title="System Supplier Invoice ID">
                          {inv.erp_supplier_invoice_data.supplier_invoice_number}
                        </span>
                      )}
                    </span>
                  ) : inv.ocr_status === 'PROCESSING' ? (
                    <span className="text-blue-500 font-bold text-xs flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Extracting Data...</span>
                  ) : inv.ocr_status === 'FAILED' ? (
                    <span className="text-red-500 font-bold text-xs flex items-center gap-1.5"><AlertCircle size={12} /> Extraction Failed</span>
                  ) : (
                    <span className="text-neutral-300 font-bold text-xs">—</span>
                  )}
                </p>
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-wider mt-0.5">
                  {ocr?.supplier || <span className="font-mono text-neutral-300 truncate max-w-[150px] inline-block align-bottom">{inv.invoice_file}</span>}
                </p>
                <p className="text-[9px] text-neutral-300 font-bold mt-0.5">
                  {new Date(inv.uploaded_at).toLocaleString()}
                </p>
              </td>

              {/* PO Number */}
              <td className="px-7 py-5">
                {ocr?.po_number ? (
                  <div className="flex flex-col gap-1 items-start">
                    <span className="text-xs font-black text-blue-600 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-100">
                      {ocr.po_number}
                    </span>
                    {inv.grn_data?.grn_number && (
                      <span className="text-[10px] font-mono font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200" title="Real ERP GRN Number">
                        {inv.grn_data.grn_number}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-[10px] font-bold text-neutral-300 uppercase">
                    {inv.ocr_status === 'PROCESSING' ? <span className="flex items-center gap-1 text-neutral-300"><Loader2 size={10} className="animate-spin" /> Pending</span> : '—'}
                  </span>
                )}
              </td>

              {/* Grand Total */}
              <td className="px-7 py-5 text-right">
                {ocr?.grand_total != null ? (
                  <span className="font-black text-neutral-900 text-sm tabular-nums">
                    {ocr.currency || 'LKR'} {Number(ocr.grand_total).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                ) : (
                  <span className="text-neutral-300 font-bold text-xs flex justify-end">
                    {inv.ocr_status === 'PROCESSING' ? <div className="h-4 w-16 bg-neutral-100 animate-pulse rounded"></div> : '—'}
                  </span>
                )}
              </td>

              {/* OCR Status */}
              <td className="px-7 py-5">
                <OcrStatusBadge status={inv.ocr_status} />
              </td>

              {/* Adjustment */}
              <td className="px-7 py-5">
                <AdjStatusBadge status={inv.adjustment_status} />
              </td>

              {/* Actions */}
              <td className="px-7 py-5">
                {(() => {
                  const isSyncedOrPaid = Boolean(
                    inv.grn_data?.grn_number ||
                    inv.erp_supplier_invoice_data?.supplier_invoice_number ||
                    String(inv.adjustment_status || '').toUpperCase() === 'SENT' ||
                    ['PAID', 'COMPLETED'].includes(String(inv.payment_status || inv.status || '').toUpperCase())
                  );
                  return (
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => onSettings(inv)}
                        disabled={inv.ocr_status === 'PROCESSING'}
                        className="p-2.5 hover:bg-blue-50 text-neutral-400 hover:text-blue-600 disabled:opacity-30 rounded-xl transition-all"
                        title="View Details & ERP Sync"
                      >
                        <Settings size={17} />
                      </button>
                      {!isSyncedOrPaid && (
                        <button
                          onClick={() => onDelete(inv.id)}
                          className="p-2.5 hover:bg-red-50 text-neutral-400 hover:text-red-500 rounded-xl transition-all"
                          title="Delete"
                        >
                          <Trash2 size={17} />
                        </button>
                      )}
                    </div>
                  );
                })()}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
};

// ── Draft PO List ─────────────────────────────────────────────────────────────
const DraftPOList = ({ drafts, onReview, onDelete, ocrEnabled = false }) => {
  const safeDrafts = Array.isArray(drafts) ? drafts : [];

  if (safeDrafts.length === 0) return (
    <div className="p-12 text-center flex flex-col items-center gap-3">
      <div className="w-12 h-12 bg-neutral-100 border border-neutral-200 rounded-xl flex items-center justify-center text-neutral-400">
        <FilePlus size={22} aria-hidden="true" />
      </div>
      <div>
        <p className="text-neutral-900 font-bold text-sm">No Draft Purchase Orders Yet</p>
        <p className="text-xs text-neutral-500 mt-1 max-w-xs leading-relaxed">
          {ocrEnabled
            ? 'Upload a Draft PO image or use Manual Filling above to create a Purchase Order.'
            : 'Use Manual Filling above to create a Purchase Order.'}
        </p>
      </div>
    </div>
  );

  return (
    <div className="overflow-x-auto w-full">
      <table className="w-full text-left min-w-[600px]">
        <thead className="bg-neutral-50 border-b border-neutral-100">
        <tr>
          {['Draft Info', 'Date', 'Items', 'Status', 'Actions'].map((label, i) => (
            <th key={label} className={`px-7 py-5 font-black text-neutral-400 uppercase tracking-wider text-[10px] ${i === 4 ? 'text-right' : ''}`}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-50">
        {safeDrafts.map((d, i) => {
          const poMode = d.po_data?.po_type || d.po_data?.mode;
          const isImmediate = poMode === 'IMMEDIATE_SALES';
          const isManual = poMode === 'MANUAL';
          const firstItem = Array.isArray(d.po_data?.items) && d.po_data.items.length > 0 ? d.po_data.items[0] : null;
          const immediateSubtitle = isImmediate && firstItem
            ? [firstItem.manager_number, firstItem.vehicle_number].filter(Boolean).join(' / ')
            : '';
          return (
          <tr
            key={d.id}
            className="hover:bg-neutral-50/60 transition-colors"
          >
            <td className="px-7 py-5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-black text-neutral-900 text-sm tracking-tight">
                  {d.supplier || 'Draft Purchase Order'}
                </p>
                <span className={`erp-badge ${
                  isImmediate
                    ? 'bg-neutral-900 text-white border-neutral-900'
                    : isManual
                      ? 'bg-neutral-100 text-neutral-800 border-neutral-300'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}>
                  {isImmediate ? 'Immediate Sales' : isManual ? 'Warehouse (Manual)' : 'Warehouse (OCR)'}
                </span>
                {(d.branch || d.po_data?.branch) && (
                  <span className="px-2 py-0.5 text-[9px] font-black uppercase tracking-widest rounded-md bg-neutral-100 text-neutral-600">
                    {d.branch || d.po_data?.branch}
                  </span>
                )}
              </div>
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mt-0.5">
                {d.official_po_number ? `Official PO: ${d.official_po_number}` : `Draft ID: ${d.id.slice(0, 8)}`}
                {immediateSubtitle ? ` · ${immediateSubtitle}` : ''}
                {d.po_data?.synced_sbu ? ` · SBU: ${d.po_data.synced_sbu}` : ''}
              </p>
            </td>
            <td className="px-7 py-5 text-sm font-bold text-neutral-700">
              {d.date || (d.uploaded_at ? new Date(d.uploaded_at).toLocaleDateString() : '—')}
            </td>
            <td className="px-7 py-5">
              <p className="text-xs font-bold text-neutral-800">{d.po_data?.items?.length || 0} items</p>
              {!isImmediate && d.new_items?.length > 0 && (
                <p className="text-[10px] font-black text-amber-600 mt-1 uppercase tracking-wider">{d.new_items.length} new in ERP</p>
              )}
            </td>
            <td className="px-7 py-5">
              {d.status === 'APPROVED' ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-1 bg-green-100 text-green-700 text-[10px] font-black uppercase tracking-wider rounded-lg">
                  <CheckCircle2 size={12}/> Approved ({d.official_po_number})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2 py-1 bg-amber-100 text-amber-700 text-[10px] font-black uppercase tracking-wider rounded-lg">
                  <Clock size={12}/> Pending Review
                </span>
              )}
            </td>
            <td className="px-7 py-5 text-right">
              <div className="inline-flex items-center gap-2">
                <button
                  onClick={() => onReview(d)}
                  className="px-4 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest transition-colors"
                >
                  {d.status === 'APPROVED' ? 'View' : 'Review'}
                </button>
                {onDelete && (
                  <button
                    onClick={() => onDelete(d.id)}
                    className="p-2 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors"
                    title="Delete Draft PO"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </td>
          </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
};

// ── Main Page ─────────────────────────────────────────────────────────────────
const SupplierInvoiceProcessing = () => {
  const [activeTab, setActiveTab] = useState('invoices');
  const [invoices, setInvoices] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [settingsInvoice, setSettingsInvoice] = useState(null);
  const [reviewDraft, setReviewDraft] = useState(null);
  const [isManualDraftOpen, setIsManualDraftOpen] = useState(false);
  const [reviewImmediateDraft, setReviewImmediateDraft] = useState(null);
  const [isImmediateDraftOpen, setIsImmediateDraftOpen] = useState(false);
  const [poUpdatesRefreshKey, setPoUpdatesRefreshKey] = useState(0);
  const [poUpdatesCount, setPoUpdatesCount] = useState(null);
  const [paymentAnalyticsContext, setPaymentAnalyticsContext] = useState(null);

  const handleOpenPaymentAnalytics = (ctx) => {
    setPaymentAnalyticsContext(ctx);
    setActiveTab('analysis');
  };

  // ERP Environment Mode & Legacy Spareparts SBU state
  const [erpMode, setErpMode] = useState({
    mode: 'TEST',
    production_mode: false,
    use_legacy_spareparts: true,
    effective_write_sbu: 'test_spareparts',
    effective_read_sbu: 'legacy_old_spareparts',
  });

  // PO Creation OCR toggle & Strict Qty Limit Policy (controlled by Admin Panel System Controls)
  const [ocrPoEnabled, setOcrPoEnabled] = useState(false);
  const [strictQtyLimitPolicy, setStrictQtyLimitPolicy] = useState(true);

  const fetchSystemSettings = async () => {
    try {
      const res = await fetch('/api/system-settings');
      if (res.ok) {
        const data = await res.json();
        setOcrPoEnabled(!!data?.po_creation_ocr_enabled);
        setStrictQtyLimitPolicy(data?.po_strict_qty_limit !== false);
      }
    } catch (e) {
      console.error('Failed to fetch system settings:', e);
    }
  };

  const fetchErpMode = async () => {
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
      const res = await fetch(`${API}/v2/erp/mode`, { headers });
      if (res.ok) {
        const data = await res.json();
        setErpMode(data);
      }
    } catch (e) {
      console.error('Failed to fetch ERP mode:', e);
    }
  };

  const fetchAll = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('token');
      const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
      const [invRes, draftRes] = await Promise.all([
        fetch(`${API}/v2/supplier-invoices`, { headers }),
        fetch(`${API}/v2/purchase-orders/drafts`, { headers })
      ]);

      const [invPayload, draftPayload] = await Promise.all([
        invRes.json(),
        draftRes.json(),
      ]);

      if (!invRes.ok) {
        throw new Error(invPayload?.detail || 'Failed to fetch supplier invoices');
      }
      if (!draftRes.ok) {
        throw new Error(draftPayload?.detail || 'Failed to fetch draft POs');
      }

      setInvoices(normalizeListPayload(invPayload));
      setDrafts(normalizeListPayload(draftPayload));
    } catch (e) {
      setInvoices([]);
      setDrafts([]);
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSystemSettings();
    fetchErpMode();
    fetchAll();
  }, []);

  const handleDraftUploaded = (draftRecord) => {
    setDrafts(prev => [draftRecord, ...(Array.isArray(prev) ? prev : [])]);
    setActiveTab('drafts');
    setReviewDraft(draftRecord);
  };

  const handleDraftApproved = (updatedDraft) => {
    setDrafts(prev => {
      const list = Array.isArray(prev) ? prev : [];
      const exists = list.some(d => d.id === updatedDraft.id);
      return exists ? list.map(d => d.id === updatedDraft.id ? updatedDraft : d) : [updatedDraft, ...list];
    });
    setReviewDraft(prev => (prev && prev.id === updatedDraft.id ? updatedDraft : prev));
    setReviewImmediateDraft(prev => (prev && prev.id === updatedDraft.id ? updatedDraft : prev));
  };

  const handleManualDraftSaved = (newDraft) => {
    setDrafts(prev => {
      const list = Array.isArray(prev) ? prev : [];
      const exists = list.some(d => d.id === newDraft.id);
      return exists ? list.map(d => d.id === newDraft.id ? newDraft : d) : [newDraft, ...list];
    });
  };

  const handleReviewDraft = (draftRecord) => {
    const mode = draftRecord?.po_data?.po_type || draftRecord?.po_data?.mode;
    if (mode === 'IMMEDIATE_SALES') {
      setReviewImmediateDraft(draftRecord);
    } else {
      setReviewDraft(draftRecord);
    }
  };

  const handleDeleteDraft = async (id) => {
    if (!window.confirm('Delete this Draft Purchase Order?')) return;
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/purchase-orders/drafts/${id}`, {
        method: 'DELETE',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Failed to delete draft PO');
      setDrafts(prev => (Array.isArray(prev) ? prev.filter(d => d.id !== id) : []));
      toast.info('Draft PO deleted.');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const handleUploaded = (record) => {
    setInvoices(prev => [record, ...(Array.isArray(prev) ? prev : [])]);

    // Poll until OCR finishes if still processing
    if (record.ocr_status === 'PROCESSING') {
      const poll = setInterval(async () => {
        try {
          const token = localStorage.getItem('token');
          const res = await fetch(`${API}/v2/supplier-invoices/${record.id}`, {
            headers: token ? { 'Authorization': `Bearer ${token}` } : {}
          });
          const updated = await res.json();
          if (updated.ocr_status !== 'PROCESSING') {
            clearInterval(poll);
            setInvoices(prev => prev.map(i => i.id === updated.id ? updated : i));
            if (updated.ocr_status === 'DONE' || updated.ocr_status === 'NEEDS_REVIEW') toast.success('Data extraction completed successfully.');
          }
        } catch { clearInterval(poll); }
      }, 3000);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this supplier invoice record?')) return;
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/${id}`, {
        method: 'DELETE',
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.detail || 'Delete failed');
      }
      setInvoices(prev => (Array.isArray(prev) ? prev.filter(i => i.id !== id) : []));
      toast.info('Record deleted successfully.');
    } catch (e) {
      toast.error(e.message);
    }
  };

  // Refresh the specific invoice when the modal closes (adjustment status may have changed)
  const handleModalClose = async () => {
    if (settingsInvoice) {
      try {
        const token = localStorage.getItem('token');
        const res = await fetch(`${API}/v2/supplier-invoices/${settingsInvoice.id}`, {
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        const updated = await res.json();
        setInvoices(prev => prev.map(i => i.id === updated.id ? updated : i));
        setPoUpdatesRefreshKey(k => k + 1);
      } catch { /* silently ignore */ }
    }
    setSettingsInvoice(null);
  };

  const handleOpenInvoiceById = async (invoiceId) => {
    if (!invoiceId) return;
    const localMatch = (Array.isArray(invoices) ? invoices : []).find(
      (i) => String(i.id) === String(invoiceId)
    );
    if (localMatch) {
      setSettingsInvoice(localMatch);
      return;
    }
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/v2/supplier-invoices/${invoiceId}`, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error('Could not load linked supplier invoice');
      const inv = await res.json();
      setSettingsInvoice(inv);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const derivedUpdatedPoCount = React.useMemo(() => {
    if (poUpdatesCount !== null) return poUpdatesCount;
    const poSet = new Set();
    (Array.isArray(invoices) ? invoices : []).forEach((inv) => {
      if (Array.isArray(inv.adjustment_history) && inv.adjustment_history.length > 0) {
        const poKey = String(
          inv.adjustment_history[0]?.po_number ||
          inv.erp_po?.po_number ||
          inv.ocr_data?.po_number ||
          inv.id
        ).trim().toUpperCase();
        if (poKey) poSet.add(poKey);
      }
    });
    return poSet.size;
  }, [invoices, poUpdatesCount]);

  const username = localStorage.getItem("user") || localStorage.getItem("username") || "";
  const role = localStorage.getItem("role") || "";
  
  const getBranchName = (u) => {
    if (!u) return null;
    const lower = u.toLowerCase();
    if (lower.includes('borella')) return 'Borella';
    if (lower.includes('maradana')) return 'Maradana';
    if (lower.includes('panchikawatta') || lower.includes('panchikawaththa')) return 'Panchikawaththa';
    if (lower.includes('spareparts')) return 'Spare Parts';
    return null;
  };
  const branchName = getBranchName(username);
  const isAdmin = hasFullAccess(username, role);
  const hasPaymentAccess = canAccessPayments(username, role);

  // If a restricted role somehow has payment or analysis active, force fallback to invoices
  useEffect(() => {
    if (!hasPaymentAccess && ['payments', 'history', 'analysis'].includes(activeTab)) {
      setActiveTab('invoices');
    }
  }, [hasPaymentAccess, activeTab]);

  return (
    <div className="py-6 px-4 md:px-6 max-w-7xl mx-auto w-full">
      <ToastContainer position="top-right" />

      {/* Header */}
      <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between mb-6 gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl md:text-2xl font-extrabold text-neutral-900 tracking-tight uppercase leading-none">
              Supplier Invoices
            </h2>
            {branchName && !isAdmin && (
              <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
                {branchName} Branch
              </span>
            )}
            {isAdmin && (
              <span className="erp-badge bg-neutral-900 text-white border-neutral-900">
                HQ Admin
              </span>
            )}
          </div>
          <p className="text-xs font-medium text-neutral-500 mt-1.5">
            OCR Extraction · ERP PO Sync · Partial Delivery Adjustment · Creditor Payments
          </p>
        </div>

        {/* ERP Environment Mode & Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-[11px] font-semibold uppercase tracking-wide ${
              erpMode.production_mode
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}
            title="Changed by the superadmin in Admin Panel → System Controls"
          >
            <span className={`w-2 h-2 rounded-full ${erpMode.production_mode ? 'bg-[#ee1c24]' : 'bg-emerald-600'}`} />
            <span>
              ERP: {erpMode.production_mode ? `PRODUCTION (${erpMode.effective_write_sbu})` : 'TEST (test_spareparts)'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              fetchErpMode();
              fetchAll();
              setPoUpdatesRefreshKey(k => k + 1);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-neutral-300 hover:bg-neutral-50 text-neutral-700 hover:text-neutral-900 rounded-lg font-semibold text-xs transition-colors kth-focus-ring"
          >
            <RefreshCw size={13} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* Unified KTH Enterprise Tab Bar */}
      <div
        role="tablist"
        aria-label="Supplier invoice processing sections"
        className="flex items-center gap-1 border-b border-neutral-200 mb-6 w-full overflow-x-auto scrollbar-hide"
      >
        {[
          { id: 'invoices', label: 'Supplier Invoices', show: true },
          { id: 'drafts', label: 'Draft PO', show: true },
          { id: 'po_updates', label: 'PO Updates', count: derivedUpdatedPoCount, show: true },
          { id: 'payments', label: 'Supplier Payments', show: hasPaymentAccess },
          { id: 'history', label: 'Payment History', show: hasPaymentAccess },
          { id: 'analysis', label: 'Item Analytics', show: hasPaymentAccess },
        ]
          .filter((t) => t.show)
          .map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  if (tab.id === 'analysis') setPaymentAnalyticsContext(null);
                  setActiveTab(tab.id);
                }}
                className={`relative px-4 py-2.5 text-xs font-bold tracking-wide transition-colors whitespace-nowrap inline-flex items-center gap-2 border-b-2 -mb-px kth-focus-ring ${
                  active
                    ? 'border-[#ee1c24] text-neutral-900'
                    : 'border-transparent text-neutral-500 hover:text-neutral-900 hover:border-neutral-300'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold leading-none tabular-nums ${
                      active
                        ? 'bg-neutral-900 text-white'
                        : 'bg-neutral-200 text-neutral-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
      </div>

      {/* Upload Zone */}
      {(activeTab === 'invoices' || activeTab === 'drafts') && (
        <div className="mb-5">
          {activeTab === 'invoices' ? (
            <UploadZone onUploaded={handleUploaded} />
          ) : (
            <UploadDraftPOZone
              onUploaded={handleDraftUploaded}
              onOpenManual={() => setIsManualDraftOpen(true)}
              onOpenImmediate={() => setIsImmediateDraftOpen(true)}
              ocrEnabled={ocrPoEnabled}
            />
          )}
        </div>
      )}

      {/* Persistent SupplierPayments mount so switching to Item Analytics & back preserves supplier/cheque state */}
      {hasPaymentAccess && (
        <div className={activeTab === 'payments' ? 'block' : 'hidden'}>
          <SupplierPayments onOpenPaymentAnalytics={handleOpenPaymentAnalytics} />
        </div>
      )}

      {/* Table Area */}
      {activeTab === 'payments' && hasPaymentAccess ? null : activeTab === 'po_updates' ? (
        <UpdatedPOsPanel
          isAdmin={isAdmin}
          onOpenInvoice={handleOpenInvoiceById}
          onLoadedCount={setPoUpdatesCount}
          refreshKey={poUpdatesRefreshKey}
        />
      ) : activeTab === 'history' && hasPaymentAccess ? (
        <PaymentHistory />
      ) : activeTab === 'analysis' && hasPaymentAccess ? (
        <SystemItemAnalysisView
          isAdmin={isAdmin}
          focusContext={paymentAnalyticsContext}
          onBackToPayments={() => setActiveTab('payments')}
          onGoToPayments={() => setActiveTab('payments')}
          onClearContext={() => setPaymentAnalyticsContext(null)}
        />
      ) : (
        <div className="erp-panel overflow-hidden">
          {loading ? (
            <div className="divide-y divide-neutral-200" role="status" aria-label="Loading records">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className="px-6 py-4 grid grid-cols-6 gap-4 items-center">
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-28 bg-neutral-100 rounded" />
                    <div className="h-3 w-20 bg-neutral-100 rounded" />
                  </div>
                  <div className="h-5 w-20 bg-neutral-100 rounded-md" />
                  <div className="h-4 w-24 bg-neutral-100 rounded ml-auto" />
                  <div className="h-5 w-20 bg-neutral-100 rounded-md" />
                  <div className="h-5 w-24 bg-neutral-100 rounded-md" />
                  <div className="h-7 w-16 bg-neutral-100 rounded-lg ml-auto" />
                </div>
              ))}
              <span className="sr-only">Loading records…</span>
            </div>
          ) : (
            activeTab === 'invoices' ? (
              <InvoiceList
                invoices={invoices}
                onSettings={setSettingsInvoice}
                onDelete={handleDelete}
              />
            ) : (
              <DraftPOList 
                drafts={drafts}
                onReview={handleReviewDraft}
                onDelete={handleDeleteDraft}
                ocrEnabled={ocrPoEnabled}
              />
            )
          )}
        </div>
      )}

      {/* Lazy-loaded heavy review & approval modals with Suspense boundary */}
      <React.Suspense fallback={
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm">
          <div className="flex items-center gap-2 bg-white px-4 py-3 rounded-xl shadow-lg border border-neutral-200">
            <Loader2 className="animate-spin text-neutral-600" size={18} />
            <span className="text-sm font-semibold text-neutral-700">Loading component...</span>
          </div>
        </div>
      }>
        {settingsInvoice && (
          <SupplierInvoiceV2Modal
            isOpen={!!settingsInvoice}
            onClose={handleModalClose}
            invoice={settingsInvoice}
            onUpdateInvoice={(updated) => {
              setSettingsInvoice(updated);
              setInvoices(prev => prev.map(i => i.id === updated.id ? updated : i));
            }}
          />
        )}

        {(!!reviewDraft || isManualDraftOpen) && (
          <DraftPOReviewModal
            isOpen={!!reviewDraft || isManualDraftOpen}
            onClose={() => {
              setReviewDraft(null);
              setIsManualDraftOpen(false);
            }}
            draft={reviewDraft}
            isManualCreate={isManualDraftOpen}
            onApproved={handleDraftApproved}
            onSaved={handleManualDraftSaved}
            strictQtyLimitPolicy={strictQtyLimitPolicy}
          />
        )}

        {(!!reviewImmediateDraft || isImmediateDraftOpen) && (
          <ImmediateSalesPOModal
            isOpen={!!reviewImmediateDraft || isImmediateDraftOpen}
            onClose={() => {
              setReviewImmediateDraft(null);
              setIsImmediateDraftOpen(false);
            }}
            draft={reviewImmediateDraft}
            isCreateMode={isImmediateDraftOpen && !reviewImmediateDraft}
            onApproved={handleDraftApproved}
            onSaved={handleManualDraftSaved}
          />
        )}
      </React.Suspense>
    </div>
  );
};

export default SupplierInvoiceProcessing;
