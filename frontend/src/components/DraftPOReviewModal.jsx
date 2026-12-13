import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Send, Loader2, FilePlus, CheckCircle2, AlertCircle, AlertTriangle, Search,
  ChevronDown, Plus, Trash2, Save, ToggleLeft, ToggleRight, Info, Sparkles, Building2, Calendar, Package, ShieldCheck
} from 'lucide-react';
import { toast } from 'react-toastify';

const API = '/api';

const fmt = (val) =>
  new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(val) || 0);

const getTodayStr = () => new Date().toISOString().split('T')[0];

const getUserBranchFromStorage = () => {
  const u = (localStorage.getItem('user') || localStorage.getItem('username') || '').toLowerCase();
  if (u.includes('borella')) return 'borella';
  if (u.includes('maradana')) return 'maradana';
  if (u.includes('panchikawatta') || u.includes('panchikawaththa')) return 'panchikawaththa';
  if (u.includes('spareparts')) return 'spareparts';
  return null;
};

const normalizeSupplierKey = (name) => {
  if (!name) return '';
  let s = String(name).toUpperCase().replace(/&AMP;/g, ' AND ').replace(/&/g, ' AND ');
  s = s.replace(/-K\b/g, '');
  s = s.replace(/\(PVT\.?\)\s*LTD\.?|\(PRIVATE\)\s*LIMITED|PVT\.?\s*LTD\.?|PRIVATE\s*LIMITED|LIMITED|LTD\.?|COMPANY|CO\./g, ' ');
  return s.replace(/[^A-Z0-9]+/g, '');
};

const getBranchStockSummary = (item) => {
  const allB = item?.all_branches && typeof item.all_branches === 'object' ? item.all_branches : {};
  const hasAnyBranchKeys = Object.keys(allB).length > 0;

  // 1. Build breakdown from item.all_branches using original ERP branch names when available
  if (hasAnyBranchKeys) {
    const baseBranches = [
      { key: 'borella', label: 'borella', data: allB.borella || {}, is_sandbox: false },
      { key: 'maradana', label: 'maradana', data: allB.maradana || {}, is_sandbox: false },
      {
        key: 'panchikawaththa',
        label: 'panchikawaththa',
        data: allB.panchikawaththa || allB.panchikawatta || {},
        is_sandbox: false,
      },
      { key: 'spareparts', label: 'spareparts', data: allB.spareparts || {}, is_sandbox: false },
      {
        key: 'legacy_old_spareparts',
        label: 'legacy_old_spareparts',
        data: allB.legacy_old_spareparts || {},
        is_sandbox: false,
      },
    ];

    if (allB.test_spareparts) {
      baseBranches.push({
        key: 'test_spareparts',
        label: 'test_spareparts',
        data: allB.test_spareparts || {},
        is_sandbox: true,
      });
    }

    const breakdownList = baseBranches.map((b) => {
      const raw = Number(b.data.current_stock ?? 0);
      const avail = Math.max(0, raw);
      return {
        key: b.key,
        label: b.label,
        available_stock: avail,
        raw_erp_stock: raw,
        last_cost: Number(b.data.last_cost ?? 0),
        last_sell_price: Number(b.data.last_sell_price ?? 0),
        sold_since_last: Math.max(0, Number(b.data.sold_since_last ?? 0)),
        last_po_date: b.data.last_po_date || '',
        last_po_no: b.data.last_po_no || '',
        is_sandbox: b.is_sandbox,
      };
    });

    const totalStock = breakdownList.reduce((acc, b) => acc + b.available_stock, 0);
    const stockedBranches = breakdownList.filter((b) => b.available_stock > 0);
    return { totalStock, breakdownList, stockedBranches };
  }

  // 2. Fallback: use structured branch_stock_breakdown from backend if present
  if (Array.isArray(item?.branch_stock_breakdown) && item.branch_stock_breakdown.length > 0) {
    const breakdownList = item.branch_stock_breakdown.map((b) => {
      const normalizedLabel =
        b.label === 'Spareparts Hub'
          ? 'legacy_old_spareparts'
          : b.label === 'Test Branch (Sandbox)'
            ? 'test_spareparts'
            : b.key || b.label;
      return {
        key: b.key,
        label: normalizedLabel,
        available_stock: Math.max(0, Number(b.available_stock ?? 0)),
        raw_erp_stock: Number(b.raw_erp_stock ?? b.available_stock ?? 0),
        last_cost: Number(b.last_cost ?? 0),
        last_sell_price: Number(b.last_sell_price ?? 0),
        sold_since_last: Number(b.sold_since_last ?? 0),
        last_po_date: b.last_po_date || '',
        last_po_no: b.last_po_no || '',
        is_sandbox: Boolean(b.is_sandbox),
      };
    });
    const totalStock = breakdownList.reduce((acc, b) => acc + b.available_stock, 0);
    const stockedBranches = breakdownList.filter((b) => b.available_stock > 0);
    return { totalStock, breakdownList, stockedBranches };
  }

  const fallbackStock = Math.max(0, Number(item?.total_kth_stock ?? item?.current_stock ?? 0));
  return { totalStock: fallbackStock, breakdownList: [], stockedBranches: [] };
};

