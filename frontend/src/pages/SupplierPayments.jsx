import React, { useState, useEffect, useMemo } from 'react';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import {
  Loader2, RefreshCw, CreditCard, CheckCircle2, AlertCircle, Building2, User,
  Phone, Mail, Landmark, Hash, FileText, BarChart2,
  ShieldCheck, AlertTriangle, ArrowUpRight, ArrowDownRight, ArrowRight, X
} from 'lucide-react';
import { hasFullAccess, canAccessPayments } from '../utils/permissions';
import InvoiceItemAnalyticsDrawer from '../components/InvoiceItemAnalyticsDrawer';
import PaymentSuccessDocumentModal from '../components/PaymentSuccessDocumentModal';

const API = '/api';
const fmt = (v) => new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2 }).format(Number(v) || 0);

const REQUIRED_SUPPLIER_FIELDS = [
  { key: 'supplier_name', label: 'Supplier Name' },
  { key: 'supplier_address', label: 'Supplier Address' },
  { key: 'contact_person', label: 'Contact Person' },
  { key: 'contact_number', label: 'Contact Number' },
  { key: 'email', label: 'Email' },
  { key: 'bank_name', label: 'Supplier Bank Name' },
  { key: 'bank_account_number', label: 'Supplier Bank Account No.' },
];

const InputField = ({ label, value, onChange, readOnly = false, placeholder = '', type = 'text', icon: Icon }) => (
  <div>
    <label className="block text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5 flex items-center gap-1">
      {Icon && <Icon size={11} />}{label}
    </label>
    <input
      type={type}
      value={value || ''}
      onChange={onChange}
      readOnly={readOnly}
      placeholder={placeholder || label}
      className={`w-full px-4 py-2.5 border rounded-xl text-sm font-bold text-neutral-900 focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none transition-colors ${
        readOnly
          ? 'bg-neutral-100 border-neutral-200 text-neutral-500 cursor-default'
          : 'bg-white border-neutral-200 hover:border-neutral-300'
      }`}
    />
  </div>
);

