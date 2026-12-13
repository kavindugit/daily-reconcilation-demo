import React, { useState, useEffect, useRef } from 'react';
import {
  X, Send, Loader2, CheckCircle2, ChevronDown, Plus, Trash2, Save,
  Building2, Calendar, Tag, Truck, ShieldOff
} from 'lucide-react';
import { toast } from 'react-toastify';

const API = '/api';

const fmt = (val) =>
  new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(val) || 0);

const getTodayStr = () => new Date().toISOString().split('T')[0];

const createEmptyImmediateRow = () => ({
  manager_number: '',
  vehicle_number: '',
  item_name: '',
  part_number: '',
  vehicle_model: '',
  ordered_qty: 1,
  unit_price: 0,
});

export const formatImmediateCode = (row) => {
  const cleanPart = (row?.part_number || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (cleanPart) {
    return `IMM-${cleanPart}`.slice(0, 20).replace(/-+$/, '');
  }
  const mgr = (row?.manager_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
  const veh = (row?.vehicle_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const parts = ['IMM', mgr, veh].filter(Boolean);
  if (parts.length > 1) {
    return parts.join('-').slice(0, 20).replace(/-+$/, '');
  }
  const itemSeg = (row?.item_name || row?.item || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
  return itemSeg ? `IMM-${itemSeg}`.slice(0, 20) : '';
};

export const formatImmediateDescription = (row, poDate = getTodayStr()) => {
  const parts = [];
  const jobRef = [
    (row?.manager_number || '').trim(),
    (row?.vehicle_number || '').trim(),
    (row?.item_name || row?.item || '').trim(),
  ]
    .filter(Boolean)
    .join(' / ');
  const partNo = (row?.part_number || '').trim();
  const model = (row?.vehicle_model || '').trim();
  const dt = (poDate || row?.item_date || getTodayStr()).trim();
  if (jobRef) parts.push(jobRef);
  if (partNo) parts.push(`Part: ${partNo}`);
  if (model) parts.push(`Model: ${model}`);
  if (dt) parts.push(dt);
  return parts.join(' | ');
};

const getUserBranchFromStorage = () => {
  const u = (localStorage.getItem('user') || localStorage.getItem('username') || '').toLowerCase();
  if (u.includes('borella')) return 'borella';
  if (u.includes('maradana')) return 'maradana';
  if (u.includes('panchikawatta') || u.includes('panchikawaththa')) return 'panchikawaththa';
  if (u.includes('spareparts')) return 'spareparts';
  return null;
};

const ImmediateSalesPOModal = ({
  isOpen,
  onClose,
  draft,
  isCreateMode = false,
  onApproved,
  onSaved,
}) => {
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState(getTodayStr());
  const [items, setItems] = useState([createEmptyImmediateRow()]);

  const [approving, setApproving] = useState(false);
  const [saving, setSaving] = useState(false);

  // Suppliers selector state (no product/item DB connections)
  const [suppliersList, setSuppliersList] = useState([]);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierDropdownOpen, setSupplierDropdownOpen] = useState(false);

  const supplierRef = useRef(null);
  const isApproved = draft?.status === 'APPROVED';
  const userBranch = getUserBranchFromStorage();

  const getAuthHeaders = () => {
    const token = localStorage.getItem('token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (supplierRef.current && !supplierRef.current.contains(e.target)) {
        setSupplierDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchSuppliers = async () => {
    try {
      const res = await fetch(`${API}/v2/suppliers`, { headers: getAuthHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data)) {
        const filtered = userBranch
          ? data.filter((s) => !s.branch || s.branch.toLowerCase() === userBranch)
          : data;
        const uniqueMap = new Map();
        (filtered.length > 0 ? filtered : data).forEach((s) => {
          if (s.name && !uniqueMap.has(s.name.toUpperCase())) {
            uniqueMap.set(s.name.toUpperCase(), s);
          }
        });
        setSuppliersList(Array.from(uniqueMap.values()));
      }
    } catch (e) {
      console.error('Failed to fetch suppliers:', e);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    fetchSuppliers();

    const today = getTodayStr();
    if (isCreateMode || !draft) {
      setSupplier('');
      setSupplierSearch('');
      setDate(today);
      setItems([createEmptyImmediateRow()]);
    } else {
      const po = draft.po_data || {};
      const supVal = draft.supplier || po.supplier || '';
      setSupplier(supVal);
      setSupplierSearch(supVal);
      setDate(draft.date || po.date || today);
      const existingRows = Array.isArray(po.items) && po.items.length > 0
        ? po.items.map((it) => ({
            manager_number: it.manager_number || '',
            vehicle_number: it.vehicle_number || '',
            item_name: it.item_name || it.item || '',
            part_number: it.part_number || '',
            vehicle_model: it.vehicle_model || '',
            ordered_qty: it.ordered_qty ?? it.qty ?? 1,
            unit_price: it.unit_price ?? it.price ?? 0,
            code: it.code || '',
            name: it.name || '',
          }))
        : [createEmptyImmediateRow()];
      setItems(existingRows);
    }
  }, [isOpen, draft, isCreateMode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filteredSuppliers = suppliersList.filter((s) =>
    (s.name || '').toLowerCase().includes((supplierSearch || '').toLowerCase())
  );

  const handleRowChange = (idx, field, value) => {
    setItems((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row))
    );
  };

  const handleAddRow = () => {
    setItems((prev) => [...prev, createEmptyImmediateRow()]);
  };

  const handleRemoveRow = (idx) => {
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const activePoDate = (date || getTodayStr()).trim();

  const validateAndBuildItems = () => {
    if (!(supplier || '').trim()) {
      toast.error('Please enter or select a Supplier.');
      return null;
    }
    if (!items || items.length === 0) {
      toast.error('Please add at least one line item.');
      return null;
    }

    const built = [];
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i];
      const mgr = (row.manager_number || '').trim();
      const veh = (row.vehicle_number || '').trim();
      const iName = (row.item_name || '').trim();
      const qty = Number(row.ordered_qty);
      const price = Number(row.unit_price || 0);

      if (!mgr || !veh || !iName) {
        toast.error(`Line #${i + 1}: Manager Number, Vehicle Number, and Item Name are required.`);
        return null;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        toast.error(`Line #${i + 1}: Quantity must be greater than 0.`);
        return null;
      }
      if (!Number.isFinite(price) || price < 0) {
        toast.error(`Line #${i + 1}: Unit price cannot be negative.`);
        return null;
      }

      const formattedRow = {
        ...row,
        manager_number: mgr,
        vehicle_number: veh,
        item_name: iName,
        item: iName,
        part_number: (row.part_number || '').trim(),
        vehicle_model: (row.vehicle_model || '').trim(),
        item_date: activePoDate,
        ordered_qty: qty,
        unit_price: price,
      };
      built.push({
        ...formattedRow,
        code: formatImmediateCode(formattedRow),
        name: formatImmediateDescription(formattedRow, activePoDate),
      });
    }
    return built;
  };

  const handleSaveDraft = async () => {
    const validItems = validateAndBuildItems();
    if (!validItems) return;

    setSaving(true);
    try {
      if (isCreateMode || !draft?.id) {
        const res = await fetch(`${API}/v2/purchase-orders/create-immediate-draft`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date: activePoDate,
            items: validItems,
            auto_approve: false,
            branch: userBranch || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to save Immediate Sales PO draft');
        toast.success('Immediate Sales PO Draft saved.');
        if (onSaved) onSaved(data);
        onClose();
      } else {
        const res = await fetch(`${API}/v2/purchase-orders/drafts/${draft.id}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date: activePoDate,
            items: validItems,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to update Immediate Sales PO draft');
        toast.success('Immediate Sales PO Draft updated.');
        if (onSaved) onSaved(data);
        onClose();
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async () => {
    const validItems = validateAndBuildItems();
    if (!validItems) return;

    setApproving(true);
    try {
      let data;
      if (isCreateMode || !draft?.id) {
        const res = await fetch(`${API}/v2/purchase-orders/create-immediate-draft`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date: activePoDate,
            items: validItems,
            auto_approve: true,
            branch: userBranch || undefined,
          }),
        });
        data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to create Immediate Sales PO in ERP');
      } else {
        const res = await fetch(`${API}/v2/purchase-orders/drafts/${draft.id}/approve`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date: activePoDate,
            items: validItems,
          }),
        });
        data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to approve Immediate Sales PO');
      }

      toast.success(
        `Immediate Sales PO Approved! Official PO #${data.official_po_number || 'Created'}`
      );
      if (onApproved) onApproved(data);
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setApproving(false);
    }
  };

  const estimatedTotal = items.reduce(
    (sum, it) => sum + (Number(it.ordered_qty) || 0) * (Number(it.unit_price) || 0),
    0
  );

  const inputBaseClass =
    'w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg text-xs font-bold text-neutral-900 placeholder:text-neutral-400 focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-500';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="immediate-po-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-neutral-900/50"
    >
      <div className="bg-white rounded-xl shadow-xl border border-neutral-200 w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        <div className="h-1 bg-[#ee1c24] shrink-0" />
        {/* Header */}
        <div className="px-6 py-4 bg-white border-b border-neutral-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-neutral-900 text-white flex items-center justify-center shrink-0">
              <Truck size={20} aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 id="immediate-po-title" className="text-base font-black text-neutral-900 tracking-tight uppercase">
                  {isCreateMode
                    ? 'New Immediate Sales Purchase Order'
                    : 'Review Immediate Sales Purchase Order'}
                </h3>
                <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
                  Immediate Sales
                </span>
                {isApproved && (
                  <span className="erp-badge bg-emerald-50 text-emerald-800 border-emerald-200">
                    <CheckCircle2 size={11} aria-hidden="true" />
                    Official PO: {draft.official_po_number}
                  </span>
                )}
              </div>
              <p className="text-xs font-medium text-neutral-500 mt-0.5">
                Direct PO Creation Only · Zero Product Catalog or Internal Item Ledger Sync
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Immediate Sales PO modal"
            className="p-2 text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 border border-transparent hover:border-neutral-200 rounded-lg transition-colors kth-focus-ring"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto bg-neutral-50 flex-1 space-y-5">
          {/* Top Header Fields + Isolation Banner */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Supplier Searchable Selector */}
            <div
              className="md:col-span-5 bg-white p-4 rounded-xl border border-neutral-200 relative"
              ref={supplierRef}
            >
              <label className="text-[10px] font-black text-neutral-500 uppercase tracking-widest flex items-center gap-1.5 mb-1.5">
                <Building2 size={12} className="text-neutral-600" aria-hidden="true" />
                Supplier *
              </label>
              <div className="relative">
                <input
                  type="text"
                  disabled={isApproved}
                  value={supplierSearch}
                  onFocus={() => !isApproved && setSupplierDropdownOpen(true)}
                  onChange={(e) => {
                    setSupplierSearch(e.target.value);
                    setSupplier(e.target.value);
                    setSupplierDropdownOpen(true);
                  }}
                  placeholder="Select or type Supplier name..."
                  className="w-full pl-3.5 pr-9 py-2 bg-white border border-neutral-300 rounded-lg text-sm font-bold text-neutral-900 focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none disabled:bg-neutral-100"
                />
                <button
                  type="button"
                  disabled={isApproved}
                  aria-label="Toggle supplier list"
                  onClick={() => setSupplierDropdownOpen((o) => !o)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-900"
                >
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
              </div>

              {supplierDropdownOpen && !isApproved && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-neutral-300 rounded-xl shadow-lg z-30 max-h-56 overflow-y-auto divide-y divide-neutral-100">
                  {filteredSuppliers.length === 0 ? (
                    <div className="p-3 text-xs font-bold text-neutral-500 text-center">
                      No matching ERP supplier — "{supplierSearch}" will be used.
                    </div>
                  ) : (
                    filteredSuppliers.map((s) => (
                      <button
                        key={`${s.id}-${s.name}`}
                        type="button"
                        onClick={() => {
                          setSupplier(s.name);
                          setSupplierSearch(s.name);
                          setSupplierDropdownOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2 hover:bg-neutral-100 transition-colors flex items-center justify-between"
                      >
                        <span className="text-xs font-bold text-neutral-900">{s.name}</span>
                        {s.branch && (
                          <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-neutral-600">
                            {s.branch}
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* PO Date */}
            <div className="md:col-span-3 bg-white p-4 rounded-xl border border-neutral-200">
              <label className="text-[10px] font-black text-neutral-500 uppercase tracking-widest flex items-center gap-1.5 mb-1.5">
                <Calendar size={12} className="text-neutral-600" aria-hidden="true" />
                PO Date (All Lines)
              </label>
              <input
                type="date"
                disabled={isApproved}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-neutral-300 rounded-lg text-sm font-bold text-neutral-900 tabular-nums focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none disabled:bg-neutral-100"
              />
            </div>

            {/* Isolation Notice Card */}
            <div className="md:col-span-4 bg-white p-4 rounded-xl border border-neutral-200 border-l-4 border-l-[#ee1c24] flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-800 flex items-center justify-center shrink-0 mt-0.5">
                <ShieldOff size={15} aria-hidden="true" />
              </div>
              <div>
                <p className="text-[10px] font-black text-neutral-900 uppercase tracking-widest">
                  Direct Immediate Sale PO
                </p>
                <p className="text-[11px] font-medium text-neutral-600 mt-0.5 leading-snug">
                  No item DB search or internal SKU creation. Only PO creation runs; invoice matching, GRN, &amp; payments follow identically.
                </p>
              </div>
            </div>
          </div>

          {/* Line Items Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-black uppercase tracking-widest text-neutral-900 flex items-center gap-1.5">
                  <Tag size={13} className="text-[#ee1c24]" aria-hidden="true" />
                  Immediate Sales Line Items ({items.length})
                </h4>
                <p className="text-[11px] font-medium text-neutral-500 mt-0.5">
                  Item Name &amp; PO Date are automatically shared across Code and Description with zero duplicate inputs.
                </p>
              </div>
              {!isApproved && (
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs uppercase tracking-wider transition-colors kth-focus-ring"
                >
                  <Plus size={14} aria-hidden="true" /> Add Line Item
                </button>
              )}
            </div>

            <div className="space-y-3.5">
              {items.map((row, idx) => {
                const previewCode = formatImmediateCode(row) || '—';
                const previewDesc = formatImmediateDescription(row, activePoDate) || '—';
                const lineTotal = (Number(row.ordered_qty) || 0) * (Number(row.unit_price) || 0);

                return (
                  <div
                    key={idx}
                    className="bg-white rounded-xl border border-neutral-200 border-l-4 border-l-neutral-900 overflow-hidden"
                  >
                    {/* Row Header Bar */}
                    <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-neutral-900 text-white text-[10px] font-black uppercase tracking-wider tabular-nums">
                          Line #{idx + 1}
                        </span>
                        <span className="text-[11px] font-mono font-bold text-neutral-900 bg-white border border-neutral-200 px-2.5 py-0.5 rounded-md">
                          Code: {previewCode}
                        </span>
                        <span className="text-[11px] font-medium text-neutral-700 bg-white border border-neutral-200 px-2.5 py-0.5 rounded-md truncate max-w-md">
                          Desc: {previewDesc}
                        </span>
                      </div>
                      {!isApproved && items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(idx)}
                          aria-label={`Remove line item ${idx + 1}`}
                          className="p-1.5 text-neutral-500 hover:text-[#ee1c24] bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 rounded-lg transition-colors kth-focus-ring"
                          title="Remove Line Item"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {/* Row Body: 3 Structured Sub-Sections */}
                    <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                      {/* Group 1: CODE + Shared Item Name */}
                      <div className="lg:col-span-5 bg-neutral-50/70 border border-neutral-200 rounded-lg p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-black text-neutral-800 uppercase tracking-widest">
                            Item Code Fields
                          </p>
                          <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-600 uppercase">
                            Mgr / Veh / Item
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase mb-1">
                              Manager Number *
                            </label>
                            <input
                              type="text"
                              disabled={isApproved}
                              value={row.manager_number}
                              onChange={(e) => handleRowChange(idx, 'manager_number', e.target.value)}
                              placeholder="e.g. MGR-104"
                              className={inputBaseClass}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase mb-1">
                              Vehicle Number *
                            </label>
                            <input
                              type="text"
                              disabled={isApproved}
                              value={row.vehicle_number}
                              onChange={(e) => handleRowChange(idx, 'vehicle_number', e.target.value)}
                              placeholder="e.g. WP CAB-1234"
                              className={inputBaseClass}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase">
                              Item Name *
                            </label>
                            <span className="text-[9px] font-semibold text-neutral-500">
                              Shared in Code &amp; Description
                            </span>
                          </div>
                          <input
                            type="text"
                            disabled={isApproved}
                            value={row.item_name}
                            onChange={(e) => handleRowChange(idx, 'item_name', e.target.value)}
                            placeholder="e.g. Front brake pad"
                            className={inputBaseClass}
                          />
                        </div>
                      </div>

                      {/* Group 2: DESCRIPTION EXTRAS */}
                      <div className="lg:col-span-4 bg-neutral-50/70 border border-neutral-200 rounded-lg p-3.5 flex flex-col justify-between space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-black text-neutral-800 uppercase tracking-widest">
                            Description Details
                          </p>
                          <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-white border border-neutral-200 text-neutral-600 uppercase">
                            PO Match Info
                          </span>
                        </div>
                        <div className="space-y-2.5">
                          <div>
                            <div className="flex items-center justify-between mb-1">
                              <label className="block text-[10px] font-bold text-neutral-600 uppercase">
                                Part Number
                              </label>
                              <span className="text-[9px] font-semibold text-emerald-700">
                                Recommended for invoice match
                              </span>
                            </div>
                            <input
                              type="text"
                              disabled={isApproved}
                              value={row.part_number}
                              onChange={(e) => handleRowChange(idx, 'part_number', e.target.value)}
                              placeholder="e.g. D2224M-02"
                              className={inputBaseClass}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase mb-1">
                              Vehicle Model
                            </label>
                            <input
                              type="text"
                              disabled={isApproved}
                              value={row.vehicle_model}
                              onChange={(e) => handleRowChange(idx, 'vehicle_model', e.target.value)}
                              placeholder="e.g. Toyota Hiace KDH200"
                              className={inputBaseClass}
                            />
                          </div>
                        </div>
                        <div className="pt-2 border-t border-neutral-200 flex items-center justify-between text-[10px]">
                          <span className="font-bold text-neutral-500 uppercase">Desc Date (PO Date)</span>
                          <span className="font-mono font-bold text-neutral-900 tabular-nums bg-white border border-neutral-200 px-2 py-0.5 rounded">
                            {activePoDate}
                          </span>
                        </div>
                      </div>

                      {/* Group 3: QTY & PRICE */}
                      <div className="lg:col-span-3 bg-neutral-50/70 border border-neutral-200 rounded-lg p-3.5 flex flex-col justify-between space-y-2.5">
                        <p className="text-[10px] font-black text-neutral-800 uppercase tracking-widest">
                          Quantity &amp; Price
                        </p>
                        <div className="grid grid-cols-2 lg:grid-cols-1 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase mb-1">
                              Qty (Uncapped) *
                            </label>
                            <input
                              type="number"
                              min="1"
                              step="any"
                              disabled={isApproved}
                              value={row.ordered_qty}
                              onChange={(e) => handleRowChange(idx, 'ordered_qty', e.target.value)}
                              className={`${inputBaseClass} font-mono tabular-nums text-right`}
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-neutral-600 uppercase mb-1">
                              Unit Price (LKR)
                            </label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              disabled={isApproved}
                              value={row.unit_price}
                              onChange={(e) => handleRowChange(idx, 'unit_price', e.target.value)}
                              className={`${inputBaseClass} font-mono tabular-nums text-right`}
                            />
                          </div>
                        </div>
                        <div className="pt-2 border-t border-neutral-200 flex items-center justify-between">
                          <span className="text-[10px] font-black text-neutral-600 uppercase">Line Total</span>
                          <span className="text-xs font-mono font-black text-neutral-900 tabular-nums bg-white border border-neutral-200 px-2 py-0.5 rounded">
                            LKR {fmt(lineTotal)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div>
              <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">
                Estimated PO Total
              </p>
              <p className="text-xl font-black font-mono tabular-nums text-neutral-900">LKR {fmt(estimatedTotal)}</p>
            </div>
            {draft?.po_data?.synced_sbu && (
              <div className="erp-badge bg-neutral-100 border-neutral-200 text-neutral-700">
                SBU: {draft.po_data.synced_sbu}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-100 font-bold text-xs uppercase tracking-wider transition-colors kth-focus-ring"
            >
              {isApproved ? 'Close' : 'Cancel'}
            </button>

            {!isApproved && (
              <>
                <button
                  type="button"
                  disabled={saving || approving}
                  onClick={handleSaveDraft}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-neutral-900 bg-white hover:bg-neutral-100 text-neutral-900 font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 kth-focus-ring"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                  {isCreateMode ? 'Save Draft' : 'Save Edits'}
                </button>

                <button
                  type="button"
                  disabled={approving || saving}
                  onClick={handleApprove}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#ee1c24] hover:bg-[#d0141b] text-white font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 kth-focus-ring"
                >
                  {approving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
                  Approve &amp; Create ERP PO
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImmediateSalesPOModal;