const DraftPOReviewModal = ({
  isOpen,
  onClose,
  draft,
  isManualCreate = false,
  onApproved,
  onSaved,
  strictQtyLimitPolicy = true,
}) => {
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState(getTodayStr());
  const [items, setItems] = useState([]);
  const [strictQtyLimit, setStrictQtyLimit] = useState(strictQtyLimitPolicy);

  const [approving, setApproving] = useState(false);
  const [saving, setSaving] = useState(false);

  // Suppliers dropdown state
  const [suppliersList, setSuppliersList] = useState([]);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierDropdownOpen, setSupplierDropdownOpen] = useState(false);

  // Global item search (for adding items in Manual or OCR mode)
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  const [itemSearchResults, setItemSearchResults] = useState([]);
  const [searchingItems, setSearchingItems] = useState(false);
  const [addingItemCode, setAddingItemCode] = useState(null);
  const [showAddDropdown, setShowAddDropdown] = useState(false);

  // Safe New Item Registration Workflow
  const [showNewItemModal, setShowNewItemModal] = useState(false);
  const [newItemForm, setNewItemForm] = useState({
    code: '',
    name: '',
    qty: 1,
    price: 0,
  });
  const [newItemSimilarMatches, setNewItemSimilarMatches] = useState([]);
  const [newItemSimilarityStatus, setNewItemSimilarityStatus] = useState('ALLOW');
  const [newItemSimilarityReason, setNewItemSimilarityReason] = useState('');
  const [checkingSimilarity, setCheckingSimilarity] = useState(false);
  const [newItemWarnConfirmed, setNewItemWarnConfirmed] = useState(false);
  const [newItemError, setNewItemError] = useState('');

  // Pre-approval Safety Confirmation Modal (New Items & Already-Stocked Items)
  const [showApprovalConfirmModal, setShowApprovalConfirmModal] = useState(false);

  // Branch Stock Breakdown Modal (opened when clicking Stock: X pill)
  const [stockBreakdownModal, setStockBreakdownModal] = useState(null);

  // Per-row item code selector dropdown (for OCR close matches + search)
  const [activeRowDropdown, setActiveRowDropdown] = useState(null);
  const [rowSearchQuery, setRowSearchQuery] = useState('');
  const [rowSearchResults, setRowSearchResults] = useState([]);
  const [loadingRowAnalytics, setLoadingRowAnalytics] = useState({});
  // Phase 2 non-blocking Last Supplier loading indicator keyed by UPPERCASE item code
  const [loadingLastSuppliers, setLoadingLastSuppliers] = useState({});

  const supplierRef = useRef(null);
  const addSearchRef = useRef(null);
  const rowDropdownRef = useRef(null);

  const isApproved = draft?.status === 'APPROVED';
  const isOcrMode = !isManualCreate && (draft?.po_data?.mode === 'OCR' || !draft?.po_data?.mode);
  const userBranch = getUserBranchFromStorage();

  const getAuthHeaders = () => {
    const token = localStorage.getItem('token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  // Initialize modal state when opened
  useEffect(() => {
    if (!isOpen) return;

    // Fetch live system settings to ensure freshest Admin Policy state
    fetch('/api/system-settings')
      .then((res) => res.json())
      .then((data) => {
        if (data && data.po_strict_qty_limit !== undefined) {
          setStrictQtyLimit(Boolean(data.po_strict_qty_limit));
        }
      })
      .catch(() => {});

    fetchSuppliers();
    fetchInitialItemsCatalog();

    const limitFlag = strictQtyLimitPolicy !== undefined ? Boolean(strictQtyLimitPolicy) : true;
    setStrictQtyLimit(limitFlag);

    if (isManualCreate) {
      setSupplier('');
      setSupplierSearch('');
      setDate(getTodayStr());
      setItems([]);
      setLoadingLastSuppliers({});
    } else if (draft) {
      setLoadingLastSuppliers({});
      const po = draft.po_data || {};
      setSupplier(draft.supplier || po.supplier || '');
      setSupplierSearch(draft.supplier || po.supplier || '');
      setDate(draft.date || po.date || getTodayStr());

      const loadedItems = (po.items || []).map((it) => ({
        ...it,
        code: it.code || '',
        name: it.name || '',
        ordered_qty: Number(it.ordered_qty ?? 0),
        unit_price: Number(it.unit_price ?? 0),
        sold_since_last: it.sold_since_last !== undefined ? Number(it.sold_since_last) : null,
        last_cost: it.last_cost !== undefined ? Number(it.last_cost) : null,
        last_supplier: it.last_supplier || '',
        last_grn_no: it.last_grn_no || '',
        ocr_code: it.ocr_code,
        ocr_name: it.ocr_name,
        ocr_qty: it.ocr_qty !== undefined ? Number(it.ocr_qty) : undefined,
        ocr_unit_price: it.ocr_unit_price !== undefined ? Number(it.ocr_unit_price) : undefined,
        candidates: it.candidates || [],
        conflict_warning: it.conflict_warning || null,
        conflict_detected: it.conflict_detected || false,
        match_reason: it.match_reason || null,
      }));
      setItems(loadedItems);

      // Always refresh live cross-branch stock & missing analytics when opening a pending draft
      const allCodes = loadedItems
        .filter((i) => i.code)
        .map((i) => i.code);
      if (allCodes.length > 0 && draft.status !== 'APPROVED') {
        hydrateMissingAnalytics(allCodes, loadedItems, limitFlag);
      }
    }
  }, [isOpen, draft, isManualCreate, strictQtyLimitPolicy]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (supplierRef.current && !supplierRef.current.contains(e.target)) {
        setSupplierDropdownOpen(false);
      }
      if (addSearchRef.current && !addSearchRef.current.contains(e.target)) {
        setShowAddDropdown(false);
      }
      if (rowDropdownRef.current && !rowDropdownRef.current.contains(e.target)) {
        setActiveRowDropdown(null);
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
        // Deduplicate by supplier name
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

  const fetchInitialItemsCatalog = async () => {
    try {
      const res = await fetch(`${API}/v2/erp/items?limit=40`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setItemSearchResults(data.items || []);
        setRowSearchResults(data.items || []);
      }
    } catch (e) {
      console.error('Failed to fetch ERP items catalog:', e);
    }
  };

  // Debounced search for global "Add Item" bar
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(async () => {
      setSearchingItems(true);
      try {
        const res = await fetch(
          `${API}/v2/erp/items?q=${encodeURIComponent(itemSearchQuery.trim())}&limit=30`,
          { headers: getAuthHeaders() }
        );
        if (res.ok) {
          const data = await res.json();
          setItemSearchResults(data.items || []);
        }
      } catch (e) {
        console.error('Error searching items:', e);
      } finally {
        setSearchingItems(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [itemSearchQuery, isOpen]);

  // Debounced search for per-row dropdown
  useEffect(() => {
    if (activeRowDropdown === null) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `${API}/v2/erp/items?q=${encodeURIComponent(rowSearchQuery.trim())}&limit=25`,
          { headers: getAuthHeaders() }
        );
        if (res.ok) {
          const data = await res.json();
          setRowSearchResults(data.items || []);
        }
      } catch (e) {
        console.error('Error searching row items:', e);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [rowSearchQuery, activeRowDropdown]);

  const fetchAnalyticsForCodes = async (codes) => {
    try {
      const res = await fetch(`${API}/v2/erp/items/analytics`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          item_codes: codes,
          preferred_branch: userBranch,
        }),
      });
      if (!res.ok) return {};
      const data = await res.json();
      return data.analytics || {};
    } catch (e) {
      console.error('Failed to fetch item analytics:', e);
      return {};
    }
  };

  // Phase 2 non-blocking background hydration for Last Supplier (zero added delay on item selection)
  const hydrateLastSuppliers = async (candidateItems) => {
    const queries = [];
    const seenCodes = new Set();
    (candidateItems || []).forEach((it) => {
      const code = String(it?.code || it?.item_code || '').trim();
      const sbu = String(it?.analytics_branch || it?.selected_branch || '').trim();
      const poDate = String(it?.last_po_date || '').trim();
      const poNo = String(it?.last_po_no || '').trim();
      const existingSup = String(it?.last_supplier || '').trim();
      const codeKey = code.toUpperCase();
      if (code && sbu && poDate && !existingSup && it?.last_supplier_pending !== false && !seenCodes.has(codeKey)) {
        seenCodes.add(codeKey);
        queries.push({ item_code: code, sbu, last_po_date: poDate, last_po_no: poNo });
      }
    });
    if (queries.length === 0) return;

    setLoadingLastSuppliers((prev) => {
      const next = { ...prev };
      queries.forEach((q) => { next[q.item_code.toUpperCase()] = true; });
      return next;
    });

    try {
      const res = await fetch(`${API}/v2/erp/items/last-suppliers`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ items: queries }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const supMap = data?.suppliers || {};
      const supMapUpper = {};
      Object.entries(supMap).forEach(([k, v]) => {
        supMapUpper[k.toUpperCase()] = v;
      });

      setItems((prev) =>
        prev.map((it) => {
          const ck = String(it.code || '').trim().toUpperCase();
          const resolved = supMapUpper[ck];
          if (!resolved) return it;
          return {
            ...it,
            last_supplier: resolved.last_supplier || it.last_supplier || '',
            last_grn_no: resolved.last_grn_no || it.last_grn_no || '',
            last_supplier_pending: false,
          };
        })
      );
    } catch (e) {
      console.error('Background Last Supplier hydration failed:', e);
    } finally {
      setLoadingLastSuppliers((prev) => {
        const next = { ...prev };
        queries.forEach((q) => { delete next[q.item_code.toUpperCase()]; });
        return next;
      });
    }
  };

  // 1-Click helper: fill PO header Supplier from an item's Last Supplier
  const handleUseLastSupplier = (rawSupName) => {
    if (isApproved || !rawSupName) return;
    const targetKey = normalizeSupplierKey(rawSupName);
    const matched = (suppliersList || []).find(
      (s) =>
        (s.name || '').trim().toUpperCase() === rawSupName.trim().toUpperCase() ||
        (targetKey && normalizeSupplierKey(s.name) === targetKey)
    );
    const chosenName = matched?.name || rawSupName.trim();
    setSupplier(chosenName);
    setSupplierSearch(chosenName);
    setSupplierDropdownOpen(false);
    toast.success(`PO Supplier set to "${chosenName}"`, { autoClose: 2200 });
  };

  const hydrateMissingAnalytics = async (codes, currentItems, limitOn) => {
    const analyticsMap = await fetchAnalyticsForCodes(codes);
    const pendingForLastSup = [];
    setItems((prev) =>
      prev.map((it) => {
        const info = analyticsMap[it.code] || analyticsMap[(it.code || '').toUpperCase()];
        if (!info) return it;
        const wasMissingAnalytics = it.sold_since_last === null || it.sold_since_last === undefined;
        const sold = Number(info.sold_since_last ?? it.sold_since_last ?? 0);
        const cost = Number(info.last_cost ?? it.last_cost ?? 0);
        const ocrQ = it.ocr_qty !== undefined ? Number(it.ocr_qty) : Number(it.ordered_qty ?? 0);
        const ocrP = it.ocr_unit_price !== undefined ? Number(it.ocr_unit_price) : Number(it.unit_price ?? 0);
        const isNew = info.exists_in_erp === false && !info.last_po_date && !cost && Number(info.total_kth_stock ?? 0) === 0;
        const capped = limitOn && !isNew && (ocrQ > sold || sold === 0);
        const erpDesc = (info.description || '').trim();
        const canonicalCode = (info.item_code || it.code || '').trim();
        const resolvedName =
          erpDesc && (
            !it.name ||
            it.name === 'Tie Rod Set' ||
            it.name.trim().toUpperCase() === (it.code || '').trim().toUpperCase() ||
            canonicalCode.toUpperCase() !== (it.code || '').trim().toUpperCase()
          )
            ? erpDesc
            : it.name;

        const hasRealPO = Boolean(info.last_po_date && info.selected_branch);

        let finalOrderedQty;
        if (limitOn && !isNew) {
          if (sold === 0) {
            finalOrderedQty = 0;
          } else if (wasMissingAnalytics) {
            finalOrderedQty = ocrQ > sold ? sold : ocrQ;
          } else {
            finalOrderedQty = Number(it.ordered_qty) > sold ? sold : Number(it.ordered_qty ?? 0);
          }
        } else {
          finalOrderedQty = wasMissingAnalytics ? ocrQ : Number(it.ordered_qty ?? 0);
        }

        const resolvedBranch = hasRealPO ? info.selected_branch : (it.analytics_branch || null);
        const resolvedPoDate = info.last_po_date || it.last_po_date || '';
        const resolvedPoNo = info.last_po_no || it.last_po_no || '';
        const resolvedLastSup = info.last_supplier || it.last_supplier || '';
        const resolvedGrnNo = info.last_grn_no || it.last_grn_no || '';

        const updatedRow = {
          ...it,
          code: canonicalCode,
          name: resolvedName,
          ocr_qty: ocrQ,
          ocr_unit_price: ocrP,
          sold_since_last: sold,
          last_cost: cost,
          analytics_branch: resolvedBranch,
          last_po_date: resolvedPoDate,
          last_po_no: resolvedPoNo,
          last_supplier: resolvedLastSup,
          last_grn_no: resolvedGrnNo,
          last_supplier_pending: Boolean(info.last_supplier_pending && !resolvedLastSup),
          current_stock: Number(info.current_stock ?? 0),
          total_kth_stock: Number(info.total_kth_stock ?? 0),
          branch_stock_breakdown: info.branch_stock_breakdown || [],
          all_branches: info.all_branches || it.all_branches || {},
          unit_price: (wasMissingAnalytics || Number(it.unit_price) === 11200) && cost > 0 ? cost : Number(it.unit_price ?? (cost > 0 ? cost : ocrP)),
          ordered_qty: finalOrderedQty,
          qty_capped: wasMissingAnalytics ? (ocrQ > sold || (limitOn && sold === 0)) : Boolean(it.qty_capped),
          is_new_item: isNew,
        };
        if (updatedRow.last_supplier_pending) {
          pendingForLastSup.push(updatedRow);
        }
        return updatedRow;
      })
    );

    if (pendingForLastSup.length > 0) {
      hydrateLastSuppliers(pendingForLastSup);
    }
  };

  // Toggle ON/OFF handler for Strict Qty Limit
  const handleToggleStrictLimit = () => {
    if (isApproved) return;
    const nextState = !strictQtyLimit;
    setStrictQtyLimit(nextState);

    if (nextState) {
      // When switched ON, clamp any item whose ordered_qty > sold_since_last (except genuinely new items)
      setItems((prev) =>
        prev.map((it) => {
          if (!it.is_new_item && it.sold_since_last !== null && it.sold_since_last !== undefined) {
            const maxAllowed = Number(it.sold_since_last);
            if (Number(it.ordered_qty) > maxAllowed) {
              return { ...it, ordered_qty: maxAllowed };
            }
          }
          return it;
        })
      );
      toast.info('Strict Sold-Since-Last quantity limit enabled.');
    } else {
      // When switched OFF, restore capped OCR rows back to their original ocr_qty
      setItems((prev) =>
        prev.map((it) => {
          if (it.ocr_qty !== undefined && it.ocr_qty !== null) {
            const rawOcrQty = Number(it.ocr_qty);
            if (rawOcrQty > Number(it.ordered_qty ?? 0)) {
              return { ...it, ordered_qty: rawOcrQty };
            }
          }
          return it;
        })
      );
      toast.info('Quantity limit unlocked — capped OCR quantities restored and you can now increase quantities freely.');
    }
  };

  // Run Central Master Ledger similarity check against backend
  const runNewItemSimilarityCheck = async (codeVal, nameVal) => {
    setCheckingSimilarity(true);
    try {
      const res = await fetch(`${API}/v2/erp/items/similarity-check`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          code: (codeVal || '').trim(),
          name: (nameVal || '').trim(),
          preferred_branch: userBranch || undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setNewItemSimilarityStatus(data.status || 'ALLOW');
        setNewItemSimilarityReason(data.reason || '');
        if (Array.isArray(data.candidates) && data.candidates.length > 0) {
          setNewItemSimilarMatches(data.candidates.slice(0, 4));
        }
        return data;
      }
    } catch (e) {
      console.error('Failed to check item similarity:', e);
    } finally {
      setCheckingSimilarity(false);
    }
    return { status: 'ALLOW', candidates: [] };
  };

  // Open modal to safely register a new item into KTH Catalog
  const openNewItemModal = (initialCode = '') => {
    const cleanCode = (initialCode || '').trim().toUpperCase();
    setShowAddDropdown(false);
    const cleanNorm = cleanCode.replace(/[^A-Z0-9]/g, '');
    const similar = (itemSearchResults || []).filter((it) => {
      const itNorm = (it.item_code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      return (
        itNorm.includes(cleanNorm) ||
        cleanNorm.includes(itNorm) ||
        (cleanNorm.length >= 3 && itNorm.startsWith(cleanNorm.slice(0, 3)))
      );
    }).slice(0, 4);

    setNewItemSimilarMatches(similar);
    setNewItemSimilarityStatus('ALLOW');
    setNewItemSimilarityReason('');
    setNewItemWarnConfirmed(false);
    setNewItemForm({
      code: cleanCode,
      name: '',
      qty: 1,
      price: 0,
    });
    setNewItemError('');
    setShowNewItemModal(true);

    if (cleanCode) {
      runNewItemSimilarityCheck(cleanCode, '');
    }
  };

  const handleConfirmNewItem = async () => {
    const cleanCode = (newItemForm.code || '').trim().toUpperCase();
    const cleanName = (newItemForm.name || '').trim();
    if (!cleanCode) {
      setNewItemError('Item Code cannot be empty.');
      return;
    }
    if (!cleanName) {
      setNewItemError('Please enter a descriptive product name (e.g. "Shock Absorber Front Right - Toyota").');
      return;
    }
    if (cleanName.toUpperCase() === cleanCode) {
      setNewItemError('Description cannot be identical to the Item Code. Please provide a real product description.');
      return;
    }

    const dup = items.find((i) => (i.code || '').trim().toUpperCase() === cleanCode);
    if (dup) {
      setNewItemError(`Item "${cleanCode}" is already in the Purchase Order.`);
      return;
    }

    // Run Central Master Ledger similarity gate before allowing new item creation
    const simResult = await runNewItemSimilarityCheck(cleanCode, cleanName);
    if (simResult.status === 'BLOCK') {
      setNewItemError(
        simResult.reason ||
          'This item already exists in the Central Master Ledger. Please click "Use Existing" above instead of creating a duplicate.'
      );
      return;
    }
    if (simResult.status === 'WARN' && !newItemWarnConfirmed) {
      setNewItemWarnConfirmed(true);
      setNewItemError(
        `${simResult.reason || 'Close similar items exist in the Central Master Ledger.'} Click "Use Existing" above, or click "Confirm & Add Anyway" again if this is genuinely a different part.`
      );
      return;
    }

    const newItem = {
      code: cleanCode,
      name: cleanName,
      ordered_qty: Number(newItemForm.qty) > 0 ? Number(newItemForm.qty) : 1,
      unit_price: Number(newItemForm.price) >= 0 ? Number(newItemForm.price) : 0,
      sold_since_last: 0,
      last_cost: 0,
      analytics_branch: null,
      last_po_date: '',
      last_po_no: '',
      last_supplier: '',
      last_grn_no: '',
      last_supplier_pending: false,
      is_new_item: true,
      candidates: [],
    };

    setItems((prev) => [...prev, newItem]);
    setItemSearchQuery('');
    setShowNewItemModal(false);
    toast.success(`New product "${cleanCode}" added to Purchase Order. It will be registered in KTH Master upon approval.`);
  };

  // Add item from search bar (Manual mode or adding extra row in OCR mode)
  const handleAddItem = async (erpItem) => {
    const code = (erpItem.item_code || '').trim();
    const desc = (erpItem.description || '').trim();
    if (!code) return;

    // Prevent adding duplicate item_code rows
    const duplicateIdx = items.findIndex(
      (i) => (i.code || '').trim().toUpperCase() === code.toUpperCase()
    );
    if (duplicateIdx !== -1) {
      toast.info(`Item "${code}" is already in the Purchase Order (Row #${duplicateIdx + 1}).`);
      setItemSearchQuery('');
      setShowAddDropdown(false);
      return;
    }

    setAddingItemCode(code);
    try {
      const analyticsMap = await fetchAnalyticsForCodes([code]);
      const info = analyticsMap[code] || {};
      const sold = Number(info.sold_since_last ?? 0);
      const cost = Number(info.last_cost ?? 0);
      const erpDesc = (info.description || '').trim();
      const finalName =
        erpDesc && (!desc || desc.toUpperCase() === code.toUpperCase())
          ? erpDesc
          : desc || code;

      const hasRealPO = Boolean(info.last_po_date && info.selected_branch);
      const isNew = erpItem?.is_manual_new ? true : (info.exists_in_erp === false && !info.last_po_date && !cost);
      
      // When strictQtyLimit is ON and sold is 0, default ordered_qty strictly to 0!
      const initialQty = strictQtyLimit && !isNew
        ? (sold > 0 ? sold : 0)
        : (sold > 0 ? sold : 1);

      const newItem = {
        code: info.item_code || code,
        name: finalName,
        ordered_qty: initialQty,
        unit_price: cost > 0 ? cost : 0,
        sold_since_last: sold,
        last_cost: cost,
        analytics_branch: hasRealPO ? info.selected_branch : null,
        last_po_date: info.last_po_date || '',
        last_po_no: info.last_po_no || '',
        last_supplier: info.last_supplier || '',
        last_grn_no: info.last_grn_no || '',
        last_supplier_pending: Boolean(info.last_supplier_pending && !info.last_supplier),
        current_stock: Number(info.current_stock ?? 0),
        total_kth_stock: Number(info.total_kth_stock ?? 0),
        branch_stock_breakdown: info.branch_stock_breakdown || [],
        all_branches: info.all_branches || {},
        is_new_item: isNew,
        candidates: [],
      };

      setItems((prev) => [...prev, newItem]);
      setItemSearchQuery('');
      setShowAddDropdown(false);
      if (newItem.last_supplier_pending) {
        hydrateLastSuppliers([newItem]);
      }
    } finally {
      setAddingItemCode(null);
    }
  };

  // Change an existing row's selected item code (from close candidates or search)
  const handleSelectRowItem = async (rowIndex, selectedErpItem) => {
    const newCode = (selectedErpItem.item_code || '').trim();
    const newDesc = (selectedErpItem.description || '').trim();
    if (!newCode) return;

    setActiveRowDropdown(null);
    setRowSearchQuery('');
    setLoadingRowAnalytics((prev) => ({ ...prev, [rowIndex]: true }));

    try {
      const analyticsMap = await fetchAnalyticsForCodes([newCode]);
      const info = analyticsMap[newCode] || {};
      const sold = Number(info.sold_since_last ?? 0);
      const cost = Number(info.last_cost ?? 0);
      const erpDesc = (info.description || '').trim();

      setItems((prev) =>
        prev.map((it, idx) => {
          if (idx !== rowIndex) return it;
          const isNewCand = selectedErpItem?.is_manual_new ? true : (info.exists_in_erp === false && !info.last_po_date && !cost);
          const ocrQ = it.ocr_qty !== undefined ? Number(it.ocr_qty) : Number(it.ordered_qty ?? 0);
          const nextQty =
            it.ocr_qty !== undefined
              ? (strictQtyLimit && !isNewCand && (ocrQ > sold || sold === 0)
                ? (sold > 0 ? sold : 0)
                : ocrQ)
              : (strictQtyLimit && !isNewCand
                ? (sold > 0 ? sold : 0)
                : (sold > 0 ? sold : 1));

          const resolvedDesc =
            erpDesc && (!newDesc || newDesc.toUpperCase() === newCode.toUpperCase())
              ? erpDesc
              : newDesc || it.name;

          const hasRealPO = Boolean(info.last_po_date && info.selected_branch);

          return {
            ...it,
            code: info.item_code || newCode,
            name: resolvedDesc,
            sold_since_last: sold,
            last_cost: cost,
            analytics_branch: hasRealPO ? info.selected_branch : null,
            last_po_date: info.last_po_date || '',
            last_po_no: info.last_po_no || '',
            last_supplier: info.last_supplier || '',
            last_grn_no: info.last_grn_no || '',
            last_supplier_pending: Boolean(info.last_supplier_pending && !info.last_supplier),
            current_stock: Number(info.current_stock ?? 0),
            total_kth_stock: Number(info.total_kth_stock ?? 0),
            branch_stock_breakdown: info.branch_stock_breakdown || [],
            all_branches: info.all_branches || {},
            unit_price: cost > 0 ? cost : Number(it.ocr_unit_price || it.unit_price || 0),
            ordered_qty: nextQty,
            qty_capped: it.ocr_qty !== undefined && ocrQ > sold,
            is_new_item: selectedErpItem?.is_manual_new ? true : (info.exists_in_erp === false && !info.last_po_date && !cost),
          };
        })
      );
      if (info.last_supplier_pending && !info.last_supplier && info.last_po_date && info.selected_branch) {
        hydrateLastSuppliers([{
          code: info.item_code || newCode,
          analytics_branch: info.selected_branch,
          last_po_date: info.last_po_date,
          last_po_no: info.last_po_no || '',
          last_supplier: '',
          last_supplier_pending: true,
        }]);
      }
    } finally {
      setLoadingRowAnalytics((prev) => ({ ...prev, [rowIndex]: false }));
    }
  };

  const handleQtyChange = (idx, rawVal) => {
    if (isApproved) return;
    let val = rawVal === '' ? 0 : Number(rawVal);
    if (isNaN(val) || val < 0) val = 0;

    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const maxSold =
          it.sold_since_last !== null && it.sold_since_last !== undefined
            ? Number(it.sold_since_last)
            : null;
        if (strictQtyLimit && !it.is_new_item && maxSold !== null && val > maxSold) {
          toast.warning(
            maxSold === 0
              ? `Item has 0 sales since last PO. Quantity is locked to 0 by Admin Qty Limit Policy.`
              : `Cannot exceed Sold Since Last (${maxSold}) while Admin Qty Limit Policy is active.`,
            { toastId: `qty-cap-${idx}`, autoClose: 2500 }
          );
          val = maxSold;
        }
        return { ...it, ordered_qty: val };
      })
    );
  };

  const handlePriceChange = (idx, rawVal) => {
    if (isApproved) return;
    let val = rawVal === '' ? 0 : Number(rawVal);
    if (isNaN(val) || val < 0) val = 0;
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, unit_price: val } : it)));
  };

  const handleRemoveRow = (idx) => {
    if (isApproved) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  // Save as pending draft (Manual or OCR edit)
  const handleSaveDraft = async () => {
    if (!supplier.trim()) {
      toast.error('Please select or enter a Supplier.');
      return;
    }
    if (items.length === 0) {
      toast.error('Please add at least one item.');
      return;
    }

    setSaving(true);
    try {
      if (isManualCreate) {
        const res = await fetch(`${API}/v2/purchase-orders/create-manual-draft`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date,
            items,
            strict_qty_limit: strictQtyLimit,
            auto_approve: false,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to save manual draft PO');
        toast.success('Manual Draft PO saved.');
        if (onSaved) onSaved(data);
        onClose();
      } else {
        const res = await fetch(`${API}/v2/purchase-orders/drafts/${draft.id}`, {
          method: 'PUT',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date,
            items,
            strict_qty_limit: strictQtyLimit,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to update draft PO');
        toast.success('Draft PO changes saved.');
        if (onApproved) onApproved(data);
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  // Approve & Sync to ERP
  const handleApprove = () => {
    if (!supplier.trim()) {
      toast.error('Please select or enter a Supplier before syncing to ERP.');
      return;
    }
    if (items.length === 0) {
      toast.error('Please add at least one item to the Purchase Order.');
      return;
    }

    const positiveItems = items.filter((i) => Number(i.ordered_qty) > 0);
    if (positiveItems.length === 0) {
      toast.error(
        'All items have Quantity = 0. Turn OFF the Sold-Since-Last Qty Limit toggle if you wish to order above Sold Since Last.'
      );
      return;
    }

    // 1. Validate descriptive names for any new items being registered in KTH Master
    const newItemsInOrder = items.filter((i) => i.is_new_item && Number(i.ordered_qty) > 0);
    if (newItemsInOrder.length > 0) {
      const invalid = newItemsInOrder.find(
        (it) => !it.name || it.name.trim().toUpperCase() === (it.code || '').trim().toUpperCase()
      );
      if (invalid) {
        toast.error(
          `New product "${invalid.code}" requires a valid descriptive product name before the Purchase Order can be approved.`
        );
        return;
      }
    }

    // 2. Check if any item being ordered (Qty > 0) already has available stock across KTH branches
    const stockedItemsInOrder = items.filter(
      (i) => Number(i.ordered_qty) > 0 && getBranchStockSummary(i).totalStock > 0
    );

    if (stockedItemsInOrder.length > 0 || newItemsInOrder.length > 0) {
      setShowApprovalConfirmModal(true);
      return;
    }

    executeApprove();
  };

  const executeApprove = async (itemsOverride = null) => {
    const itemsToSubmit = Array.isArray(itemsOverride) ? itemsOverride : items;
    setApproving(true);
    try {
      if (isManualCreate) {
        const res = await fetch(`${API}/v2/purchase-orders/create-manual-draft`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date,
            items: itemsToSubmit,
            strict_qty_limit: strictQtyLimit,
            auto_approve: true,
          }),
        });
        const created = await res.json();
        if (!res.ok) throw new Error(created.detail || 'Failed to create & approve PO');
        toast.success(`Official PO ${created.official_po_number} generated in ERP!`);
        if (onSaved) onSaved(created);
        onClose();
      } else {
        const res = await fetch(`${API}/v2/purchase-orders/drafts/${draft.id}/approve`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            supplier: supplier.trim(),
            date,
            items: itemsToSubmit,
            strict_qty_limit: strictQtyLimit,
          }),
        });
        const updated = await res.json();
        if (!res.ok) throw new Error(updated.detail || 'Failed to approve Draft PO');
        toast.success(`Draft PO approved! Official PO ${updated.official_po_number} generated.`);
        if (onApproved) onApproved(updated);
        onClose();
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      setApproving(false);
    }
  };

  if (!isOpen || (!draft && !isManualCreate)) return null;

  const filteredSuppliers = suppliersList.filter((s) =>
    (s.name || '').toLowerCase().includes((supplierSearch || '').toLowerCase())
  );

  const grandTotal = items.reduce(
    (sum, it) => sum + (Number(it.ordered_qty) || 0) * (Number(it.unit_price) || 0),
    0
  );

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center px-3 sm:px-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-neutral-900/60"
        />

        {/* Modal */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 10 }}
          className="relative w-[96vw] md:w-full max-w-6xl bg-white rounded-xl shadow-xl border border-neutral-200 overflow-hidden flex flex-col max-h-[92vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 sm:px-8 py-5 bg-gradient-to-r from-emerald-600 to-teal-700 text-white shrink-0">
            <div>
              <div className="flex items-center gap-2.5">
                <FilePlus size={22} className="opacity-90" />
                <h3 className="text-lg sm:text-xl font-black uppercase tracking-tight">
                  {isManualCreate
                    ? 'Create Manual Draft PO (Search & Select)'
                    : isOcrMode
                    ? 'Review OCR Draft PO & Item Matching'
                    : 'Review Draft Purchase Order'}
                </h3>
                <span className="px-2.5 py-0.5 bg-white/20 rounded-full text-[10px] font-black uppercase tracking-widest">
                  {isManualCreate ? 'Manual Mode' : isOcrMode ? 'OCR Mode' : 'Draft'}
                </span>
              </div>
              <p className="text-emerald-100 text-[11px] font-bold uppercase tracking-widest mt-1">
                {isManualCreate
                  ? 'Search supplier & items — Unit Price (Last Cost) and Qty (Sold Since Last) auto-fill from ERP Analytics'
                  : 'Verify matched ERP item codes, Sold-Since-Last quantities, and Last Cost prices before syncing'}
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-2 bg-black/10 hover:bg-black/20 rounded-full transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-7 overflow-y-auto bg-neutral-50/60 flex-1 space-y-6">
            {/* Top Controls: Supplier Search, Date, and Sold-Since-Last Limit Toggle */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              {/* Supplier Searchable Selector */}
              <div className="md:col-span-5 bg-white p-4 rounded-2xl border border-neutral-200 shadow-sm relative" ref={supplierRef}>
                <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest flex items-center gap-1.5 mb-1.5">
                  <Building2 size={12} className="text-emerald-600" />
                  Supplier (Search &amp; Select)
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
                    placeholder="Search or select ERP supplier..."
                    className="w-full pl-3.5 pr-9 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-sm font-black text-neutral-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isApproved}
                    onClick={() => setSupplierDropdownOpen((o) => !o)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700"
                  >
                    <ChevronDown size={16} />
                  </button>
                </div>

                {supplierDropdownOpen && !isApproved && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-neutral-200 rounded-2xl shadow-xl z-30 max-h-56 overflow-y-auto divide-y divide-neutral-50">
                    {filteredSuppliers.length === 0 ? (
                      <div className="p-3 text-xs font-bold text-neutral-400 text-center">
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
                          className="w-full text-left px-4 py-2.5 hover:bg-emerald-50/70 transition-colors flex items-center justify-between"
                        >
                          <span className="text-xs font-black text-neutral-800">{s.name}</span>
                          {s.branch && (
                            <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-neutral-100 text-neutral-500">
                              {s.branch}
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Order Date (Auto-filled to Today in Manual Mode) */}
              <div className="md:col-span-3 bg-white p-4 rounded-2xl border border-neutral-200 shadow-sm">
                <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest flex items-center gap-1.5 mb-1.5">
                  <Calendar size={12} className="text-emerald-600" />
                  PO Date
                </label>
                <input
                  type="date"
                  disabled={isApproved}
                  value={date || getTodayStr()}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-sm font-black text-neutral-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              {/* Admin Policy Status (Managed in Admin Panel) */}
              <div className="md:col-span-4 bg-white p-4 rounded-2xl border border-neutral-200 shadow-sm flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest block">
                      Admin Qty Limit Policy
                    </span>
                    <p className="text-xs font-black text-neutral-800 mt-0.5">
                      {strictQtyLimit ? 'Max Qty = Sold Since Last' : 'Manual Override Allowed'}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-black text-[10px] uppercase tracking-wider ${
                      strictQtyLimit
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                    }`}
                    title={
                      strictQtyLimit
                        ? 'Policy enforced globally by System Administrator'
                        : 'Policy disabled globally by System Administrator'
                    }
                  >
                    <ShieldCheck size={14} className={strictQtyLimit ? 'text-emerald-600' : 'text-amber-600'} />
                    {strictQtyLimit ? 'Enforced' : 'Uncapped'}
                  </span>
                </div>
                <p className="text-[10px] font-bold text-neutral-400 mt-2 leading-snug">
                  {strictQtyLimit
                    ? 'Global policy active: items with 0 sales are locked to 0 qty. Managed in Admin Panel.'
                    : 'Global policy inactive: manual quantity adjustments allowed. Managed in Admin Panel.'}
                </p>
              </div>
            </div>

            {/* Search & Add Item Bar (Available in Manual Mode and to add extra items in OCR Mode) */}
            {!isApproved && (
              <div
                ref={addSearchRef}
                className="bg-white p-4 rounded-2xl border border-emerald-200 shadow-sm relative"
              >
                <label className="text-[10px] font-black text-emerald-700 uppercase tracking-widest flex items-center gap-1.5 mb-2">
                  <Search size={12} />
                  Search &amp; Add Item by Item Code or Description
                </label>
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400"
                  />
                  <input
                    type="text"
                    value={itemSearchQuery}
                    onFocus={() => setShowAddDropdown(true)}
                    onChange={(e) => {
                      setItemSearchQuery(e.target.value);
                      setShowAddDropdown(true);
                    }}
                    placeholder="Type item code (e.g. SE-T021R/L) or description (e.g. Brake Pad, Network Cable)..."
                    className="w-full pl-10 pr-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-sm font-bold text-neutral-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                  {searchingItems && (
                    <Loader2
                      size={16}
                      className="animate-spin text-emerald-600 absolute right-3.5 top-1/2 -translate-y-1/2"
                    />
                  )}
                </div>

                {showAddDropdown && (
                  <div className="absolute left-4 right-4 top-full mt-1.5 bg-white border border-neutral-200 rounded-2xl shadow-2xl z-30 max-h-64 overflow-y-auto divide-y divide-neutral-100">
                    {/* Option to register as a new product if not found in catalog */}
                    {itemSearchQuery.trim() && !itemSearchResults.some((it) => (it.item_code || '').trim().toUpperCase() === itemSearchQuery.trim().toUpperCase()) && (
                      <button
                        type="button"
                        onClick={() => openNewItemModal(itemSearchQuery.trim().toUpperCase())}
                        className="w-full text-left px-4 py-3 bg-amber-50 hover:bg-amber-100 transition-colors flex items-center justify-between border-b border-amber-200"
                      >
                        <div className="flex items-center gap-2.5">
                          <Plus size={16} className="text-amber-700 shrink-0" />
                          <div>
                            <span className="text-xs font-black text-amber-900 block">
                              + Register "{itemSearchQuery.trim().toUpperCase()}" as New Product in KTH ERP
                            </span>
                            <span className="text-[10px] text-amber-700 font-semibold block">
                              Not in catalog. Click to verify spelling, enter description &amp; add to order
                            </span>
                          </div>
                        </div>
                        <span className="text-[10px] font-black uppercase text-amber-800 bg-amber-200/80 px-2.5 py-1 rounded-md border border-amber-300 shrink-0">
                          New ERP Item
                        </span>
                      </button>
                    )}

                    {itemSearchResults.length === 0 ? (
                      <div className="p-4 text-center text-xs font-bold text-neutral-400">
                        No existing catalog items matched "{itemSearchQuery}". Click the button above to register it as a new product.
                      </div>
                    ) : (
                      itemSearchResults.map((it) => (
                        <button
                          key={it.item_code}
                          type="button"
                          disabled={addingItemCode === it.item_code}
                          onClick={() => handleAddItem(it)}
                          className="w-full text-left px-4 py-3 hover:bg-neutral-50 transition-colors flex items-center justify-between gap-4"
                        >
                          <div>
                            <span className="font-mono text-xs font-black text-neutral-900 bg-neutral-100 px-2 py-0.5 rounded">
                              {it.item_code}
                            </span>
                            <span className="ml-2.5 text-xs font-bold text-neutral-600">
                              {it.description || '—'}
                            </span>
                          </div>
                          {addingItemCode === it.item_code ? (
                            <Loader2 size={14} className="animate-spin text-emerald-600 shrink-0" />
                          ) : (
                            <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest shrink-0">
                              + Add Item
                            </span>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Items Table */}
            <div
              className={`bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-visible ${
                activeRowDropdown !== null ? 'pb-64' : ''
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm min-w-[780px]">
                  <thead className="bg-neutral-50 border-b border-neutral-200">
                    <tr>
                      <th className="px-5 py-3.5 font-black text-neutral-400 uppercase tracking-wider text-[10px] w-[30%]">
                        Item Code &amp; Match
                      </th>
                      <th className="px-4 py-3.5 font-black text-neutral-400 uppercase tracking-wider text-[10px] w-[22%]">
                        Description
                      </th>
                      <th className="px-4 py-3.5 font-black text-neutral-400 uppercase tracking-wider text-[10px] w-[20%]">
                        Ordered Qty (Sold Since Last)
                      </th>
                      <th className="px-4 py-3.5 font-black text-neutral-400 uppercase tracking-wider text-[10px] w-[20%]">
                        Unit Price (Last Cost)
                      </th>
                      <th className="px-4 py-3.5 font-black text-neutral-400 uppercase tracking-wider text-[10px] text-right w-[8%]">
                        Line Total
                      </th>
                      {!isApproved && <th className="px-3 py-3.5 w-10"></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {items.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isApproved ? 5 : 6}
                          className="px-6 py-12 text-center text-xs font-bold text-neutral-400 uppercase tracking-wider"
                        >
                          No items added yet. Use the search bar above to search by Item Code or Description.
                        </td>
                      </tr>
                    ) : (
                      items.map((item, idx) => {
                        const sold =
                          item.sold_since_last !== null && item.sold_since_last !== undefined
                            ? Number(item.sold_since_last)
                            : 0;
                        const lastCost =
                          item.last_cost !== null && item.last_cost !== undefined
                            ? Number(item.last_cost)
                            : 0;
                        const hasOcrQtyWarning =
                          item.ocr_qty !== undefined &&
                          item.ocr_qty !== null &&
                          Number(item.ocr_qty) > sold;
                        const hasOcrPriceNote =
                          item.ocr_unit_price !== undefined && item.ocr_unit_price !== null;
                        const ocrCodeDiffers =
                          item.ocr_code &&
                          item.code &&
                          item.ocr_code.trim().toUpperCase() !== item.code.trim().toUpperCase();
                        const lineTotal =
                          (Number(item.ordered_qty) || 0) * (Number(item.unit_price) || 0);
                        const stockSummary = getBranchStockSummary(item);
                        const totalStock = stockSummary.totalStock;
                        const isStocked = totalStock > 0;

                        return (
                          <tr
                            key={idx}
                            className={`align-top transition-colors ${
                              isStocked
                                ? 'bg-red-50/45 hover:bg-red-50/75 border-l-4 border-l-[#ee1c24]'
                                : 'hover:bg-neutral-50/60'
                            }`}
                          >
                            {/* Column 1: Item Code Selector + OCR Similar Candidates */}
                            <td className="px-5 py-4 relative" ref={activeRowDropdown === idx ? rowDropdownRef : null}>
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isApproved}
                                    onClick={() => {
                                      setActiveRowDropdown(activeRowDropdown === idx ? null : idx);
                                      setRowSearchQuery('');
                                    }}
                                    className={`inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl font-mono text-xs font-black transition-colors w-full max-w-[230px] border ${
                                      isStocked
                                        ? 'bg-red-50 hover:bg-red-100 border-red-300 text-red-900 ring-1 ring-red-500/20'
                                        : 'bg-neutral-100 hover:bg-emerald-50 border-neutral-200 hover:border-emerald-300 text-neutral-900'
                                    }`}
                                  >
                                    <span className="truncate">{item.code || 'Select Item Code'}</span>
                                    {!isApproved && <ChevronDown size={13} className={isStocked ? 'text-red-500 shrink-0' : 'text-neutral-500 shrink-0'} />}
                                  </button>
                                  {loadingRowAnalytics[idx] && (
                                    <Loader2 size={14} className="animate-spin text-emerald-600 shrink-0" />
                                  )}
                                </div>

                                {/* Show original OCR read code if auto-matched to a different code, or NEW ITEM badge */}
                                {(item.ocr_code || item.is_new_item || (Array.isArray(item.candidates) && item.candidates.length > 0)) && (
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                                    {item.ocr_code && (
                                      <span className="px-2 py-0.5 rounded bg-neutral-100 text-neutral-700 border border-neutral-200 font-bold">
                                        OCR Read: <span className="font-mono font-black">{item.ocr_code}</span>
                                      </span>
                                    )}
                                    {item.is_learned_mapping ? (
                                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-black flex items-center gap-1">
                                        <Sparkles size={10} /> Learned Mapping
                                      </span>
                                    ) : ocrCodeDiffers ? (
                                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold flex items-center gap-1">
                                        <Sparkles size={10} /> Auto-Matched
                                      </span>
                                    ) : null}
                                    {item.is_new_item && (
                                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-black uppercase tracking-wider">
                                        New in ERP (Auto-Create)
                                      </span>
                                    )}
                                    {Array.isArray(item.candidates) && item.candidates.length > 0 && !isApproved && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setActiveRowDropdown(activeRowDropdown === idx ? null : idx);
                                          setRowSearchQuery('');
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[10px] cursor-pointer transition-colors"
                                        title="Click to view close look-alike items from ERP catalog"
                                      >
                                        <Sparkles size={10} className="text-amber-600" />
                                        <span>{item.candidates.length} Look-Alikes</span>
                                        <ChevronDown size={10} />
                                      </button>
                                    )}
                                  </div>
                                )}

                                {/* Potential Typo / Near-Equal Item Warning for New Items */}
                                {item.is_new_item && Array.isArray(item.candidates) && item.candidates.length > 0 && !isApproved && (
                                  <div className="p-2 rounded-xl bg-amber-50/80 border border-amber-200 text-[10px] text-amber-900 space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-bold flex items-center gap-1 text-amber-800">
                                        <AlertCircle size={11} className="text-amber-600 shrink-0" />
                                        Did you mean this existing item?
                                      </span>
                                      <span className="font-black text-[9px] px-1 rounded bg-white text-amber-700 border border-amber-200">
                                        {Math.round((item.candidates[0].score || 0) * 100)}% match
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <span className="font-mono font-black text-neutral-900 text-[11px] block truncate">
                                          {item.candidates[0].item_code}
                                        </span>
                                        <span className="text-neutral-500 text-[9px] truncate block">
                                          {item.candidates[0].description || '—'}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => handleSelectRowItem(idx, item.candidates[0])}
                                        className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-lg text-[9px] uppercase tracking-wider shrink-0 transition-colors shadow-xs"
                                      >
                                        Use This
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {/* Analytics branch, Last PO & Last Supplier badge */}
                                <div className="space-y-1 mt-1">
                                  {item.last_po_date && item.analytics_branch ? (
                                    <>
                                      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">
                                        Branch: <span className="text-neutral-600 font-semibold">{item.analytics_branch}</span>
                                        {` · Last PO: ${item.last_po_date}`}
                                      </p>
                                      {(() => {
                                        const codeKey = String(item.code || '').trim().toUpperCase();
                                        const isLoadingSup = Boolean(loadingLastSuppliers[codeKey]);
                                        const lastSup = String(item.last_supplier || '').trim();
                                        if (isLoadingSup && !lastSup) {
                                          return (
                                            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-neutral-100 border border-neutral-200 text-[10px] font-bold text-neutral-500 animate-pulse">
                                              <Loader2 size={10} className="animate-spin shrink-0" />
                                              <span>Last Supplier: Checking...</span>
                                            </div>
                                          );
                                        }
                                        if (!lastSup) return null;
                                        const poSupNorm = normalizeSupplierKey(supplier);
                                        const lastSupNorm = normalizeSupplierKey(lastSup);
                                        const isMatch = Boolean(poSupNorm && lastSupNorm && poSupNorm === lastSupNorm);
                                        const isMismatch = Boolean(poSupNorm && lastSupNorm && poSupNorm !== lastSupNorm);
                                        const tooltipText = [
                                          `Last Supplier: ${lastSup}`,
                                          item.last_po_no ? `Last PO: ${item.last_po_no}` : null,
                                          item.last_grn_no ? `GRN: ${item.last_grn_no}` : null,
                                          isMatch ? 'Matches current PO Supplier' : isMismatch ? 'Different from current PO Supplier' : 'Click Use to set as PO Supplier',
                                        ].filter(Boolean).join(' · ');

                                        return (
                                          <div
                                            title={tooltipText}
                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[10px] font-bold max-w-[265px] ${
                                              isMatch
                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                : isMismatch
                                                ? 'bg-amber-50 text-amber-900 border-amber-200'
                                                : 'bg-neutral-100 text-neutral-800 border-neutral-300'
                                            }`}
                                          >
                                            <Building2 size={10} className="shrink-0 opacity-80" />
                                            <span className="truncate">
                                              Last Supplier: <span className="font-black">{lastSup}</span>
                                            </span>
                                            {isMatch ? (
                                              <CheckCircle2 size={10} className="text-emerald-600 shrink-0" />
                                            ) : !isApproved ? (
                                              <button
                                                type="button"
                                                onClick={() => handleUseLastSupplier(lastSup)}
                                                className={`ml-0.5 px-1.5 py-0.2 rounded text-[9px] font-black uppercase tracking-wider shrink-0 transition-colors cursor-pointer ${
                                                  isMismatch
                                                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                                    : 'bg-neutral-900 hover:bg-neutral-800 text-white'
                                                }`}
                                                title={`Set PO Supplier to ${lastSup}`}
                                              >
                                                {isMismatch ? 'Switch' : 'Use'}
                                              </button>
                                            ) : null}
                                          </div>
                                        );
                                      })()}
                                    </>
                                  ) : item.is_new_item ? (
                                    <p className="text-[10px] font-black text-amber-600 uppercase tracking-wider">
                                      New Product · Not in any KTH branch yet
                                    </p>
                                  ) : null}
                                </div>
                              </div>

                              {/* Per-Row Dropdown: Close Look-Alike Candidates + Full ERP Search */}
                              {activeRowDropdown === idx && !isApproved && (
                                <div className="absolute left-5 top-14 w-80 sm:w-96 bg-white border border-neutral-200 rounded-2xl shadow-2xl z-40 overflow-hidden">
                                  <div className="p-2.5 bg-neutral-50 border-b border-neutral-200 flex items-center gap-2">
                                    <Search size={13} className="text-neutral-400 shrink-0" />
                                    <input
                                      type="text"
                                      autoFocus
                                      value={rowSearchQuery}
                                      onChange={(e) => setRowSearchQuery(e.target.value)}
                                      placeholder="Search item code or description..."
                                      className="w-full bg-transparent text-xs font-bold text-neutral-800 focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setActiveRowDropdown(null)}
                                      className="text-neutral-400 hover:text-neutral-700"
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>

                                  <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100">
                                    {/* 1. Suggested Similar Item Codes from OCR */}
                                    {!rowSearchQuery.trim() &&
                                      Array.isArray(item.candidates) &&
                                      item.candidates.length > 0 && (
                                        <div className="p-2 bg-amber-50/40">
                                          <p className="px-2 py-1 text-[9px] font-black text-amber-700 uppercase tracking-widest flex items-center gap-1">
                                            <Sparkles size={10} /> Similar Look-Alike Item Codes
                                          </p>
                                          {item.candidates.map((cand) => (
                                            <button
                                              key={`cand-${cand.item_code}`}
                                              type="button"
                                              onClick={() => handleSelectRowItem(idx, cand)}
                                              className={`w-full text-left px-2.5 py-2 rounded-xl hover:bg-amber-100/60 transition-colors flex items-center justify-between gap-2 ${
                                                cand.item_code === item.code ? 'bg-amber-100/80' : ''
                                              }`}
                                            >
                                              <div className="min-w-0">
                                                <span className="font-mono text-xs font-black text-neutral-900">
                                                  {cand.item_code}
                                                </span>
                                                <p className="text-[11px] font-bold text-neutral-600 truncate">
                                                  {cand.description || '—'}
                                                </p>
                                              </div>
                                              <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-700 shrink-0">
                                                {Math.round((cand.score || 0) * 100)}% match
                                              </span>
                                            </button>
                                          ))}
                                        </div>
                                      )}

                                    {/* Option to keep raw OCR code if different */}
                                    {item.ocr_code && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleSelectRowItem(idx, {
                                            item_code: item.ocr_code,
                                            description: item.ocr_name || item.name,
                                          })
                                        }
                                        className="w-full text-left px-3.5 py-2 hover:bg-neutral-100 text-xs font-bold text-neutral-800 flex items-center justify-between"
                                      >
                                        <span>Keep Original OCR Code: {item.ocr_code}</span>
                                        <span className="text-[9px] font-black uppercase">Raw OCR</span>
                                      </button>
                                    )}

                                    {/* 2. All / Searched Catalog Items */}
                                    <div>
                                      <p className="px-3.5 py-1.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest bg-neutral-50">
                                        {rowSearchQuery.trim() ? 'Search Results' : 'All ERP Items'}
                                      </p>
                                      {rowSearchQuery.trim() && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            openNewItemModal(rowSearchQuery.trim().toUpperCase());
                                            setActiveRowDropdown(null);
                                          }}
                                          className="w-full text-left px-3.5 py-2.5 bg-amber-50 hover:bg-amber-100 text-xs font-black text-amber-800 flex items-center justify-between border-b border-amber-200"
                                        >
                                          <span>+ Register "{rowSearchQuery.trim().toUpperCase()}" as New Product</span>
                                          <span className="text-[9px] uppercase font-bold text-amber-700 bg-white px-1.5 py-0.5 rounded border border-amber-300">New Item</span>
                                        </button>
                                      )}
                                      {rowSearchResults.map((catItem) => (
                                        <button
                                          key={`cat-${catItem.item_code}`}
                                          type="button"
                                          onClick={() => handleSelectRowItem(idx, catItem)}
                                          className="w-full text-left px-3.5 py-2 hover:bg-neutral-50 transition-colors flex items-center justify-between gap-2"
                                        >
                                          <div className="min-w-0">
                                            <span className="font-mono text-xs font-black text-neutral-800">
                                              {catItem.item_code}
                                            </span>
                                            <p className="text-[11px] font-semibold text-neutral-500 truncate">
                                              {catItem.description || '—'}
                                            </p>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* Column 2: Description */}
                            <td className="px-4 py-4">
                              <input
                                type="text"
                                disabled={isApproved}
                                value={item.name || ''}
                                onChange={(e) =>
                                  setItems((prev) =>
                                    prev.map((it, i) => (i === idx ? { ...it, name: e.target.value } : it))
                                  )
                                }
                                className="w-full px-3 py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-bold text-neutral-700 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                              />
                              {item.is_new_item && (!item.name || item.name.trim().toUpperCase() === (item.code || '').trim().toUpperCase()) && (
                                <p className="text-[10px] font-bold text-amber-600 mt-1 flex items-center gap-1">
                                  <AlertCircle size={10} className="shrink-0" />
                                  Enter descriptive name to register in ERP
                                </p>
                              )}
                              {item.ocr_name && item.ocr_name !== item.name && (
                                <p className="text-[10px] font-bold text-neutral-400 mt-1">
                                  OCR Desc: {item.ocr_name}
                                </p>
                              )}
                              {item.conflict_warning && (
                                <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-700 dark:text-amber-300 font-bold flex items-center gap-1.5 mt-1.5 animate-fadeIn">
                                  <AlertTriangle size={12} className="text-amber-600 shrink-0" />
                                  <span>{item.conflict_warning}</span>
                                </div>
                              )}
                            </td>

                            {/* Column 3: Ordered Qty + Sold Since Last + Clickable Stock Pill + OCR Qty Message Box */}
                            <td className="px-4 py-4">
                              <div className="space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  {(() => {
                                    const isZeroSoldLocked = strictQtyLimit && !item.is_new_item && sold === 0;
                                    return (
                                      <input
                                        type="number"
                                        min="0"
                                        max={strictQtyLimit && !item.is_new_item ? sold : undefined}
                                        disabled={isApproved || isZeroSoldLocked}
                                        value={item.ordered_qty ?? 0}
                                        onChange={(e) => handleQtyChange(idx, e.target.value)}
                                        className={`w-20 px-2.5 py-1.5 border rounded-xl text-center font-black text-sm focus:ring-2 focus:outline-none transition-all ${
                                          isZeroSoldLocked
                                            ? 'bg-neutral-100 text-neutral-400 border-neutral-200 cursor-not-allowed select-none shadow-inner'
                                            : isStocked
                                            ? 'bg-white border-red-300 text-red-900 focus:ring-red-500'
                                            : 'bg-white border-neutral-300 text-neutral-900 focus:ring-emerald-500'
                                        }`}
                                        title={
                                          isZeroSoldLocked
                                            ? 'Quantity locked to 0: 0 units sold since last PO (Admin Policy)'
                                            : undefined
                                        }
                                      />
                                    );
                                  })()}
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`text-[10px] font-black uppercase tracking-wider px-2 py-1 rounded-lg border whitespace-nowrap ${
                                        strictQtyLimit && !item.is_new_item && sold === 0
                                          ? 'bg-neutral-100 text-neutral-500 border-neutral-200'
                                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      }`}
                                    >
                                      Sold: {sold} {strictQtyLimit && !item.is_new_item && sold === 0 ? '(Locked)' : ''}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setStockBreakdownModal({ item, rowIndex: idx })}
                                      title="Click to view available stock across all KTH branches"
                                      className={`inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg border whitespace-nowrap transition-all cursor-pointer ${
                                        isStocked
                                          ? 'bg-red-100 hover:bg-red-200 text-red-700 border-red-300 ring-2 ring-red-500/15 shadow-xs'
                                          : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-600 border-neutral-200'
                                      }`}
                                    >
                                      <Package size={11} className={isStocked ? 'text-[#ee1c24] shrink-0' : 'text-neutral-500 shrink-0'} />
                                      <span>Stock: {totalStock}</span>
                                    </button>
                                  </div>
                                </div>

                                {/* OCR Qty Message Box when OCR qty > sold_since_last */}
                                {hasOcrQtyWarning && (
                                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-1.5 text-[10px] font-bold text-amber-800 leading-snug">
                                    <AlertCircle size={13} className="text-amber-600 shrink-0 mt-0.5" />
                                    <div>
                                      <span className="font-black">OCR Qty is {item.ocr_qty}</span>, but max orderable Qty is{' '}
                                      <span className="font-black underline">{sold}</span> because Sold Since Last is{' '}
                                      <span className="font-black">{sold}</span>.
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Column 4: Unit Price (Last Cost) + OCR Price Message Box */}
                            <td className="px-4 py-4">
                              <div className="space-y-1.5">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  disabled={isApproved}
                                  value={item.unit_price ?? 0}
                                  onChange={(e) => handlePriceChange(idx, e.target.value)}
                                  className="w-32 px-3 py-1.5 bg-white border border-neutral-300 rounded-xl text-right font-mono font-black text-neutral-900 text-xs focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                                />
                                <p className="text-[10px] font-bold text-neutral-400">
                                  ERP Last Cost: <span className="text-neutral-700 font-black">LKR {fmt(lastCost)}</span>
                                </p>

                                {/* OCR Price Message Box */}
                                {hasOcrPriceNote && (
                                  <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 flex items-start gap-1.5 text-[10px] font-bold text-blue-800 leading-snug">
                                    <Info size={13} className="text-blue-600 shrink-0 mt-0.5" />
                                    <div>
                                      <span className="font-black">OCR Price:</span> LKR {fmt(item.ocr_unit_price)}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* Column 5: Line Total */}
                            <td className="px-4 py-4 text-right font-mono font-black text-neutral-900 text-xs pt-6 tabular-nums">
                              {fmt(lineTotal)}
                            </td>

                            {/* Column 6: Remove Row */}
                            {!isApproved && (
                              <td className="px-3 py-4 text-center pt-5">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveRow(idx)}
                                  className="p-1.5 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                  title="Remove item"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {items.length > 0 && (
                    <tfoot className="bg-neutral-50 border-t border-neutral-200">
                      <tr>
                        <td
                          colSpan={4}
                          className="px-5 py-3.5 text-right text-xs font-black text-neutral-500 uppercase tracking-widest"
                        >
                          Estimated PO Total
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-sm font-black text-neutral-900 tabular-nums">
                          LKR {fmt(grandTotal)}
                        </td>
                        {!isApproved && <td></td>}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="p-4 sm:p-6 bg-white border-t border-neutral-100 flex flex-col-reverse sm:flex-row justify-between items-center gap-3 rounded-b-3xl shrink-0">
            <div className="text-[11px] font-bold text-neutral-400">
              {items.length} item{items.length !== 1 ? 's' : ''} ·{' '}
              {items.filter((i) => Number(i.ordered_qty) > 0).length} with Qty &gt; 0
            </div>

            {isApproved ? (
              <div className="flex items-center gap-2 px-5 py-2.5 bg-green-50 text-green-700 rounded-xl font-black text-sm uppercase tracking-wider">
                <CheckCircle2 size={18} />
                Approved (PO: {draft.official_po_number})
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-3 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2.5 font-black text-xs uppercase tracking-widest text-neutral-500 hover:text-neutral-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={saving || approving}
                  className="flex items-center gap-2 px-5 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-xl font-black text-xs uppercase tracking-widest transition-colors disabled:opacity-50"
                >
                  {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                  Save Draft
                </button>
                <button
                  type="button"
                  onClick={handleApprove}
                  disabled={approving || saving}
                  className="flex items-center gap-2 px-7 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl font-black text-xs uppercase tracking-widest transition-colors shadow-lg shadow-emerald-600/20"
                >
                  {approving ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  {approving ? 'Syncing to ERP...' : 'Approve & Sync to ERP'}
                </button>
              </div>
            )}
          </div>
        </motion.div>

        {/* ── Dialog: Register New Item in KTH Catalog ─────────────────────── */}
        {showNewItemModal && (
          <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-neutral-200 space-y-4">
              <div className="flex items-start justify-between gap-3 pb-2 border-b border-neutral-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shrink-0">
                    <AlertTriangle size={20} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-neutral-900 uppercase tracking-wider">
                      Register New Product in KTH Catalog
                    </h3>
                    <p className="text-[11px] font-bold text-neutral-400">
                      Step 1 of 2 · Double-check details to prevent catalog errors
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewItemModal(false)}
                  className="p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded-xl"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Notice */}
              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 leading-relaxed font-medium flex items-start gap-2">
                <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span><strong>Careful:</strong> This product code does not exist in Kandy Tyre House Master. Adding it will create a permanent new inventory master record in WebERP upon approval.</span>
              </div>

              {/* Look-Alike / Duplicate Detection Alert */}
              {(checkingSimilarity || newItemSimilarMatches.length > 0) && (
                <div
                  className={`p-3.5 rounded-2xl border space-y-2 ${
                    newItemSimilarityStatus === 'BLOCK'
                      ? 'bg-red-50/90 border-red-200'
                      : 'bg-neutral-50 border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={`text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 ${
                        newItemSimilarityStatus === 'BLOCK' ? 'text-red-700' : 'text-neutral-600'
                      }`}
                    >
                      <Info size={13} className={newItemSimilarityStatus === 'BLOCK' ? 'text-red-600' : 'text-neutral-500'} />
                      {newItemSimilarityStatus === 'BLOCK'
                        ? 'Duplicate Detected in Central Master Ledger:'
                        : 'Similar Existing Products in Central Master Ledger:'}
                    </p>
                    {checkingSimilarity && (
                      <span className="text-[10px] font-bold text-neutral-400 flex items-center gap-1">
                        <Loader2 size={11} className="animate-spin" /> Checking...
                      </span>
                    )}
                  </div>
                  {newItemSimilarityReason && (
                    <p className="text-[11px] font-semibold text-neutral-700 leading-snug">
                      {newItemSimilarityReason}
                    </p>
                  )}
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {newItemSimilarMatches.map((sim) => (
                      <button
                        key={sim.item_code}
                        type="button"
                        onClick={() => {
                          setShowNewItemModal(false);
                          handleAddItem(sim);
                        }}
                        className="w-full text-left p-2.5 rounded-xl bg-white border border-neutral-200 hover:border-emerald-500 hover:bg-emerald-50 transition-colors flex items-center justify-between text-xs group"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-black text-neutral-900">{sim.item_code}</span>
                            {sim.total_kth_stock !== undefined && (
                              <span
                                className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md ${
                                  Number(sim.total_kth_stock) > 0
                                    ? 'bg-red-100 text-red-700 border border-red-200'
                                    : 'bg-neutral-100 text-neutral-600'
                                }`}
                              >
                                Stock: {sim.total_kth_stock}
                              </span>
                            )}
                            {Number(sim.last_cost) > 0 && (
                              <span className="text-[9px] font-bold text-neutral-500">
                                Last Cost: LKR {Number(sim.last_cost).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-neutral-600 truncate block mt-0.5">{sim.description || '—'}</span>
                        </div>
                        <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest shrink-0 group-hover:underline">
                          Use Existing &rarr;
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Form Fields */}
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block mb-1">
                    Item Code <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={newItemForm.code}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setNewItemForm((prev) => ({ ...prev, code: val }));
                      setNewItemWarnConfirmed(false);
                      setNewItemError('');
                    }}
                    onBlur={(e) => {
                      const val = (e.target.value || '').trim().toUpperCase();
                      if (val) runNewItemSimilarityCheck(val, newItemForm.name);
                    }}
                    placeholder="e.g. S-4356"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl font-mono text-xs font-black text-neutral-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block mb-1">
                    Official Product Description <span className="text-red-500">* (Cannot be just the code)</span>
                  </label>
                  <input
                    type="text"
                    value={newItemForm.name}
                    onChange={(e) => {
                      setNewItemForm((prev) => ({ ...prev, name: e.target.value }));
                      setNewItemWarnConfirmed(false);
                      setNewItemError('');
                    }}
                    placeholder="e.g. Shock Absorber Front Right - Toyota Hilux"
                    className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-bold text-neutral-800 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-neutral-400 mt-1 font-medium">
                    Provide a clear English part description so the master catalog remains well-organized.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block mb-1">
                      Ordered Qty
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={newItemForm.qty}
                      onChange={(e) => setNewItemForm((prev) => ({ ...prev, qty: e.target.value }))}
                      className="w-full px-3.5 py-2 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-black text-neutral-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-neutral-500 uppercase tracking-wider block mb-1">
                      Purchase Cost (LKR)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={newItemForm.price}
                      onChange={(e) => setNewItemForm((prev) => ({ ...prev, price: e.target.value }))}
                      className="w-full px-3.5 py-2 bg-neutral-50 border border-neutral-200 rounded-xl font-mono text-xs font-black text-neutral-900 focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Error message */}
              {newItemError && (
                <div className="p-2.5 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-bold flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{newItemError}</span>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-neutral-100">
                <button
                  type="button"
                  onClick={() => setShowNewItemModal(false)}
                  className="px-4 py-2 font-bold text-xs text-neutral-500 hover:text-neutral-800 transition-colors"
                >
                  Cancel
                </button>
                {newItemSimilarityStatus === 'BLOCK' && newItemSimilarMatches.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewItemModal(false);
                      handleAddItem(newItemSimilarMatches[0]);
                    }}
                    className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black text-xs uppercase tracking-wider transition-colors shadow-md"
                  >
                    Use Existing Master Item ({newItemSimilarMatches[0].item_code})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleConfirmNewItem}
                    disabled={checkingSimilarity}
                    className="px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl font-black text-xs uppercase tracking-wider transition-colors shadow-md disabled:opacity-50"
                  >
                    {newItemWarnConfirmed ? 'Confirm & Add Anyway (Different Part)' : 'Confirm & Add to Purchase Order'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ── Dialog: Clickable Branch Stock Breakdown Window ───────────────── */}
        {stockBreakdownModal && (() => {
          const modalItem = items[stockBreakdownModal.rowIndex] || stockBreakdownModal.item;
          if (!modalItem) return null;
          const summary = getBranchStockSummary(modalItem);
          const hasStock = summary.totalStock > 0;
          const soldVal = Number(modalItem.sold_since_last ?? 0);
          const lastCostVal = Number(modalItem.last_cost ?? 0);
          const modalCodeKey = String(modalItem.code || '').trim().toUpperCase();
          const modalLoadingSup = Boolean(loadingLastSuppliers[modalCodeKey]);
          const modalLastSup = String(modalItem.last_supplier || '').trim();
          const modalSupMatches = Boolean(
            modalLastSup && normalizeSupplierKey(supplier) && normalizeSupplierKey(supplier) === normalizeSupplierKey(modalLastSup)
          );

          return (
            <div className="fixed inset-0 z-[75] bg-black/60 flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                className="bg-white rounded-xl max-w-lg w-full shadow-xl border border-neutral-200 overflow-hidden"
              >
                {/* Modal Header */}
                <div
                  className={`px-6 py-4 flex items-center justify-between text-white ${
                    hasStock
                      ? 'bg-gradient-to-r from-[#ee1c24] to-red-700'
                      : 'bg-gradient-to-r from-neutral-800 to-neutral-900'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                      <Package size={20} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-black tracking-tight bg-black/20 px-2.5 py-0.5 rounded-lg">
                          {modalItem.code}
                        </span>
                        <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-white/20">
                          Total Stock: {summary.totalStock}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-white/90 truncate mt-1">
                        {modalItem.name || '—'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStockBreakdownModal(null)}
                    className="p-1.5 bg-black/15 hover:bg-black/25 rounded-full transition-colors shrink-0"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Modal Body */}
                <div className="p-6 space-y-4">
                  {/* Alert / Status Banner */}
                  {hasStock ? (
                    <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-3">
                      <AlertTriangle size={18} className="text-[#ee1c24] shrink-0 mt-0.5" />
                      <div className="text-xs text-red-900 leading-relaxed">
                        <p className="font-black uppercase tracking-wider text-[#ee1c24]">
                          Already Available in KTH Inventory ({summary.totalStock} Unit{summary.totalStock !== 1 ? 's' : ''})
                        </p>
                        <p className="font-semibold mt-0.5">
                          This item is currently stocked in{' '}
                          <span className="font-black">
                            {summary.stockedBranches.map((b) => `${b.label} (${b.available_stock})`).join(', ')}
                          </span>
                          . Consider transferring stock between branches before ordering from the supplier.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-3">
                      <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                      <div className="text-xs text-emerald-900">
                        <p className="font-black uppercase tracking-wider text-emerald-700">
                          Zero Stock Across All Branches (Stock: 0)
                        </p>
                        <p className="font-semibold mt-0.5">
                          No KTH branch currently holds available inventory for this item. Safe to order.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Quick KPI Strip */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200 text-center">
                      <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest block">
                        Total KTH Stock
                      </span>
                      <span className={`text-lg font-black ${hasStock ? 'text-[#ee1c24]' : 'text-neutral-800'}`}>
                        {summary.totalStock}
                      </span>
                    </div>
                    <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200 text-center">
                      <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest block">
                        Sold Since Last PO
                      </span>
                      <span className="text-lg font-black text-emerald-700">{soldVal}</span>
                    </div>
                    <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200 text-center">
                      <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest block">
                        ERP Last Cost
                      </span>
                      <span className="text-sm font-mono font-black text-neutral-800 mt-1 block">
                        LKR {fmt(lastCostVal)}
                      </span>
                    </div>
                  </div>

                  {/* Last Supplier & PO Context Bar */}
                  {(modalItem.last_po_date || modalLastSup || modalLoadingSup) && (
                    <div className="px-4 py-3 rounded-xl bg-neutral-50 border border-neutral-200 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest flex items-center gap-1">
                          <Building2 size={10} aria-hidden="true" /> Last Supplier
                        </span>
                        {modalLoadingSup && !modalLastSup ? (
                          <span className="text-xs font-bold text-neutral-700 flex items-center gap-1.5 mt-0.5">
                            <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Checking ERP GRN history...
                          </span>
                        ) : (
                          <p className="text-xs font-black text-neutral-900 truncate mt-0.5">
                            {modalLastSup || 'Not recorded'}
                          </p>
                        )}
                        <p className="text-[10px] font-semibold text-neutral-500 mt-0.5">
                          {modalItem.last_po_date ? `Last PO: ${modalItem.last_po_date}` : 'No PO date'}
                          {modalItem.last_po_no ? ` (${modalItem.last_po_no})` : ''}
                          {modalItem.last_grn_no ? ` · ${modalItem.last_grn_no}` : ''}
                        </p>
                      </div>
                      {modalLastSup && !isApproved && !modalSupMatches && (
                        <button
                          type="button"
                          onClick={() => handleUseLastSupplier(modalLastSup)}
                          className="px-3 py-1.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider shrink-0 transition-colors kth-focus-ring"
                        >
                          Use Supplier
                        </button>
                      )}
                      {modalSupMatches && (
                        <span className="erp-badge bg-emerald-50 text-emerald-800 border-emerald-200 shrink-0">
                          <CheckCircle2 size={11} aria-hidden="true" /> Matches PO
                        </span>
                      )}
                    </div>
                  )}

                  {/* Branch-by-Branch Stock Table */}
                  <div className="rounded-2xl border border-neutral-200 overflow-hidden">
                    <div className="px-4 py-2.5 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between">
                      <span className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">
                        Branch Location
                      </span>
                      <span className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">
                        Available Count
                      </span>
                    </div>
                    <div className="divide-y divide-neutral-100 max-h-60 overflow-y-auto">
                      {summary.breakdownList.map((b) => {
                        const bHasStock = b.available_stock > 0;
                        const isNegativeRaw = b.raw_erp_stock < 0;
                        return (
                          <div
                            key={b.key}
                            className={`px-4 py-3 flex items-center justify-between ${
                              bHasStock ? 'bg-red-50/50' : 'bg-white'
                            }`}
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className={`text-xs font-black ${bHasStock ? 'text-red-900' : 'text-neutral-800'}`}>
                                  {b.label}
                                </span>
                                {b.is_sandbox && (
                                  <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                    Sandbox
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] font-semibold text-neutral-400 mt-0.5">
                                {b.last_po_date ? `Last PO: ${b.last_po_date}` : 'No recent PO'}
                                {b.last_cost > 0 ? ` · Cost: LKR ${fmt(b.last_cost)}` : ''}
                                {isNegativeRaw ? ` · (ERP Ledger: ${b.raw_erp_stock})` : ''}
                              </p>
                            </div>
                            <span
                              className={`px-3 py-1 rounded-xl font-mono text-xs font-black border ${
                                bHasStock
                                  ? 'bg-red-100 text-[#ee1c24] border-red-300 shadow-xs'
                                  : 'bg-neutral-100 text-neutral-500 border-neutral-200'
                              }`}
                            >
                              Stock: {b.available_stock}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="px-6 py-4 bg-neutral-50 border-t border-neutral-200 flex items-center justify-between gap-3">
                  {!isApproved ? (
                    <button
                      type="button"
                      onClick={() => {
                        handleRemoveRow(stockBreakdownModal.rowIndex);
                        setStockBreakdownModal(null);
                        toast.info(`Removed "${modalItem.code}" from Purchase Order.`);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-black text-xs uppercase tracking-wider transition-colors"
                    >
                      <Trash2 size={14} />
                      Remove Item from PO
                    </button>
                  ) : (
                    <div />
                  )}
                  <button
                    type="button"
                    onClick={() => setStockBreakdownModal(null)}
                    className="px-5 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl font-black text-xs uppercase tracking-wider transition-colors"
                  >
                    Close
                  </button>
                </div>
              </motion.div>
            </div>
          );
        })()}

        {/* ── Dialog: Unified Pre-Approval Confirmation (Already Stocked Items & New Items) ── */}
        {showApprovalConfirmModal && (() => {
          const stockedItemsInOrder = items.filter(
            (i) => Number(i.ordered_qty) > 0 && getBranchStockSummary(i).totalStock > 0
          );
          const unstockedPositiveItems = items.filter(
            (i) => Number(i.ordered_qty) > 0 && getBranchStockSummary(i).totalStock === 0
          );
          const newItemsInOrder = items.filter((i) => i.is_new_item && Number(i.ordered_qty) > 0);
          const hasStockWarning = stockedItemsInOrder.length > 0;

          return (
            <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl max-w-xl w-full p-6 shadow-xl border border-neutral-200 space-y-4 max-h-[90vh] overflow-y-auto">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                        hasStockWarning
                          ? 'bg-red-50 border-red-200 text-[#ee1c24]'
                          : 'bg-amber-50 border-amber-200 text-amber-600'
                      }`}
                    >
                      <AlertTriangle size={22} />
                    </div>
                    <div>
                      <h4 className="text-sm sm:text-base font-black text-neutral-900 uppercase tracking-tight">
                        {hasStockWarning
                          ? 'Are You Sure You Want to Re-Order Stocked Items?'
                          : 'Confirm New Master Products Creation'}
                      </h4>
                      <p className="text-[11px] font-bold text-neutral-400">
                        Pre-Approval Inventory &amp; Governance Check before webERP Sync
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowApprovalConfirmModal(false)}
                    className="p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 rounded-xl"
                  >
                    <X size={18} />
                  </button>
                </div>

                {/* Section 1: Already-Stocked Items Warning */}
                {hasStockWarning && (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 leading-relaxed font-medium flex items-start gap-2">
                      <AlertTriangle size={15} className="text-[#ee1c24] shrink-0 mt-0.5" aria-hidden="true" />
                      <span><strong>Stock Already Available:</strong> You are about to order{' '}
                      <strong>{stockedItemsInOrder.length} item(s)</strong> that already have physical stock available across KTH branches:</span>
                    </div>

                    <div className="bg-red-50/40 rounded-2xl p-3 border border-red-200 max-h-52 overflow-y-auto divide-y divide-red-200/60">
                      {stockedItemsInOrder.map((it) => {
                        const sInfo = getBranchStockSummary(it);
                        return (
                          <div key={it.code} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-black text-red-950">{it.code}</span>
                                <span className="px-2 py-0.5 rounded-md bg-red-100 text-[#ee1c24] border border-red-300 font-black text-[10px] uppercase">
                                  Stock: {sInfo.totalStock}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 font-black text-[10px] uppercase">
                                  Sold: {Number(it.sold_since_last ?? 0)}
                                </span>
                              </div>
                              <p className="text-[11px] text-neutral-700 font-bold truncate mt-0.5">{it.name}</p>
                              <p className="text-[10px] font-bold text-red-700 mt-0.5">
                                Available in: {sInfo.stockedBranches.map((b) => `${b.label} (${b.available_stock})`).join(', ')}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-xs font-black text-neutral-900 block">
                                Order Qty: {it.ordered_qty}
                              </span>
                              <span className="text-[10px] font-mono font-bold text-neutral-500">
                                LKR {fmt((Number(it.ordered_qty) || 0) * (Number(it.unit_price) || 0))}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Section 2: New Master Items Warning (if any) */}
                {newItemsInOrder.length > 0 && (
                  <div className="space-y-2.5 pt-1">
                    <p className="text-xs text-neutral-600 leading-relaxed font-medium">
                      This Purchase Order also contains <strong>{newItemsInOrder.length} new product(s)</strong> that will be created in KTH Master upon approval:
                    </p>
                    <div className="bg-amber-50/50 rounded-2xl p-3 border border-amber-200 max-h-36 overflow-y-auto divide-y divide-amber-200/60">
                      {newItemsInOrder.map((it) => (
                        <div key={it.code} className="py-2 first:pt-0 last:pb-0 text-xs">
                          <span className="font-mono font-black text-neutral-900">{it.code}</span>
                          <p className="text-[11px] text-neutral-600 font-bold truncate mt-0.5">{it.name}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setShowApprovalConfirmModal(false)}
                    className="px-4 py-2.5 font-bold text-xs text-neutral-600 hover:text-neutral-900 transition-colors"
                  >
                    Cancel &amp; Review PO
                  </button>

                  {hasStockWarning && unstockedPositiveItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setItems(unstockedPositiveItems);
                        setShowApprovalConfirmModal(false);
                        executeApprove(unstockedPositiveItems);
                      }}
                      className="px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 rounded-xl font-black text-xs uppercase tracking-wider transition-colors"
                    >
                      Exclude Stocked &amp; Approve Rest ({unstockedPositiveItems.length})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowApprovalConfirmModal(false);
                      executeApprove();
                    }}
                    className={`px-5 py-2.5 text-white rounded-xl font-black text-xs uppercase tracking-wider transition-colors shadow-lg ${
                      hasStockWarning
                        ? 'bg-[#ee1c24] hover:bg-red-700 shadow-red-600/20'
                        : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                    }`}
                  >
                    {hasStockWarning ? 'Yes, Order Stocked Items Anyway' : 'Confirm & Sync to ERP'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </AnimatePresence>
  );
};

export default DraftPOReviewModal;