const SupplierPayments = ({ onOpenPaymentAnalytics }) => {
  const [suppliersData, setSuppliersData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [selectedInvoices, setSelectedInvoices] = useState([]);
  const [processing, setProcessing] = useState(false);
  const [loadingSupplierDetails, setLoadingSupplierDetails] = useState(false);
  const [expandedBranch, setExpandedBranch] = useState(null);
  const [inspectingInvoice, setInspectingInvoice] = useState(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successPaymentData, setSuccessPaymentData] = useState(null);

  // Silent pre-payment risk check & handoff cache for Item Analytics tab
  const [invoiceAnalyticsMap, setInvoiceAnalyticsMap] = useState({});
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [showRiskConfirmModal, setShowRiskConfirmModal] = useState(false);
  const [pendingPaymentPayload, setPendingPaymentPayload] = useState(null);

  // Bank accounts and payment methods from ERP
  const [bankAccounts, setBankAccounts] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);

  // Per-invoice cheque numbers for multi-invoice Cheque batches (Option 3B)
  const [invoiceChequeNumbers, setInvoiceChequeNumbers] = useState({});

  // Full payment form state — all ERP-required fields
  const [form, setForm] = useState({
    // Supplier details (pre-filled from ERP, editable)
    supplier_name: '',
    supplier_address: '',
    contact_person: '',
    contact_number: '',
    email: '',
    bank_name: '',
    bank_account_number: '',
    // Payment details (user fills)
    payment_method: '',
    bank_account_code: '',
    cheque_number: '',
    narrative: '',
  });

  const role = localStorage.getItem('role') || 'branch_user';
  const username = localStorage.getItem('user') || localStorage.getItem('username') || '';
  const isAdmin = hasFullAccess(username, role);
  const hasAccess = canAccessPayments(username, role);
  const token = localStorage.getItem('token');
  const headers = token ? { 'Authorization': `Bearer ${token}` } : {};

  // ── Fetch bank accounts and payment methods on mount ────────────────────────
  useEffect(() => {
    if (!hasAccess) return;
    fetch(`${API}/v2/payment-meta`, { headers })
      .then(r => r.json())
      .then(data => {
        setBankAccounts(data.bank_accounts || []);
        const methods = data.payment_methods || [];
        setPaymentMethods(methods);
        setForm(prev => ({
          ...prev,
          payment_method: methods[1] || methods[0] || '',  // default to Cheque
          bank_account_code: (data.bank_accounts?.[1] || data.bank_accounts?.[0])?.bank_account_code || '',
        }));
      })
      .catch(e => console.error('Failed to load payment meta', e));
  }, []);

  const fetchUnpaid = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/unpaid`, { headers });
      if (!res.ok) throw new Error('Failed to fetch unpaid invoices');
      const data = await res.json();
      setSuppliersData(data);
      if (isAdmin && data.length > 0) setExpandedBranch(data[0].branch);
      setSelectedSupplier(null);
      setSelectedInvoices([]);
      setInvoiceChequeNumbers({});
      setInvoiceAnalyticsMap({});
      setShowRiskConfirmModal(false);
      setPendingPaymentPayload(null);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchUnpaid(); }, []);

  // ── When supplier selected: pre-fill supplier details & auto-load batch item analytics ──
  const handleSelectSupplier = async (sup) => {
    setSelectedSupplier(sup);
    const invIds = sup.invoices.map(i => i.id);
    setSelectedInvoices(invIds);
    setInvoiceChequeNumbers({});
    setInvoiceAnalyticsMap({});
    setShowRiskConfirmModal(false);
    setPendingPaymentPayload(null);
    setForm(prev => ({ ...prev, supplier_name: sup.supplier.name || '', cheque_number: '' }));

    setLoadingSupplierDetails(true);
    setLoadingAnalytics(invIds.length > 0);

    const supplierTask = fetch(`${API}/v2/payment-meta/supplier/${encodeURIComponent(sup.supplier.name)}`, { headers })
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setForm(prev => ({
            ...prev,
            supplier_name: data.name || sup.supplier.name,
            supplier_address: data.address || '',
            contact_person: data.contact_person || '',
            contact_number: data.contact_number || '',
            email: data.email || '',
            bank_name: data.bank_name || '',
            bank_account_number: data.bank_account_number || '',
          }));
        }
      })
      .catch(e => console.error('Failed to fetch supplier details', e))
      .finally(() => setLoadingSupplierDetails(false));

    const analyticsTask = invIds.length > 0
      ? fetch(`${API}/v2/supplier-invoices/batch-items-preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ invoice_ids: invIds }),
        })
          .then(async (res) => {
            if (res.ok) {
              const json = await res.json();
              setInvoiceAnalyticsMap(json.by_invoice || {});
            }
          })
          .catch(e => console.error('Failed to load batch pre-payment item analytics', e))
          .finally(() => setLoadingAnalytics(false))
      : Promise.resolve();

    await Promise.all([supplierTask, analyticsTask]);
  };

  const handleToggleInvoice = (id) => {
    setSelectedInvoices(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // ── Derived reference numbers from selected invoices ─────────────────────────
  const selectedInvoiceObjects = selectedSupplier?.invoices.filter(i => selectedInvoices.includes(i.id)) || [];
  const refPoNumbers = [...new Set(selectedInvoiceObjects.map(i => i.ocr_data?.po_number || i.grn_data?.po_number).filter(Boolean))].join(', ') || '—';
  const refGrnNumbers = [...new Set(selectedInvoiceObjects.map(i => i.grn_data?.grn_number).filter(Boolean))].join(', ') || '—';
  const refSiNumbers = [...new Set(selectedInvoiceObjects.map(i => i.erp_supplier_invoice_data?.supplier_invoice_number || i.ocr_data?.invoice_number).filter(Boolean))].join(', ') || '—';
  const totalAmount = selectedInvoiceObjects.reduce((sum, inv) => sum + (Number(inv.ocr_data?.grand_total) || 0), 0);

  // ── Live Batch Item Analytics computed reactively for checked invoices ───────
  const selectedBatchAnalytics = useMemo(() => {
    const rows = [];
    let loadedInvoicesCount = 0;
    let totalLastCost = 0;
    let totalInvForVar = 0;
    let totalRetailTurnover = 0;
    let totalPricedBuy = 0;
    let poAdjustedCount = 0;
    const uniqueSkus = new Set();
    const marginSqueezeItems = [];
    const priceHikeItems = [];
    const severePriceHikeItems = [];
    const overstockedItems = [];
    const criticalItems = [];

    selectedInvoiceObjects.forEach((inv) => {
      const an = invoiceAnalyticsMap[inv.id];
      if (!an) return;
      loadedInvoicesCount += 1;
      if (an.has_po_adjustments) poAdjustedCount += 1;
      const invLabel = an.system_invoice_number || an.invoice_number || inv.ocr_data?.invoice_number || '—';
      const poNo = an.po_number || inv.ocr_data?.po_number || '—';

      (an.items || []).forEach((it) => {
        const row = {
          ...it,
          _invoice: inv,
          _invoiceId: inv.id,
          _invoiceLabel: invLabel,
          _poNumber: poNo,
        };
        rows.push(row);
        if (it.item_code) uniqueSkus.add(String(it.item_code).toUpperCase());

        const qty = Number(it.invoiced_qty || 1);
        const rate = Number(it.invoiced_unit_price || 0);
        const lastCost = Number(it.last_cost || 0);
        const lastSell = Number(it.last_sell_price || 0);

        if (lastCost > 0 && rate > 0) {
          totalLastCost += lastCost * qty;
          totalInvForVar += rate * qty;
        }
        if (lastSell > 0 && rate > 0) {
          totalRetailTurnover += lastSell * qty;
          totalPricedBuy += rate * qty;
        }

        if (it.is_margin_squeezed) marginSqueezeItems.push(row);
        if (it.is_price_hike) priceHikeItems.push(row);
        if (it.is_severe_price_hike) severePriceHikeItems.push(row);
        if (it.is_overstocked) overstockedItems.push(row);
        if (it.is_margin_squeezed || it.is_severe_price_hike) criticalItems.push(row);
      });
    });

    const netVarAmt = totalLastCost > 0 ? Number((totalInvForVar - totalLastCost).toFixed(2)) : 0;
    const netVarPct = totalLastCost > 0 ? Number((((totalInvForVar - totalLastCost) / totalLastCost) * 100).toFixed(2)) : 0;
    const expectedProfit = totalRetailTurnover > 0 ? Number((totalRetailTurnover - totalPricedBuy).toFixed(2)) : 0;
    const avgMarginPct = totalRetailTurnover > 0 ? Number((((totalRetailTurnover - totalPricedBuy) / totalRetailTurnover) * 100).toFixed(2)) : 0;

    return {
      ready: loadedInvoicesCount > 0,
      loadedInvoicesCount,
      rows,
      uniqueSkusCount: uniqueSkus.size,
      netVarAmt,
      netVarPct,
      totalRetailTurnover: Number(totalRetailTurnover.toFixed(2)),
      expectedProfit,
      avgMarginPct,
      poAdjustedCount,
      marginSqueezeItems,
      priceHikeItems,
      severePriceHikeItems,
      overstockedItems,
      criticalItems,
    };
  }, [selectedInvoiceObjects, invoiceAnalyticsMap]);

  // ── Client-side validation ───────────────────────────────────────────────────
  const isChequeMethod = (form.payment_method || '').trim().toLowerCase() === 'cheque';
  const isMultiInvoiceCheque = isChequeMethod && selectedInvoiceObjects.length > 1;

  // Detect duplicate per-invoice cheque numbers in multi-invoice Cheque mode
  const multiChequeDuplicates = (() => {
    if (!isMultiInvoiceCheque) return [];
    const seen = new Set();
    const dups = new Set();
    selectedInvoiceObjects.forEach((inv) => {
      const val = (invoiceChequeNumbers[inv.id] || '').trim();
      if (val) {
        if (seen.has(val)) dups.add(val);
        seen.add(val);
      }
    });
    return [...dups];
  })();

  const handleAutoSequenceCheques = () => {
    if (selectedInvoiceObjects.length < 2) return;
    const firstId = selectedInvoiceObjects[0].id;
    const baseStr = (invoiceChequeNumbers[firstId] || form.cheque_number || '').trim();
    if (!/^\d{1,8}$/.test(baseStr)) {
      toast.info('Enter a starting numeric cheque number in the first invoice row first (e.g. 100425).');
      return;
    }
    const baseNum = parseInt(baseStr, 10);
    const padLen = baseStr.length;
    const nextMap = { ...invoiceChequeNumbers };
    selectedInvoiceObjects.forEach((inv, idx) => {
      const seq = String(baseNum + idx).padStart(padLen, '0').slice(0, 8);
      nextMap[inv.id] = seq;
    });
    setInvoiceChequeNumbers(nextMap);
    setForm(f => ({ ...f, cheque_number: nextMap[firstId] }));
  };

  const getMissingFields = () => {
    const missing = [];
    if (!form.supplier_name?.trim()) missing.push('Supplier Name');
    if (!form.supplier_address?.trim()) missing.push('Supplier Address');
    if (!form.contact_person?.trim()) missing.push('Contact Person');
    if (!form.contact_number?.trim()) missing.push('Contact Number');
    if (!form.email?.trim()) missing.push('Email');
    if (!form.bank_name?.trim()) missing.push('Supplier Bank Name');
    if (!form.bank_account_number?.trim()) missing.push('Supplier Bank Account No.');
    if (!form.payment_method?.trim()) missing.push('Payment Method');
    if (!form.bank_account_code) missing.push('Bank Account');
    if (isMultiInvoiceCheque) {
      const missingInvCheques = selectedInvoiceObjects.filter(inv => !(invoiceChequeNumbers[inv.id] || '').trim());
      if (missingInvCheques.length > 0) {
        missing.push(`Cheque Number for ${missingInvCheques.length} invoice${missingInvCheques.length > 1 ? 's' : ''}`);
      }
    } else if (isChequeMethod && !form.cheque_number?.trim()) {
      missing.push('Cheque Number');
    }
    if (!form.narrative?.trim()) missing.push('Narrative');
    return missing;
  };

  // ── Submit ───────────────────────────────────────────────────────────────────
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (selectedInvoices.length === 0) {
      toast.error('Please select at least one invoice to pay.');
      return;
    }

    const missing = getMissingFields();
    if (missing.length > 0) {
      toast.error(`Please fill in: ${missing.join(', ')}`, { autoClose: 6000 });
      return;
    }

    let invoiceChequesPayload = {};
    let topLevelCheque = (form.cheque_number || '').trim();

    if (isMultiInvoiceCheque) {
      if (multiChequeDuplicates.length > 0) {
        toast.error(`Duplicate cheque number(s): ${multiChequeDuplicates.join(', ')}. Each invoice must have a unique cheque number.`, { autoClose: 7000 });
        return;
      }
      for (const inv of selectedInvoiceObjects) {
        const cq = (invoiceChequeNumbers[inv.id] || '').trim();
        if (!/^\d{1,8}$/.test(cq)) {
          toast.error(`Invalid cheque number for invoice ${inv.erp_supplier_invoice_data?.supplier_invoice_number || inv.ocr_data?.invoice_number || inv.id}. Must be 1-8 digits.`);
          return;
        }
        invoiceChequesPayload[inv.id] = cq;
      }
      topLevelCheque = invoiceChequesPayload[selectedInvoiceObjects[0].id] || '';
    } else if (isChequeMethod || topLevelCheque) {
      if (!/^\d{1,8}$/.test(topLevelCheque)) {
        toast.error('Cheque / Reference number must be purely numeric and up to 8 digits (e.g. 100425).');
        return;
      }
      if (isChequeMethod && selectedInvoiceObjects.length === 1) {
        invoiceChequesPayload[selectedInvoiceObjects[0].id] = topLevelCheque;
      }
    }

    const payload = {
      invoice_ids: selectedInvoices,
      amount: totalAmount,
      date: new Date().toLocaleDateString('en-CA'),
      supplier_id: selectedSupplier?.supplier?.id || null,
      supplier_name: form.supplier_name,
      supplier_address: form.supplier_address,
      supplier_details: {
        contact_person: form.contact_person,
        contact_number: form.contact_number,
        email: form.email,
        bank_name: form.bank_name,
        bank_account_number: form.bank_account_number,
      },
      payment_method: form.payment_method,
      bank_account_code: Number(form.bank_account_code),
      cheque_number: topLevelCheque,
      invoice_cheque_numbers: invoiceChequesPayload,
      narrative: form.narrative,
    };

    // Soft Pre-Payment Risk Confirmation Popup when Negative Margin or >= 15% Cost Hike exists
    if (selectedBatchAnalytics.criticalItems.length > 0) {
      setPendingPaymentPayload(payload);
      setShowRiskConfirmModal(true);
      return;
    }

    await executePaymentSubmission(payload);
  };

  const executePaymentSubmission = async (payload) => {
    setShowRiskConfirmModal(false);
    setPendingPaymentPayload(null);
    setProcessing(true);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/bulk-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const result = await res.json();
      if (!res.ok) {
        if (res.status === 409) {
          fetchUnpaid();
        }
        throw new Error(result.detail || 'Payment failed');
      }

      if (result.status === 'partial') {
        const failDetail = result.failed?.[0]?.error ? ` (${result.failed[0].error})` : '';
        toast.warning(`${result.paid_count} invoice(s) paid. ${result.failed_count} failed${failDetail}`, { autoClose: 8000 });
      } else {
        toast.success(`Creditor payment submitted! ${result.paid_count} invoice(s) settled with exact cheque/ref.`);
      }
      setSuccessPaymentData(result);
      setShowSuccessModal(true);
      setForm(prev => ({ ...prev, cheque_number: '', narrative: '' }));
      setInvoiceChequeNumbers({});
      fetchUnpaid();
    } catch (e) {
      toast.error(e.message, { autoClose: 7000 });
    } finally {
      setProcessing(false);
    }
  };

  const missingFields = selectedSupplier ? getMissingFields() : [];
  const canSubmit = selectedInvoices.length > 0 && missingFields.length === 0 && multiChequeDuplicates.length === 0;

  if (!hasAccess) {
    return (
      <div className="erp-panel p-14 flex flex-col items-center justify-center text-center">
        <div className="w-12 h-12 bg-amber-50 border border-amber-200 text-amber-700 rounded-xl flex items-center justify-center mb-3">
          <ShieldCheck size={24} aria-hidden="true" />
        </div>
        <h3 className="text-sm font-bold text-neutral-900 uppercase tracking-wide">Access Restricted</h3>
        <p className="text-xs text-neutral-500 mt-1 max-w-sm">
          Supplier payments processing is restricted to accountants and system administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full">
      <ToastContainer position="top-right" />

      {loading ? (
        <div className="erp-panel p-14 flex flex-col items-center gap-3" role="status">
          <Loader2 className="animate-spin text-neutral-500" size={28} aria-hidden="true" />
          <p className="text-xs font-semibold text-neutral-500">Loading unpaid invoices...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">

          {/* ── Supplier List ─────────────────────────────────────────── */}
          <div className="erp-panel overflow-hidden lg:col-span-1">
            <div className="px-4 py-3.5 border-b border-neutral-200 bg-neutral-50 flex justify-between items-center">
              <h3 className="font-bold text-neutral-800 uppercase tracking-wider text-xs">Unpaid Suppliers</h3>
              <button
                type="button"
                aria-label="Refresh unpaid suppliers"
                onClick={fetchUnpaid}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 transition-colors rounded-lg hover:bg-neutral-200/70 kth-focus-ring"
              >
                <RefreshCw size={13} aria-hidden="true" />
              </button>
            </div>
            {suppliersData.length === 0 ? (
              <div className="p-10 text-center">
                <CheckCircle2 size={24} className="text-emerald-600 mx-auto mb-2" aria-hidden="true" />
                <p className="text-xs font-semibold text-neutral-500">No unpaid invoices</p>
              </div>
            ) : (
              <div className="divide-y divide-neutral-200">
                {isAdmin ? (
                  suppliersData.map((branchGrp, i) => (
                    <div key={i} className="flex flex-col">
                      <button
                        type="button"
                        aria-expanded={expandedBranch === branchGrp.branch}
                        onClick={() => setExpandedBranch(expandedBranch === branchGrp.branch ? null : branchGrp.branch)}
                        className="w-full text-left px-4 py-3 bg-neutral-100/80 hover:bg-neutral-100 transition-colors flex justify-between items-center kth-focus-ring"
                      >
                        <span className="font-bold text-neutral-800 uppercase tracking-wider text-xs">{branchGrp.branch || 'Unassigned'} Branch</span>
                        <span className="erp-badge bg-white text-neutral-700 border-neutral-200 tabular-nums">{branchGrp.suppliers.length} Suppliers</span>
                      </button>
                      {expandedBranch === branchGrp.branch && (
                        <div className="divide-y divide-neutral-100 border-t border-neutral-200">
                          {branchGrp.suppliers.map((sup, j) => {
                            const overdueCount = (sup.invoices || []).filter(i => i.is_overdue).length;
                            return (
                              <button
                                type="button"
                                key={j}
                                onClick={() => handleSelectSupplier(sup)}
                                className={`w-full text-left px-4 py-3.5 transition-colors pl-6 kth-focus-ring ${
                                  selectedSupplier?.supplier.id === sup.supplier.id
                                    ? 'bg-neutral-100 border-l-4 border-l-[#ee1c24]'
                                    : 'hover:bg-neutral-50 border-l-4 border-l-transparent'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-bold text-neutral-900 text-sm truncate">{sup.supplier.name}</p>
                                  {overdueCount > 0 && (
                                    <span className="erp-badge bg-red-50 text-red-700 border-red-200 shrink-0 tabular-nums">
                                      {overdueCount} Overdue
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs font-medium text-neutral-500 mt-0.5 tabular-nums">{sup.invoices.length} invoice{sup.invoices.length !== 1 ? 's' : ''} waiting</p>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  suppliersData.map((sup, i) => {
                    const overdueCount = (sup.invoices || []).filter(i => i.is_overdue).length;
                    return (
                      <button
                        type="button"
                        key={i}
                        onClick={() => handleSelectSupplier(sup)}
                        className={`w-full text-left px-4 py-3.5 transition-colors kth-focus-ring ${
                          selectedSupplier?.supplier.id === sup.supplier.id
                            ? 'bg-neutral-100 border-l-4 border-l-[#ee1c24]'
                            : 'hover:bg-neutral-50 border-l-4 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-neutral-900 text-sm truncate">{sup.supplier.name}</p>
                          {overdueCount > 0 && (
                            <span className="erp-badge bg-red-50 text-red-700 border-red-200 shrink-0 tabular-nums">
                              {overdueCount} Overdue
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-medium text-neutral-500 mt-0.5 tabular-nums">{sup.invoices.length} invoice{sup.invoices.length !== 1 ? 's' : ''} waiting</p>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* ── Right Panel ───────────────────────────────────────────── */}
          <div className="lg:col-span-2 space-y-5">
            {!selectedSupplier ? (
              <div className="erp-panel p-16 flex flex-col items-center justify-center text-center h-full">
                <CreditCard size={36} className="text-neutral-300 mb-3" aria-hidden="true" />
                <p className="text-neutral-900 font-bold text-base">Select a Supplier</p>
                <p className="text-xs text-neutral-500 mt-1 max-w-xs">
                  Choose a supplier from the left list to review unpaid invoices and submit a creditor payment.
                </p>
              </div>
            ) : (
              <>
                {/* Invoice Selection */}
                <div className="erp-panel overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex flex-wrap justify-between items-center gap-3">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="font-bold text-neutral-900 uppercase tracking-wider text-xs">
                        {selectedSupplier.supplier.name} — Invoices
                      </h3>
                      <span className="erp-badge bg-neutral-200/80 text-neutral-800 border-neutral-300 tabular-nums">
                        {selectedInvoices.length} selected
                      </span>
                    </div>

                    {onOpenPaymentAnalytics && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetIds = selectedInvoices.length > 0
                            ? selectedInvoices
                            : selectedSupplier.invoices.map(i => i.id);
                          onOpenPaymentAnalytics({
                            supplierName: selectedSupplier.supplier.name,
                            supplierId: selectedSupplier.supplier.id,
                            invoiceIds: targetIds,
                            focusedInvoiceId: null,
                            invoices: selectedSupplier.invoices,
                            preloadedMap: invoiceAnalyticsMap,
                          });
                        }}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-semibold transition-colors kth-focus-ring"
                        title="Open full Item Analytics tab pre-filtered to these invoices"
                      >
                        <BarChart2 size={14} aria-hidden="true" />
                        <span>Payment Analytics</span>
                        {selectedBatchAnalytics.criticalItems.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#ee1c24] text-white text-[10px] font-bold leading-none tabular-nums">
                            {selectedBatchAnalytics.criticalItems.length}
                          </span>
                        )}
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left min-w-[500px]">
                      <thead className="bg-neutral-50 border-b border-neutral-100">
                        <tr>
                          <th className="px-5 py-3 w-10"></th>
                          <th className="px-5 py-3 font-black text-neutral-400 uppercase tracking-wider text-[10px]">Invoice No</th>
                          <th className="px-5 py-3 font-black text-neutral-400 uppercase tracking-wider text-[10px]">PO / GRN</th>
                          <th className="px-5 py-3 font-black text-neutral-400 uppercase tracking-wider text-[10px]">Due Date & Terms</th>
                          <th className="px-5 py-3 font-black text-neutral-400 uppercase tracking-wider text-[10px] text-center">Price Drift &amp; Items</th>
                          <th className="px-5 py-3 font-black text-neutral-400 uppercase tracking-wider text-[10px] text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-50">
                        {selectedSupplier.invoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-neutral-50/50 transition-colors">
                            <td className="px-5 py-4">
                              <input type="checkbox" checked={selectedInvoices.includes(inv.id)}
                                onChange={() => handleToggleInvoice(inv.id)}
                                className="w-4 h-4 text-[#ee1c24] rounded focus:ring-[#ee1c24] cursor-pointer" />
                            </td>
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-neutral-900 text-xs">{inv.ocr_data?.invoice_number || 'N/A'}</span>
                                {inv.erp_supplier_invoice_data?.supplier_invoice_number && (
                                  <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-50 px-1 py-0.5 rounded border border-emerald-200" title="System Supplier Invoice ID">
                                    {inv.erp_supplier_invoice_data.supplier_invoice_number}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-neutral-400 font-bold mt-0.5">{new Date(inv.uploaded_at).toLocaleDateString()}</p>
                            </td>
                            <td className="px-5 py-4">
                              <p className="text-xs font-bold text-neutral-600">{inv.ocr_data?.po_number || '—'}</p>
                              <p className="text-[10px] text-neutral-400 font-bold mt-0.5">GRN: {inv.grn_data?.grn_number || '—'}</p>
                            </td>
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-neutral-800 text-xs">{inv.due_date || '—'}</span>
                                {inv.is_overdue ? (
                                  <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
                                    Overdue ({inv.days_overdue}d)
                                  </span>
                                ) : inv.due_date ? (
                                  <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    Due in {inv.days_until_due}d
                                  </span>
                                ) : null}
                              </div>
                              {inv.payment_terms && (
                                <p className="text-[9px] text-neutral-400 font-medium mt-0.5">{inv.payment_terms}</p>
                              )}
                            </td>
                            <td className="px-5 py-4 text-center">
                              {(() => {
                                const isImmediateInv = Boolean(
                                  inv.grn_data?.is_immediate_sales ||
                                  inv.grn_data?.po_type === 'IMMEDIATE_SALES' ||
                                  (inv.grn_data?.items || []).some((it) =>
                                    String(it?.item_code || it?.code || '').trim().toUpperCase().startsWith('IMM-')
                                  )
                                );
                                if (isImmediateInv) {
                                  return (
                                    <div className="flex flex-col items-center gap-1">
                                      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700 border border-neutral-300">
                                        Immediate Sale
                                      </span>
                                      <span className="text-[10px] font-medium text-neutral-400">
                                        Non-Stock · Analytics Skipped
                                      </span>
                                    </div>
                                  );
                                }
                                const an = invoiceAnalyticsMap[inv.id];
                                const drift = Number(an?.net_cost_variance_pct || 0);
                                const margin = Number(an?.avg_gross_margin_pct || 0);
                                const hasRetail = Number(an?.total_retail_turnover || 0) > 0;
                                return (
                                  <div className="flex flex-col items-center gap-1.5">
                                    {loadingAnalytics && !an ? (
                                      <span className="inline-flex items-center gap-1 text-[9px] font-bold text-neutral-400 bg-neutral-100 px-2 py-0.5 rounded-full animate-pulse">
                                        <Loader2 size={9} className="animate-spin" /> Analyzing...
                                      </span>
                                    ) : an ? (
                                      <div className="flex flex-wrap items-center justify-center gap-1">
                                        {an.has_margin_squeeze ? (
                                          <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200">
                                            Below Cost
                                          </span>
                                        ) : drift >= 10 ? (
                                          <span className="inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                                            <ArrowUpRight size={10} /> +{drift}% Hike
                                          </span>
                                        ) : drift > 0.05 ? (
                                          <span className="inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                            <ArrowUpRight size={10} /> +{drift}%
                                          </span>
                                        ) : drift < -0.05 ? (
                                          <span className="inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            <ArrowDownRight size={10} /> {drift}% Saving
                                          </span>
                                        ) : (
                                          <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                            Rate Stable
                                          </span>
                                        )}
                                        {hasRetail && !an.has_margin_squeeze && (
                                          <span className={`text-[9px] font-black px-1.5 py-0.5 rounded-full border ${
                                            margin >= 15
                                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                              : 'bg-amber-50 text-amber-700 border-amber-200'
                                          }`}>
                                            {margin}% Margin
                                          </span>
                                        )}
                                        {an.has_po_adjustments && (
                                          <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                            PO Adj
                                          </span>
                                        )}
                                      </div>
                                    ) : inv.adjustment_history?.length > 0 ? (
                                      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                        PO Adjusted
                                      </span>
                                    ) : (
                                      <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        Rate Matched
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (onOpenPaymentAnalytics) {
                                          onOpenPaymentAnalytics({
                                            supplierName: selectedSupplier.supplier.name,
                                            supplierId: selectedSupplier.supplier.id,
                                            invoiceIds: [inv.id],
                                            focusedInvoiceId: inv.id,
                                            invoices: selectedSupplier.invoices,
                                            preloadedMap: invoiceAnalyticsMap,
                                          });
                                        } else {
                                          setInspectingInvoice(inv);
                                        }
                                      }}
                                      className="px-2.5 py-1 text-neutral-700 hover:text-white bg-white hover:bg-neutral-900 border border-neutral-300 hover:border-neutral-900 rounded-md transition-colors flex items-center gap-1 text-[11px] font-semibold kth-focus-ring"
                                      title="View item analytics for this invoice in the Item Analytics tab"
                                    >
                                      <BarChart2 size={12} aria-hidden="true" />
                                      <span>Analytics{an?.items_count ? ` (${an.items_count})` : ''}</span>
                                    </button>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-5 py-4 text-right">
                              <p className="font-black text-neutral-900 text-sm tabular-nums">
                                {inv.ocr_data?.currency || 'LKR'} {fmt(inv.ocr_data?.grand_total)}
                              </p>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Payment Form */}
                <form onSubmit={handleSubmit} className="erp-panel overflow-hidden">
                  {/* Header with total */}
                  <div className="px-5 py-4 border-b border-neutral-200 bg-neutral-50 flex justify-between items-center">
                    <h3 className="font-bold text-neutral-900 uppercase tracking-wider text-xs">Payment Details</h3>
                    <div className="text-right">
                      <p className="text-[11px] text-neutral-500 font-semibold uppercase tracking-wider">Total to Pay</p>
                      <p className="font-extrabold font-mono tabular-nums text-neutral-900 text-lg">LKR {fmt(totalAmount)}</p>
                    </div>
                  </div>

                  <div className="p-5 md:p-6 space-y-6">

                    {/* Loading indicator */}
                    {loadingSupplierDetails && (
                      <div className="flex items-center gap-2 text-neutral-600 text-xs font-semibold">
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading supplier details from ERP...
                      </div>
                    )}

                    {/* ── Invoice References (read-only) ── */}
                    <div>
                      <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                        <FileText size={11} /> Invoice References (from selected invoices)
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <InputField label="PO Number(s)" value={refPoNumbers} readOnly />
                        <InputField label="GRN Number(s)" value={refGrnNumbers} readOnly />
                        <InputField label="Supplier Invoice No(s)" value={refSiNumbers} readOnly />
                      </div>
                    </div>

                    {/* ── Supplier Details ── */}
                    <div>
                      <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                        <Building2 size={11} /> Supplier Information
                        <span className="ml-1 text-red-400 font-black">(All fields required)</span>
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="md:col-span-2">
                          <InputField label="Supplier Name" icon={Building2}
                            value={form.supplier_name}
                            onChange={e => setForm(f => ({ ...f, supplier_name: e.target.value }))} />
                        </div>
                        <div className="md:col-span-2">
                          <InputField label="Supplier Address" icon={Building2}
                            value={form.supplier_address}
                            placeholder="e.g. No. 10, Main Street, Colombo"
                            onChange={e => setForm(f => ({ ...f, supplier_address: e.target.value }))} />
                        </div>
                        <InputField label="Contact Person" icon={User}
                          value={form.contact_person}
                          placeholder="e.g. Mr. Perera"
                          onChange={e => setForm(f => ({ ...f, contact_person: e.target.value }))} />
                        <InputField label="Contact Number" icon={Phone}
                          value={form.contact_number}
                          placeholder="e.g. 0712345678"
                          onChange={e => setForm(f => ({ ...f, contact_number: e.target.value }))} />
                        <div className="md:col-span-2">
                          <InputField label="Email" icon={Mail} type="email"
                            value={form.email}
                            placeholder="e.g. supplier@example.com"
                            onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                        </div>
                        <InputField label="Supplier Bank Name" icon={Landmark}
                          value={form.bank_name}
                          placeholder="e.g. ABC Bank"
                          onChange={e => setForm(f => ({ ...f, bank_name: e.target.value }))} />
                        <InputField label="Supplier Bank Account No." icon={Hash}
                          value={form.bank_account_number}
                          placeholder="e.g. 1234567890"
                          onChange={e => setForm(f => ({ ...f, bank_account_number: e.target.value }))} />
                      </div>
                    </div>

                    {/* ── Payment Details ── */}
                    <div>
                      <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-3 flex items-center gap-1.5">
                        <CreditCard size={11} /> Payment Details
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Payment Method (Button Selector Only) */}
                        <div>
                          <label className="block text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5">Payment Method</label>
                          <div className="flex flex-wrap gap-2">
                            {(paymentMethods.length > 0 ? paymentMethods : ['Cash', 'Cheque', 'Credit Card', 'Letter of Credit']).map(m => {
                              const isSelected = form.payment_method === m;
                              return (
                                <button
                                  type="button"
                                  key={m}
                                  onClick={() => setForm(f => ({ ...f, payment_method: m }))}
                                  className={`px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all border ${
                                    isSelected
                                      ? 'bg-neutral-900 text-white border-neutral-900 shadow-xs'
                                      : 'bg-neutral-100 text-neutral-600 border-neutral-200 hover:bg-neutral-200 hover:text-neutral-900'
                                  }`}
                                >
                                  {m}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {/* Bank Account */}
                        <div>
                          <label className="block text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1.5">Bank Account</label>
                          <select
                            value={form.bank_account_code}
                            onChange={e => setForm(f => ({ ...f, bank_account_code: e.target.value }))}
                            className="w-full px-4 py-2.5 bg-white border border-neutral-200 rounded-xl text-sm font-bold text-neutral-900 focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none"
                          >
                            <option value="">Select account...</option>
                            {bankAccounts.map(acc => (
                              <option key={acc.bank_account_code} value={acc.bank_account_code}>
                                {acc.bank_account_name} ({acc.bank_account_code})
                              </option>
                            ))}
                          </select>
                        </div>
                        {/* Cheque / Ref */}
                        {!isMultiInvoiceCheque ? (
                          <div>
                            <InputField
                              label={isChequeMethod ? 'Cheque Number *' : 'Reference / Voucher No. (Optional)'}
                              icon={Hash}
                              value={form.cheque_number}
                              placeholder={isChequeMethod ? 'e.g. 100425 (digits only, max 8)' : 'Auto-generated if left blank (digits only, max 8)'}
                              onChange={e => {
                                const val = e.target.value.replace(/\D/g, '').slice(0, 8);
                                setForm(f => ({ ...f, cheque_number: val }));
                              }}
                            />
                            <p className="text-[10px] text-neutral-400 font-semibold mt-1">
                              {isChequeMethod
                                ? 'Posted directly onto WebERP Creditor Payment (exact numeric 1–8 digits, never replaced with dummy)'
                                : 'Optional for non-cheque payments — auto-assigned if left blank'}
                            </p>
                          </div>
                        ) : (
                          <div className="md:col-span-2 p-4 bg-neutral-50 border border-neutral-200 rounded-xl space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-[11px] font-bold text-neutral-900 uppercase tracking-wider flex items-center gap-1.5">
                                  <Hash size={12} aria-hidden="true" /> Per-Invoice Cheque Numbers ({selectedInvoiceObjects.length} Invoices)
                                </p>
                                <p className="text-xs text-neutral-600 mt-0.5">
                                  WebERP records a unique cheque number per creditor invoice payment. Enter a distinct numeric cheque number (1–8 digits) for each invoice below.
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={handleAutoSequenceCheques}
                                className="px-3 py-1.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg text-xs font-semibold transition-colors shrink-0 kth-focus-ring"
                              >
                                Auto-Sequence (+1)
                              </button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              {selectedInvoiceObjects.map((inv, idx) => {
                                const invLabel = inv.erp_supplier_invoice_data?.supplier_invoice_number || inv.ocr_data?.invoice_number || `Invoice #${idx + 1}`;
                                const val = invoiceChequeNumbers[inv.id] || '';
                                const isDup = val && multiChequeDuplicates.includes(val);
                                return (
                                  <div key={inv.id} className={`p-3 bg-white rounded-lg border ${isDup ? 'border-red-400 bg-red-50/30' : 'border-neutral-200'}`}>
                                    <div className="flex items-center justify-between mb-1.5">
                                      <span className="text-xs font-bold text-neutral-900 truncate">{invLabel}</span>
                                      <span className="text-[11px] font-semibold font-mono text-neutral-600 tabular-nums">
                                        {inv.ocr_data?.currency || 'LKR'} {fmt(inv.ocr_data?.grand_total)}
                                      </span>
                                    </div>
                                    <input
                                      type="text"
                                      value={val}
                                      placeholder={idx === 0 ? 'Starting cheque # (e.g. 100425)' : 'Unique cheque # (digits only)'}
                                      onChange={e => {
                                        const clean = e.target.value.replace(/\D/g, '').slice(0, 8);
                                        setInvoiceChequeNumbers(prev => ({ ...prev, [inv.id]: clean }));
                                        if (idx === 0) setForm(f => ({ ...f, cheque_number: clean }));
                                      }}
                                      className={`w-full px-3 py-2 border rounded-lg text-sm font-bold font-mono text-neutral-900 focus:outline-none focus:ring-2 ${
                                        isDup
                                          ? 'border-red-400 focus:ring-red-200'
                                          : 'border-neutral-300 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24]'
                                      }`}
                                    />
                                    {isDup && (
                                      <p className="text-[11px] font-semibold text-red-700 mt-1">Duplicate cheque number in this batch</p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {/* Narrative */}
                        <div className={isMultiInvoiceCheque ? 'md:col-span-2' : ''}>
                          <InputField label="Narrative (Memo)"
                            value={form.narrative}
                            placeholder="e.g. Payment for spare parts invoice"
                            onChange={e => setForm(f => ({ ...f, narrative: e.target.value }))} />
                        </div>
                      </div>
                    </div>

                    {/* ── Validation warning ── */}
                    {(missingFields.length > 0 || multiChequeDuplicates.length > 0) && (
                      <div className="p-3 bg-amber-50 border border-amber-100 rounded-xl flex items-start gap-2">
                        <AlertCircle size={15} className="text-amber-500 shrink-0 mt-0.5" />
                        <div className="text-[11px] font-bold text-amber-700 space-y-0.5">
                          {missingFields.length > 0 && (
                            <p>Please fill in: <span className="font-black">{missingFields.join(', ')}</span></p>
                          )}
                          {multiChequeDuplicates.length > 0 && (
                            <p className="text-red-700">Duplicate cheque number(s) detected: <span className="font-black">{multiChequeDuplicates.join(', ')}</span>. Each invoice requires a unique cheque number.</p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Submit */}
                  <div className="px-5 py-4 border-t border-neutral-200 bg-neutral-50 flex flex-wrap justify-between items-center gap-3">
                    <p className="text-xs font-medium text-neutral-500 tabular-nums">
                      {selectedInvoices.length} invoice{selectedInvoices.length !== 1 ? 's' : ''} · Creditor Payment Only (GL Blocked)
                    </p>
                    <button
                      type="submit"
                      disabled={processing || !canSubmit}
                      title={!canSubmit ? (multiChequeDuplicates.length > 0 ? 'Resolve duplicate cheque numbers' : `Fill in: ${missingFields.join(', ')}`) : ''}
                      className="flex items-center gap-2 px-5 py-2.5 bg-[#ee1c24] hover:bg-[#d0141b] disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors kth-focus-ring"
                    >
                      {processing ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />}
                      {processing
                        ? 'Processing...'
                        : isMultiInvoiceCheque
                          ? 'Submit Multi-Cheque Payment'
                          : isChequeMethod
                            ? 'Submit Cheque Payment'
                            : 'Submit Bulk Payment'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* Pre-Payment Item Analytics Drawer */}
      <InvoiceItemAnalyticsDrawer
        isOpen={!!inspectingInvoice}
        onClose={() => setInspectingInvoice(null)}
        invoice={inspectingInvoice}
        initialData={inspectingInvoice ? (invoiceAnalyticsMap[inspectingInvoice.id] || null) : null}
        isSelected={inspectingInvoice ? selectedInvoices.includes(inspectingInvoice.id) : false}
        onToggleSelect={handleToggleInvoice}
      />

      {/* Soft Pre-Payment Risk Confirmation Dialog */}
      {showRiskConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="risk-confirm-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setShowRiskConfirmModal(false);
              setPendingPaymentPayload(null);
            }
          }}
        >
          <div className="bg-white rounded-xl shadow-lg border border-neutral-200 border-t-4 border-t-[#ee1c24] w-full max-w-2xl overflow-hidden">
            <div className="px-6 py-4 bg-white border-b border-neutral-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 text-[#ee1c24] flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} aria-hidden="true" />
                </div>
                <div>
                  <h3 id="risk-confirm-title" className="text-sm font-bold text-neutral-900 uppercase tracking-wide">
                    Pre-Payment Price &amp; Margin Risk Check
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5 tabular-nums">
                    {selectedBatchAnalytics.criticalItems.length} flagged item{selectedBatchAnalytics.criticalItems.length === 1 ? '' : 's'} detected in this payment batch
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close risk confirmation dialog"
                onClick={() => {
                  setShowRiskConfirmModal(false);
                  setPendingPaymentPayload(null);
                }}
                className="p-1.5 rounded-lg hover:bg-neutral-100 text-neutral-500 hover:text-neutral-900 transition-colors kth-focus-ring"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[65vh] overflow-y-auto custom-scrollbar">
              <p className="text-xs text-neutral-600 leading-relaxed">
                Before settling <strong className="text-neutral-900 font-mono tabular-nums">LKR {fmt(totalAmount)}</strong> to{' '}
                <strong className="text-neutral-900">{form.supplier_name}</strong>, review the critical pricing and margin flags below. You can inspect full item analytics or acknowledge and proceed.
              </p>

              <div className="rounded-lg border border-neutral-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="erp-th">
                    <tr>
                      <th className="px-4 py-2.5">Item &amp; Invoice</th>
                      <th className="px-3 py-2.5 text-right">Invoiced Rate</th>
                      <th className="px-3 py-2.5 text-right">Benchmark</th>
                      <th className="px-4 py-2.5 text-right">Flag</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {selectedBatchAnalytics.criticalItems.map((item, idx) => (
                      <tr key={`${item._invoiceId}-${item.item_code}-${idx}`} className="bg-red-50/30">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-bold text-neutral-900">{item.item_code}</div>
                          <div className="text-[11px] text-neutral-500 truncate max-w-[200px]">
                            {item.description} · {item._poNumber}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-neutral-900 whitespace-nowrap">
                          LKR {fmt(item.invoiced_unit_price)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-neutral-600 whitespace-nowrap">
                          {item.is_margin_squeezed
                            ? `Sell: LKR ${fmt(item.last_sell_price)}`
                            : `Last Buy: LKR ${fmt(item.last_cost)}`}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-1">
                            {item.is_margin_squeezed && (
                              <span className="erp-badge bg-red-50 text-red-700 border-red-200">
                                Negative Margin
                              </span>
                            )}
                            {item.is_severe_price_hike && (
                              <span className="erp-badge bg-amber-50 text-amber-800 border-amber-200 tabular-nums">
                                +{item.cost_var_pct}% Cost Hike
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-neutral-50 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const firstFlagged = selectedBatchAnalytics.criticalItems[0]?._invoice;
                  setShowRiskConfirmModal(false);
                  setPendingPaymentPayload(null);
                  if (onOpenPaymentAnalytics && selectedSupplier) {
                    onOpenPaymentAnalytics({
                      supplierName: selectedSupplier.supplier.name,
                      supplierId: selectedSupplier.supplier.id,
                      invoiceIds: selectedInvoices.length > 0 ? selectedInvoices : selectedSupplier.invoices.map(i => i.id),
                      focusedInvoiceId: firstFlagged?.id || null,
                      invoices: selectedSupplier.invoices,
                      preloadedMap: invoiceAnalyticsMap,
                    });
                  } else if (firstFlagged) {
                    setInspectingInvoice(firstFlagged);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-neutral-800 text-xs font-semibold transition-colors kth-focus-ring"
              >
                <BarChart2 size={14} aria-hidden="true" />
                View in Item Analytics
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowRiskConfirmModal(false);
                    setPendingPaymentPayload(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-semibold transition-colors kth-focus-ring"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => pendingPaymentPayload && executePaymentSubmission(pendingPaymentPayload)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#ee1c24] hover:bg-[#d0141b] text-white text-xs font-bold transition-colors kth-focus-ring"
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  Acknowledge &amp; Submit Payment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Post-Payment Printable Document Modal */}
      <PaymentSuccessDocumentModal
        isOpen={showSuccessModal}
        onClose={() => setShowSuccessModal(false)}
        paymentData={successPaymentData}
      />
    </div>
  );
};

export default SupplierPayments;
