import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Pencil, Save, FileText, Package, Sliders, Loader2, AlertCircle, AlertTriangle, CheckCircle2, RefreshCw, Send, ChevronRight, Tag, Percent, Truck, Receipt, ClipboardList, Activity, ArrowRight, CreditCard } from 'lucide-react';
import { toast } from 'react-toastify';

const API = '/api';

const getAuthHeaders = (includeJson = true) => {
  const token = localStorage.getItem('token');
  const h = {};
  if (includeJson) h['Content-Type'] = 'application/json';
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
};

const fmt = (val, currency = 'LKR') =>
  val != null ? `${currency} ${Number(val).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—';

// Normalize item codes for fuzzy comparison — strips slashes, hyphens, spaces
// so OCR typos like SE-T521/RL vs SE-T521R/L both become SET521RL
const normalizeCode = (code) => (code || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();

const visualCanonicalText = (val) =>
  String(val || '')
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/S/g, '5')
    .replace(/B/g, '8')
    .replace(/Z/g, '2');

const visualCanonicalCode = (code) => visualCanonicalText(normalizeCode(code));

const stripRlSuffix = (normCode) =>
  normCode.length > 5 && normCode.endsWith('RL') ? normCode.slice(0, -2) : normCode;

const escapeRegExp = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Check whether a KTH PO item code appears as a standalone token inside plain free text
// (no brackets required). Supports separator variations (-, /, ., _, (, ), =, [, ], spaces)
// and optional R/L suffix, while preventing partial collisions like 'C-110' matching 'C-1100' or 'XC-110'.
const containsCodeBounded = (haystack, poCode, visual = false) => {
  let codeNorm = normalizeCode(poCode);
  const minLen = visual ? 4 : 3;
  if (codeNorm.length < minLen) return false;

  let textUp = String(haystack || '').toUpperCase();
  if (!textUp.trim()) return false;

  // Direct boundary-safe literal check for verbatim ERP stock codes containing punctuation
  // (e.g. 'TOYOTA10W30(1L)', '00803-(555)', '1M=CAK4553')
  if (!visual) {
    const rawTrimmed = String(poCode || '').trim().toUpperCase();
    if (rawTrimmed && /[^A-Z0-9\s\-/._]/.test(rawTrimmed)) {
      const rawRegex = new RegExp(`(?<![A-Z0-9])${escapeRegExp(rawTrimmed)}(?![A-Z0-9]|\\.\\d)`);
      if (rawRegex.test(textUp)) return true;
    }
  }

  let rlSuffix = '';
  if (visual) {
    codeNorm = visualCanonicalText(codeNorm);
    textUp = visualCanonicalText(textUp);
    if (codeNorm.length >= 4) {
      rlSuffix = '(?:[\\s\\-/._]{0,2}(?:R\\s*/?\\s*1|1\\s*/?\\s*R))?';
    }
  } else if (codeNorm.length >= 4) {
    rlSuffix = '(?:[\\s\\-/._]{0,2}(?:R\\s*/?\\s*L|L\\s*/?\\s*R))?';
  }

  const sepPat = codeNorm.split('').map(escapeRegExp).join('[\\s\\-/._()=\\[\\]]{0,3}');
  const regex = new RegExp(`(?<![A-Z0-9])${sepPat}${rlSuffix}(?![A-Z0-9]|\\.\\d|[\\)\\]][A-Z0-9])`);
  return regex.test(textUp);
};

const isNumericOrSerialHeader = (headerLower) => {
  const h = String(headerLower || '').trim().toLowerCase();
  if (!h) return false;
  const exactSet = new Set([
    '#', 'no', 'no.', 'sr', 'sr.', 's.no', 's/n', 'sl', 'sl.', 'line', 'ln',
    'qty', 'quantity', 'uom', 'unit', 'units', 'pcs', 'cts', 'cts.', 'cents',
    'rs', 'rs.', 'lkr', '@', 'dis', 'disc', 'disc%'
  ]);
  if (exactSet.has(h)) return true;
  const numericKeywords = [
    'qty', 'quantity', 'price', 'rate', 'cost', 'disc', 'dis.%', 'dis%',
    'amount', 'total', 'value', 'tax', 'vat', 'net', 'gross', 'subtotal'
  ];
  if (numericKeywords.some((kw) => h.includes(kw))) return true;
  if (h.startsWith('rs.') || h.startsWith('rs ') || h.startsWith('@')) return true;
  return false;
};

const detectInvoiceTableColumns = (headers = []) => {
  const hLow = headers.map((h) => String(h || '').toLowerCase().trim());
  let codeIdx = hLow.findIndex((h) => h.includes('part') || h.includes('code') || h.includes('sku'));
  if (codeIdx === -1) {
    codeIdx = hLow.findIndex((h) => (h.includes('item') && !h.includes('desc')) || h.includes('ref'));
  }
  const descIdx = hLow.findIndex((h) => h.includes('desc') || h.includes('name') || h.includes('particular'));
  const textIndices = hLow
    .map((h, i) => (!isNumericOrSerialHeader(h) ? i : -1))
    .filter((i) => i !== -1);

  return { hLow, codeIdx, descIdx, textIndices };
};

// Unified Tier 0–3 linker between an invoice line item and ERP PO items (all PO types).
// Mirrors backend _match_invoice_item_to_erp_po 1:1.
const matchInvoiceLineToErpPo = (invCode, invDesc, erpPoItems, options = {}) => {
  if (!Array.isArray(erpPoItems) || erpPoItems.length === 0) return null;

  const { learnedMappings = {}, extraTexts = [] } = options || {};
  const rawCodeStr = String(invCode || '').trim();
  let cNorm = normalizeCode(rawCodeStr);
  // Ignore 1-2 digit row numbers (e.g. "1", "2") when OCR places the line index into code
  if (/^\d{1,2}$/.test(cNorm)) {
    cNorm = '';
  }

  const cVis = cNorm ? visualCanonicalCode(cNorm) : '';
  const cBase = stripRlSuffix(cNorm);

  const sortedPoItems = [...erpPoItems]
    .filter((it) => it && normalizeCode(it.code))
    .sort((a, b) => normalizeCode(b.code).length - normalizeCode(a.code).length);

  const itemsWithPart = [...erpPoItems]
    .filter((it) => it && normalizeCode(it.part_number).length >= 3)
    .sort((a, b) => normalizeCode(b.part_number).length - normalizeCode(a.part_number).length);

  // Tier 0: Auto-learned supplier part number mapping
  if (learnedMappings && typeof learnedMappings === 'object' && cNorm) {
    const rawUpper = rawCodeStr.toUpperCase();
    let mappedErpCode = learnedMappings[rawUpper];
    if (!mappedErpCode) {
      for (const [k, v] of Object.entries(learnedMappings)) {
        if (normalizeCode(k) === cNorm) {
          mappedErpCode = v;
          break;
        }
      }
    }
    if (mappedErpCode) {
      const mappedNorm = normalizeCode(mappedErpCode);
      const found = sortedPoItems.find((erpIt) => normalizeCode(erpIt.code) === mappedNorm);
      if (found) return found;
    }
  }

  // Tier 1: Exact normalized or OCR visual canonical code match
  if (cNorm) {
    for (const erpIt of sortedPoItems) {
      const ec = normalizeCode(erpIt.code);
      const ecVis = visualCanonicalCode(ec);
      if (cNorm === ec || (cNorm.length >= 4 && cVis && cVis === ecVis)) return erpIt;
    }
    for (const erpIt of itemsWithPart) {
      const pn = normalizeCode(erpIt.part_number);
      const pnVis = visualCanonicalCode(pn);
      if (cNorm === pn || (cNorm.length >= 4 && cVis && cVis === pnVis)) return erpIt;
    }
  }

  // Tier 2: Word/token-bounded PO code scan across Description, all extra row text cells, and multi-word code
  const searchTexts = [];
  for (const t of [invDesc, ...(extraTexts || []), cNorm ? rawCodeStr : '']) {
    const ts = String(t || '').trim();
    if (ts && !searchTexts.includes(ts)) searchTexts.push(ts);
  }

  if (searchTexts.length > 0) {
    // Pass 2a: Exact word-bounded match (supports >= 3-char KTH codes, plain text without brackets)
    for (const erpIt of sortedPoItems) {
      if (searchTexts.some((txt) => containsCodeBounded(txt, erpIt.code, false))) return erpIt;
    }
    for (const erpIt of itemsWithPart) {
      if (searchTexts.some((txt) => containsCodeBounded(txt, erpIt.part_number, false))) return erpIt;
    }

    // Pass 2b: OCR visual look-alike word-bounded match (min 4 chars)
    for (const erpIt of sortedPoItems) {
      if (searchTexts.some((txt) => containsCodeBounded(txt, erpIt.code, true))) return erpIt;
    }
    for (const erpIt of itemsWithPart) {
      if (searchTexts.some((txt) => containsCodeBounded(txt, erpIt.part_number, true))) return erpIt;
    }
  }

  // Tier 3: Safe fallbacks (R/L base equality, glued brand prefix >= 5 chars, Immediate Sales PO desc)
  if (cNorm && cNorm.length >= 4) {
    for (const erpIt of sortedPoItems) {
      const ec = normalizeCode(erpIt.code);
      if (ec.length < 4) continue;
      const ecBase = stripRlSuffix(ec);
      if (cBase && ecBase && cBase === ecBase) return erpIt;
      if (ec.length >= 5 && /[A-Z]/.test(ec) && (cNorm.endsWith(ec) || (ecBase.length >= 5 && cBase.endsWith(ecBase)))) {
        return erpIt;
      }
    }
    for (const erpIt of itemsWithPart) {
      const pn = normalizeCode(erpIt.part_number);
      const pnBase = stripRlSuffix(pn);
      if (pn.length >= 4 && cBase && pnBase && cBase === pnBase) return erpIt;
    }
    for (const erpIt of erpPoItems) {
      if (!erpIt || !erpIt.name) continue;
      if (containsCodeBounded(erpIt.name, rawCodeStr, false) || containsCodeBounded(erpIt.name, rawCodeStr, true)) {
        return erpIt;
      }
    }
  }

  // Tier 3b: 1-to-1 single-item Immediate Sales PO token overlap fallback
  if (erpPoItems.length === 1) {
    const singleIt = erpPoItems[0];
    if (
      singleIt &&
      (singleIt.po_type === 'IMMEDIATE_SALES' || singleIt.part_number || singleIt.manager_number)
    ) {
      const invTokens = searchTexts
        .join(' ')
        .toUpperCase()
        .split(/[^A-Z0-9]+/)
        .filter((t) => t.length >= 3);
      const poHaystack = `${singleIt.code || ''} ${singleIt.name || ''} ${singleIt.part_number || ''} ${singleIt.item_name || ''} ${singleIt.item || ''}`.toUpperCase();
      if (invTokens.some((tok) => poHaystack.includes(tok))) {
        return singleIt;
      }
    }
  }

  return null;
};

// Evaluate PO linking for every row of an invoice against a loaded ERP PO.
// Returns { active, rowMatches, unlinkedRows }.
const evaluateInvoicePoLinking = (ocrData, erpPo) => {
  const poItems = erpPo?.items;
  if (!ocrData || !Array.isArray(poItems) || poItems.length === 0) {
    return { active: false, rowMatches: [], unlinkedRows: [] };
  }

  const learnedMappings = erpPo?.learned_mappings || {};
  const rowMatches = [];
  const unlinkedRows = [];

  if (Array.isArray(ocrData.table_headers) && ocrData.table_headers.length > 0 && Array.isArray(ocrData.table_rows) && ocrData.table_rows.length > 0) {
    const { codeIdx, descIdx, textIndices } = detectInvoiceTableColumns(ocrData.table_headers);
    ocrData.table_rows.forEach((row, rIdx) => {
      const cells = row?.cells || [];
      const rawCode = codeIdx >= 0 && codeIdx < cells.length ? String(cells[codeIdx] || '').trim() : '';
      const desc = descIdx >= 0 && descIdx < cells.length ? String(cells[descIdx] || '').trim() : '';
      const extraTexts = textIndices
        .filter((i) => i < cells.length && i !== codeIdx && i !== descIdx)
        .map((i) => String(cells[i] || '').trim())
        .filter(Boolean);

      if (!rawCode && !desc && extraTexts.length === 0) {
        rowMatches.push(null);
        return;
      }
      const matched = matchInvoiceLineToErpPo(rawCode, desc, poItems, { learnedMappings, extraTexts });
      rowMatches.push(matched);
      if (!matched) {
        unlinkedRows.push({
          rowNumber: rIdx + 1,
          code: rawCode,
          description: desc || extraTexts[0] || '',
        });
      }
    });
  } else if (Array.isArray(ocrData.item_list) && ocrData.item_list.length > 0) {
    ocrData.item_list.forEach((item, rIdx) => {
      const rawCode = String(item?.code || '').trim();
      const desc = String(item?.name || '').trim();
      const extraTexts = [item?.oem_number, item?.part_no, item?.part_number, item?.remarks]
        .map((v) => String(v || '').trim())
        .filter(Boolean);

      if (!rawCode && !desc && extraTexts.length === 0) {
        rowMatches.push(null);
        return;
      }
      const matched = matchInvoiceLineToErpPo(rawCode, desc, poItems, { learnedMappings, extraTexts });
      rowMatches.push(matched);
      if (!matched) {
        unlinkedRows.push({
          rowNumber: rIdx + 1,
          code: rawCode,
          description: desc,
        });
      }
    });
  }

  return { active: true, rowMatches, unlinkedRows };
};

const normalizeSupplierName = (name) => {
  if (!name) return '';
  return String(name)
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const stripSupplierCorpSuffix = (normName) => {
  let s = normName;
  const suffixes = [
    ' PRIVATE LIMITED',
    ' PVT LIMITED',
    ' PRIVATE LTD',
    ' PVT LTD',
    ' LIMITED',
    ' LTD',
    ' COMPANY',
    ' CORP',
    ' INC',
    ' CO',
  ];
  for (const sfx of suffixes) {
    if (s.endsWith(sfx)) {
      s = s.slice(0, -sfx.length).trim();
    }
  }
  return s;
};

const findMatchingSystemSupplier = (ocrSupplierName, suppliersList, branch) => {
  const raw = String(ocrSupplierName || '').trim();
  if (!raw || ['UNKNOWN', 'UNKNOWN SUPPLIER', 'N/A', 'NONE', 'NULL', '-'].includes(raw.toUpperCase())) {
    return null;
  }
  if (!Array.isArray(suppliersList) || suppliersList.length === 0) return null;

  const targetNorm = normalizeSupplierName(raw);
  const targetBase = stripSupplierCorpSuffix(targetNorm);
  if (!targetNorm || targetNorm.length < 3) return null;

  const prefBranch = String(branch || '').trim().toLowerCase();
  const branchRank = (sup) => {
    const sb = String(sup?.branch || '').trim().toLowerCase();
    if (prefBranch && sb === prefBranch) return 2;
    if (sb === 'spareparts' || sb === 'legacy_old_spareparts') return 1;
    return 0;
  };

  const exactMatches = [];
  const baseMatches = [];

  for (const sup of suppliersList) {
    const sName = String(sup?.name || '').trim();
    if (!sName) continue;
    const sNorm = normalizeSupplierName(sName);
    const sBase = stripSupplierCorpSuffix(sNorm);
    if (sNorm === targetNorm) {
      exactMatches.push(sup);
    } else if (targetBase && targetBase.length >= 4 && sBase === targetBase) {
      baseMatches.push(sup);
    }
  }

  const candidates = exactMatches.length > 0 ? exactMatches : baseMatches;
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => branchRank(b) - branchRank(a));
  return candidates[0];
};

const isDiscountHeader = (headerStr) => {
  const lower = String(headerStr || '').toLowerCase().trim();
  return (
    (lower.includes('disc') || lower.includes('dis%') || lower.includes('dis.%') || lower === 'dis') &&
    lower !== 'discounted price'
  );
};

const isPriceHeader = (headerStr) => {
  const h = String(headerStr || '').toLowerCase().trim();
  return (
    (h.includes('price') || h.includes('rate') || h.includes('unit price') || h.includes('unit rate') || h.includes('unit cost') || h === '@' || h.startsWith('@')) &&
    !h.includes('discounted')
  );
};

const isAmountHeader = (headerStr) => {
  const h = String(headerStr || '').toLowerCase().trim();
  return (
    h.includes('amount') ||
    h.includes('total') ||
    h.includes('value') ||
    ['rs', 'rs.', 'lkr', 'rs. / cts.'].includes(h) ||
    h.startsWith('rs.') ||
    h.startsWith('rs ')
  );
};

const isCtsHeader = (headerStr) => ['cts', 'cts.', 'cents'].includes(String(headerStr || '').toLowerCase().trim());

const parseNum = (val) => {
  const s = String(val ?? '').trim();
  if (!s || ['—', '-', '--', 'n/a', 'null'].includes(s.toLowerCase())) return 0;
  return parseFloat(s.replace(/,/g, '')) || 0;
};

const getHeaderDiscountInfo = (ocrObj, lineSumOverride = null) => {
  const rawHd = parseNum(ocrObj?.header_discount);
  const hdType = String(ocrObj?.header_discount_type || '').toUpperCase();
  const hdNote = String(ocrObj?.header_discount_note || '').trim();
  const pctFromNote = hdNote.match(/(\d+(?:\.\d+)?)\s*%/);
  const isPercent =
    hdType === 'PERCENT' ||
    String(ocrObj?.header_discount || '').includes('%') ||
    (rawHd > 0 && rawHd < 100 && Boolean(pctFromNote) && parseFloat(pctFromNote[1]) === rawHd);
  const grossBase =
    lineSumOverride != null && lineSumOverride > 0
      ? lineSumOverride
      : parseNum(ocrObj?.subtotal);
  let amount = rawHd;
  if (isPercent && rawHd > 0 && rawHd < 100) {
    if (ocrObj?.header_discount_amount != null && lineSumOverride == null) {
      amount = parseNum(ocrObj.header_discount_amount);
    } else {
      amount = grossBase > 0 ? Math.round((grossBase * rawHd) / 100 * 100) / 100 : 0;
    }
  }
  return {
    rawHd,
    isPercent,
    percentValue: isPercent ? rawHd : null,
    amount,
    note: hdNote,
  };
};

const parseCompositeAmount = (cells, totalIdx, ctsIdx) => {
  if (totalIdx < 0 || totalIdx >= (cells || []).length) return 0;
  let amt = parseNum(cells[totalIdx]);
  if (ctsIdx >= 0 && ctsIdx < cells.length && amt === Math.trunc(amt)) {
    const ctsVal = parseNum(cells[ctsIdx]);
    if (ctsVal > 0) {
      amt = Math.round((amt + (ctsVal >= 1 ? ctsVal / 100 : ctsVal)) * 100) / 100;
    }
  }
  return amt;
};

const NullableRow = ({ label, value, currency, icon: Icon, className = '' }) => {
  if (value == null) return null;
  return (
    <div className={`flex justify-between items-center py-2 ${className}`}>
      <span className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase tracking-wider">
        {Icon && <Icon size={13} />}{label}
      </span>
      <span className="text-sm font-black text-neutral-800 tabular-nums">{fmt(value, currency)}</span>
    </div>
  );
};

// ── Tab 1: Invoice Data ──────────────────────────────────────────────────────
const InvoiceDataTab = ({
  ocr,
  isEditing,
  editedOcr,
  setEditedOcr,
  invoice,
  onUpdateInvoice,
  erpPo,
  erpPoLoading,
  erpPoError,
  onRetryFetchPo,
  linkingResult,
  unlinkedWarning,
}) => {
  const [suppliers, setSuppliers] = useState([]);
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [autoMatchedOnceForId, setAutoMatchedOnceForId] = useState(null);

  useEffect(() => {
    fetch('/api/v2/suppliers', { headers: getAuthHeaders(false) })
      .then(res => res.json())
      .then((list) => {
        if (!Array.isArray(list)) return;
        const seen = new Set();
        const deduped = [];
        for (const s of list) {
          const key = String(s.id || s.name || '').trim().toUpperCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          deduped.push(s);
        }
        setSuppliers(deduped);
      })
      .catch(() => {});
  }, []);

  const handleSupplierIdChange = async (id, listOverride = null, isAuto = false) => {
    setSavingSupplier(true);
    try {
      const pool = listOverride || suppliers;
      const selected = pool.find(s => String(s.id) === String(id));
      const erp_id = selected ? selected.erp_id : null;
      const erp_name = selected ? selected.name : null;
      
      const res = await fetch(`/api/v2/supplier-invoices/${invoice.id}/supplier`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ 
          supplier_id: id || null,
          erp_supplier_id: erp_id,
          erp_supplier_name: erp_name
        })
      });
      if (!res.ok) throw new Error('Failed to assign supplier');
      const updatedInvoice = await res.json();
      if (onUpdateInvoice) onUpdateInvoice(updatedInvoice);
      if (isAuto) {
        toast.info(`Official System Supplier auto-assigned: ${erp_name}`);
      } else {
        toast.success('Supplier assigned successfully.');
      }
    } catch (e) {
      if (!isAuto) toast.error(e.message);
    } finally {
      setSavingSupplier(false);
    }
  };

  // Automatically assign Official System Supplier if OCR supplier name matches system list
  useEffect(() => {
    if (!invoice?.id || invoice?.supplier_id || suppliers.length === 0) return;
    if (autoMatchedOnceForId === invoice.id) return;

    const ocrSupName = (isEditing ? editedOcr?.supplier : ocr?.supplier) || ocr?.supplier;
    setAutoMatchedOnceForId(invoice.id);
    const matched = findMatchingSystemSupplier(ocrSupName, suppliers, invoice?.branch);
    if (matched && matched.id) {
      handleSupplierIdChange(matched.id, suppliers, true);
    }
  }, [invoice?.id, invoice?.supplier_id, suppliers, ocr?.supplier]);

  if (!ocr) return <div className="p-8 text-center text-neutral-400 text-sm font-bold">No OCR data available.</div>;

  const data = isEditing ? editedOcr : ocr;
  const currency = data.currency || 'LKR';
  const hasDiscount = data.header_discount != null;
  const hasTax = data.tax != null;
  const hasShipping = data.shipping != null;

  const handleChange = (f, v) => {
    setEditedOcr(p => {
      const next = { ...p, [f]: v };
      if (['tax', 'shipping', 'header_discount', 'header_discount_type'].includes(f)) {
        const sub = parseNum(next.subtotal);
        const hdInfo = getHeaderDiscountInfo(next);
        next.header_discount_amount = hdInfo.amount > 0 ? hdInfo.amount : null;
        const tax = parseNum(next.tax);
        const ship = parseNum(next.shipping);
        next.grand_total = (sub - hdInfo.amount + tax + ship).toFixed(2);
      }
      return next;
    });
  };

  // Derive the display table from whichever format is available
  const buildTable = () => {
    // Prefer new dynamic format
    if (data.table_headers && Array.isArray(data.table_headers) && data.table_headers.length > 0 &&
        data.table_rows && Array.isArray(data.table_rows) && data.table_rows.length > 0) {
      
      let headers = [...data.table_headers];
      let rows = [...data.table_rows];

      // Clean up any previously injected duplicate empty 'Disc%' column if 'Dis.%' already exists
      const allDiscIndices = headers
        .map((h, i) => (isDiscountHeader(h) ? i : -1))
        .filter((i) => i !== -1);
      if (allDiscIndices.length > 1) {
        const emptyDupIdx = allDiscIndices.find(
          (colIdx) =>
            headers[colIdx].toLowerCase() === 'disc%' &&
            rows.every((r) => !r.cells || !String(r.cells[colIdx] || '').trim())
        );
        if (emptyDupIdx !== undefined) {
          headers.splice(emptyDupIdx, 1);
          rows = rows.map((r) => {
            const cells = [...(r.cells || [])];
            if (emptyDupIdx < cells.length) cells.splice(emptyDupIdx, 1);
            return { ...r, cells };
          });
        }
      }

      const discIdx = headers.findIndex((h) => isDiscountHeader(h));
      if (discIdx === -1) {
          const priceIdx = headers.findIndex((h) => isPriceHeader(h));
          const insertIdx = priceIdx !== -1 ? priceIdx + 1 : headers.length - 1;
          
          headers.splice(insertIdx, 0, 'Disc%');
          rows = rows.map(r => {
              const cells = [...(r.cells || [])];
              cells.splice(insertIdx, 0, '');
              return { ...r, cells };
          });
      }

      // Add "Discounted Price" column if discIdx is available
      const currentDiscIdx = headers.findIndex((h) => isDiscountHeader(h));

      const netPriceHeader = "Discounted Price";
      const netPriceIdx = headers.findIndex(h => h.toLowerCase() === netPriceHeader.toLowerCase());
      if (netPriceIdx === -1 && currentDiscIdx !== -1) {
          const amtIdx = headers.findIndex((h) => isAmountHeader(h));
          const insertIdx = amtIdx !== -1 ? amtIdx : headers.length - 1;

          headers.splice(insertIdx, 0, netPriceHeader);

          const priceIdx = headers.findIndex((h) => isPriceHeader(h));

          rows = rows.map(r => {
              const cells = [...(r.cells || [])];
              const unitPrice = priceIdx >= 0 && priceIdx < cells.length ? parseNum(cells[priceIdx]) : 0;
              const disc = currentDiscIdx >= 0 && currentDiscIdx < cells.length ? parseNum(cells[currentDiscIdx]) : 0;
              
              let discountedPrice = unitPrice;
              if (headers[currentDiscIdx].includes('%')) {
                  discountedPrice = unitPrice * (1 - (disc / 100));
              } else {
                  discountedPrice = unitPrice - disc;
              }
              cells.splice(insertIdx, 0, discountedPrice.toFixed(2));
              return { ...r, cells };
          });
      }

      return { headers, rows };
    }
    // Fall back to old item_list format with well-defined columns
    const items = data.item_list || [];
    if (items.length > 0) {
      const headers = ['Code', 'Description', 'Qty', 'Unit Price', 'Disc%', 'Discounted Price', 'Total'];
      const rows = items.map(item => {
        const up = item.unit_price != null ? Number(item.unit_price) : 0;
        const disc = item.line_discount != null ? Number(item.line_discount) : 0;
        const net = up * (1 - disc / 100);
        return {
          cells: [
            item.code || '',
            item.name || '',
            item.quantity != null ? String(item.quantity) : '',
            up.toFixed(2),
            String(disc),
            net.toFixed(2),
            item.line_total != null ? Number(item.line_total).toFixed(2) : ''
          ]
        };
      });
      return { headers, rows };
    }
    return { headers: [], rows: [] };
  };

  const handleCellChange = (rIdx, cIdx, val) => {
    const { headers, rows } = buildTable();
    const newRows = [...rows];
    const cells = [...(newRows[rIdx].cells || [])];
    cells[cIdx] = val;
    
    const getColIdx = (keyword) => headers.findIndex(h => h.toLowerCase().includes(keyword));
    const qtyIdx = getColIdx('qty') !== -1 ? getColIdx('qty') : getColIdx('quantity');
    const priceIdx = headers.findIndex((h) => isPriceHeader(h));
    const discIdx = headers.findIndex((h) => isDiscountHeader(h));
    const netPriceIdx = headers.findIndex(h => h.toLowerCase() === 'discounted price');
    const totalIdx = headers.findIndex((h) => isAmountHeader(h));
    const ctsIdx = headers.findIndex((h) => isCtsHeader(h));

    // Update discounted price if unit price or discount changed
    if (netPriceIdx !== -1 && (cIdx === priceIdx || cIdx === discIdx)) {
      const price = parseNum(cells[priceIdx]);
      let netPrice = price;
      if (discIdx !== -1) {
        const disc = parseNum(cells[discIdx]);
        if (headers[discIdx].includes('%')) {
          netPrice = price * (1 - (disc / 100));
        } else {
          netPrice = price - disc;
        }
      }
      cells[netPriceIdx] = netPrice.toFixed(2);
    }

    if (totalIdx !== -1 && (cIdx === qtyIdx || cIdx === priceIdx || cIdx === discIdx || cIdx === netPriceIdx)) {
      const qty = parseNum(cells[qtyIdx]);
      const priceVal = netPriceIdx !== -1 ? parseNum(cells[netPriceIdx]) : parseNum(cells[priceIdx]);
      let lineTotal = qty * priceVal;
      cells[totalIdx] = lineTotal.toFixed(2);
      if (ctsIdx !== -1) cells[ctsIdx] = '00';
    }
    
    newRows[rIdx] = { ...newRows[rIdx], cells };

    let grossSubtotal = 0;
    let netSubtotal = 0;
    if (totalIdx !== -1) {
       newRows.forEach(row => {
          const q = parseNum(row.cells[qtyIdx]);
          const p = parseNum(row.cells[priceIdx]);
          grossSubtotal += (q * p);
          netSubtotal += parseCompositeAmount(row.cells, totalIdx, ctsIdx);
       });
    }
    const totalDiscountAmount = grossSubtotal > 0 ? (grossSubtotal - netSubtotal) : 0;

    setEditedOcr(p => {
      const next = { 
        ...p, 
        table_rows: newRows,
        table_headers: headers
      };
      if (totalIdx !== -1) {
        const prevHdType = String(p?.header_discount_type || '').toUpperCase();
        const prevHdVal = parseNum(p?.header_discount);
        if (prevHdType === 'PERCENT' && prevHdVal > 0 && prevHdVal < 100) {
          const pctDiscAmt = Math.round((netSubtotal * prevHdVal) / 100 * 100) / 100;
          next.subtotal = netSubtotal.toFixed(2);
          next.header_discount = prevHdVal;
          next.header_discount_type = 'PERCENT';
          next.header_discount_amount = pctDiscAmt;
          const tax = parseNum(next.tax);
          const ship = parseNum(next.shipping);
          next.grand_total = (netSubtotal - pctDiscAmt + tax + ship).toFixed(2);
        } else if (totalDiscountAmount > 0.01) {
          next.subtotal = grossSubtotal.toFixed(2);
          next.header_discount = totalDiscountAmount.toFixed(2);
          next.header_discount_amount = totalDiscountAmount;
          const tax = parseNum(next.tax);
          const ship = parseNum(next.shipping);
          next.grand_total = (grossSubtotal - totalDiscountAmount + tax + ship).toFixed(2);
        } else {
          next.subtotal = netSubtotal.toFixed(2);
          const footerDisc = parseNum(p?.header_discount);
          next.header_discount_amount = footerDisc > 0 ? footerDisc : null;
          const tax = parseNum(next.tax);
          const ship = parseNum(next.shipping);
          next.grand_total = (netSubtotal - footerDisc + tax + ship).toFixed(2);
        }
      }
      return next;
    });
  };

  const applyCodeSuggestion = (sug) => {
    const { headers, rows } = buildTable();
    const hLow = headers.map((h) => String(h || '').toLowerCase().trim());
    let codeIdx = hLow.findIndex((h) => h.includes('part') || h.includes('code'));
    if (codeIdx === -1) codeIdx = hLow.findIndex((h) => (h.includes('item') && !h.includes('desc')) || h.includes('ref'));
    const nextRows = rows.map((r, rIdx) => {
      if (rIdx !== sug.row_index) return r;
      const nextCells = [...(r.cells || [])];
      if (codeIdx >= 0 && codeIdx < nextCells.length) {
        nextCells[codeIdx] = sug.suggested_code;
      }
      return { ...r, cells: nextCells };
    });
    const nextItemList = (data.item_list || []).map((it, rIdx) =>
      rIdx === sug.row_index ? { ...it, code: sug.suggested_code } : it
    );
    const remaining = (data.code_suggestions || []).filter((s) => s.row_index !== sug.row_index);
    setEditedOcr((prev) => ({
      ...(prev || data),
      table_headers: headers,
      table_rows: nextRows,
      item_list: nextItemList,
      code_suggestions: remaining,
    }));
  };

  const renderField = (label, field, type="text") => {
    let val = data[field];
    if (field === 'invoice_date' && !val) {
      val = data.date;
    }
    return (
      <div key={label}>
        <p className="text-[9px] font-black text-blue-400 uppercase tracking-widest">{label}</p>
        {isEditing ? (
          <input 
            type={type} value={val || ''} 
            onChange={e => handleChange(field, type==='number'?Number(e.target.value):e.target.value)}
            className="w-full text-sm font-black text-neutral-800 mt-0.5 border-b border-blue-200 focus:outline-none bg-transparent py-0.5"
          />
        ) : (
          <p className="text-sm font-black text-neutral-800 mt-0.5 truncate">{val || '—'}</p>
        )}
      </div>
    );
  };

  const { headers, rows } = buildTable();
  const hasItems = rows.length > 0;

  const computeValidation = () => {
    const hLow = headers.map((h) => String(h || '').toLowerCase().trim());
    const qtyIdx = hLow.findIndex((h) => h === 'qty' || h.includes('qty') || h.includes('quantity'));
    const netPriceIdx = hLow.findIndex((h) => h === 'discounted price' || h.includes('net price') || h.includes('net rate'));
    const priceIdx = headers.findIndex((h) => isPriceHeader(h));
    const discIdx = headers.findIndex((h) => isDiscountHeader(h));
    const totalIdx = headers.findIndex((h) => isAmountHeader(h));
    const ctsIdx = headers.findIndex((h) => isCtsHeader(h));

    const mismatchedRows = new Set();
    const rowWarnings = [];
    let lineSum = 0;
    let qtySum = 0;

    rows.forEach((row, rIdx) => {
      const cells = row.cells || [];
      const qty = qtyIdx >= 0 ? parseNum(cells[qtyIdx]) : 0;
      qtySum += qty;
      const netUnit = netPriceIdx >= 0
        ? parseNum(cells[netPriceIdx])
        : (() => {
            const p = priceIdx >= 0 ? parseNum(cells[priceIdx]) : 0;
            if (discIdx >= 0) {
              const d = parseNum(cells[discIdx]);
              return headers[discIdx].includes('%') ? p * (1 - d / 100) : p - d;
            }
            return p;
          })();
      const amount = parseCompositeAmount(cells, totalIdx, ctsIdx);
      lineSum += amount;

      const expected = Math.round(qty * netUnit * 100) / 100;
      if ((expected > 0 || amount > 0) && Math.abs(expected - amount) > 1.0) {
        mismatchedRows.add(rIdx);
        rowWarnings.push(
          `Row #${rIdx + 1}: Qty (${qty}) × Net (${netUnit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) = ${expected.toLocaleString(undefined, { minimumFractionDigits: 2 })} ≠ Amount (${amount.toLocaleString(undefined, { minimumFractionDigits: 2 })})`
        );
      }
    });

    lineSum = Math.round(lineSum * 100) / 100;
    qtySum = Math.round(qtySum * 100) / 100;
    const totalQtyFooter = data.total_qty != null ? parseNum(data.total_qty) : null;
    if (totalQtyFooter != null && totalQtyFooter > 0 && Math.abs(qtySum - totalQtyFooter) > 0.05) {
      rowWarnings.push(
        `Extracted Qty sum (${qtySum}) does not match invoice footer Total Qty (${totalQtyFooter}) — check FOC / ticked rows.`
      );
    }

    const grandTotal = parseNum(data.grand_total);
    const subtotalVal = data.subtotal != null ? parseNum(data.subtotal) : null;
    const taxVal = parseNum(data.tax);
    const shipVal = parseNum(data.shipping);
    const hdInfo = getHeaderDiscountInfo(data, lineSum);
    const hdVal = hdInfo.amount;
    const netFromGrand = grandTotal - taxVal - shipVal;
    const targets = [subtotalVal, netFromGrand, netFromGrand + hdVal, grandTotal].filter((v) => v != null && v > 0);

    let sumDiscrepancy = 0;
    let bestTarget = grandTotal || subtotalVal || 0;
    if (lineSum > 0 && targets.length > 0) {
      bestTarget = targets.reduce((best, t) => (Math.abs(lineSum - t) < Math.abs(lineSum - best) ? t : best), targets[0]);
      sumDiscrepancy = Math.round(Math.abs(lineSum - bestTarget) * 100) / 100;
    } else if (rows.length > 0 && grandTotal > 0) {
      sumDiscrepancy = grandTotal;
    }

    const backendIssues = !isEditing && Array.isArray(data.math_issues) ? data.math_issues : [];
    const hasHeaderDiscount = hdVal > 0 && Math.abs((lineSum - hdVal + taxVal + shipVal) - grandTotal) <= 2.0;
    const hasUnappliedPercentDiscount = hdInfo.isPercent && hdVal > 0 && !hasHeaderDiscount && Math.abs((lineSum + taxVal + shipVal) - grandTotal) <= 2.0;
    const hasMismatch = mismatchedRows.size > 0 || rowWarnings.length > 0 || sumDiscrepancy > 1.0 || backendIssues.length > 0;
    return { mismatchedRows, rowWarnings, lineSum, qtySum, totalQtyFooter, sumDiscrepancy, bestTarget, backendIssues, hasMismatch, hasHeaderDiscount, hasUnappliedPercentDiscount, hdVal, hdInfo };
  };

  const validation = hasItems
    ? computeValidation()
    : { mismatchedRows: new Set(), rowWarnings: [], lineSum: 0, sumDiscrepancy: 0, bestTarget: 0, backendIssues: [], hasMismatch: false };

  const summaryHdInfo = getHeaderDiscountInfo(data, hasItems ? validation.lineSum : null);

  return (
    <div className="p-4 md:p-6 space-y-6">
      {/* Header Card */}
      <div className="bg-neutral-50 rounded-xl p-5 border border-neutral-200 border-l-4 border-l-neutral-900 relative">
        <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-4">Invoice Header</h4>
        
        <div className="mb-4">
          <div className="flex items-center justify-between">
            <p className="text-[9px] font-black text-neutral-500 uppercase tracking-widest">
              Official System Supplier <span className="text-red-500">*</span>
            </p>
            {invoice?.supplier_id ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 text-[9px] font-black uppercase tracking-wider">
                <CheckCircle2 size={10} /> Assigned
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 text-[9px] font-black uppercase tracking-wider">
                <AlertCircle size={10} /> Required
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1">
             <select 
               className={`w-full text-sm font-black px-3 py-1.5 rounded-lg border focus:outline-none transition-colors ${
                 invoice?.supplier_id
                   ? 'bg-white/80 text-neutral-800 border-blue-200'
                   : 'bg-red-50/80 text-red-900 border-red-300 ring-2 ring-red-200'
               }`}
               value={invoice?.supplier_id || ''}
               onChange={(e) => handleSupplierIdChange(e.target.value)}
               disabled={savingSupplier}
             >
               <option value="">-- Unassigned (Select Official Supplier) --</option>
               {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
             </select>
             {savingSupplier && <Loader2 size={16} className="animate-spin text-blue-500" />}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
            <p className="text-[9px] text-neutral-500">OCR detected name: <strong>{data.supplier || 'Unknown'}</strong></p>
            {!invoice?.supplier_id && (
              <p className="text-[9px] font-black text-red-600">
                Please select the Official System Supplier before approving this invoice.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {renderField('OCR Supplier Name', 'supplier')}
          {renderField('Invoice No', 'invoice_number')}
          {renderField('PO Number', 'po_number')}
          {renderField('Invoice Date', 'invoice_date')}
          {renderField('Payment Terms', 'payment_terms')}
          {renderField('Currency', 'currency')}
        </div>
      </div>

      {/* Financial Summary */}
      <div className="bg-white rounded-2xl border border-neutral-100 overflow-hidden">
        <div className="px-5 py-3 bg-neutral-50 border-b border-neutral-100">
          <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">Financial Summary</h4>
        </div>
        <div className="px-5 divide-y divide-neutral-50">
          {isEditing ? (
             <>
               <div className="flex justify-between items-center py-2">
                 <span className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase tracking-wider"><Receipt size={13} />Subtotal</span>
                 <span className="text-sm font-black text-neutral-800 tabular-nums">{fmt(data.subtotal || 0, currency)}</span>
               </div>
               
               <div className="flex justify-between items-center py-2 gap-3">
                 <div>
                   <span className="flex items-center gap-2 text-xs font-bold text-emerald-600 uppercase tracking-wider">
                     <Tag size={13} />Total Discount
                     {summaryHdInfo.isPercent && (
                       <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">{summaryHdInfo.percentValue}%</span>
                     )}
                   </span>
                   {summaryHdInfo.note && (
                     <p className="text-[10px] font-medium text-emerald-700 mt-0.5 ml-5">{summaryHdInfo.note}</p>
                   )}
                 </div>
                 <span className="text-sm font-black text-emerald-600 tabular-nums shrink-0">- {fmt(summaryHdInfo.amount || 0, currency)}</span>
               </div>

               <div className="flex justify-between items-center py-2">
                 <span className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase tracking-wider"><Percent size={13} />Tax</span>
                 <input type="text" value={data.tax || ''} onChange={e=>handleChange('tax', e.target.value)} className="text-right border-b border-neutral-300 focus:border-[#ee1c24] outline-none w-24 text-sm font-black bg-transparent text-neutral-800 tabular-nums" placeholder="0.00" />
               </div>

               <div className="flex justify-between items-center py-2">
                 <span className="flex items-center gap-2 text-xs font-bold text-neutral-500 uppercase tracking-wider"><Truck size={13} />Shipping</span>
                 <input type="text" value={data.shipping || ''} onChange={e=>handleChange('shipping', e.target.value)} className="text-right border-b border-neutral-300 focus:border-[#ee1c24] outline-none w-24 text-sm font-black bg-transparent text-neutral-800 tabular-nums" placeholder="0.00" />
               </div>

               <div className="flex justify-between items-center py-3">
                 <span className="text-sm font-black text-neutral-900 uppercase tracking-wider">Grand Total</span>
                 <span className="text-lg font-black text-neutral-900 tabular-nums">{fmt(data.grand_total || 0, currency)}</span>
               </div>
             </>
          ) : (
            <>
              <NullableRow label="Subtotal" value={data.subtotal != null ? data.subtotal : 0} currency={currency} icon={Receipt} />
              <div className="flex justify-between items-center py-2 gap-3">
                <div>
                  <span className="flex items-center gap-2 text-xs font-bold text-emerald-600 uppercase tracking-wider">
                    <Tag size={13} />Total Discount
                    {summaryHdInfo.isPercent && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-black">{summaryHdInfo.percentValue}%</span>
                    )}
                  </span>
                  {summaryHdInfo.note && (
                    <p className="text-[10px] font-medium text-emerald-700 mt-0.5 ml-5">{summaryHdInfo.note}</p>
                  )}
                </div>
                <span className="text-sm font-black text-emerald-600 tabular-nums shrink-0">
                  - {fmt(summaryHdInfo.amount || 0, currency)}
                </span>
              </div>
              <NullableRow label="Tax" value={data.tax != null ? data.tax : 0} currency={currency} icon={Percent} />
              <NullableRow label="Shipping" value={data.shipping != null ? data.shipping : 0} currency={currency} icon={Truck} />
              <div className="flex justify-between items-center py-3">
                <span className="text-sm font-black text-neutral-900 uppercase tracking-wider">Grand Total</span>
                <span className="text-lg font-black text-neutral-900 tabular-nums">{fmt(data.grand_total || 0, currency)}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── Extracted Line Items Table ── */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">Extracted Line Items</h4>
          {hasItems && (
            <div className="flex items-center gap-3">
              {validation.hasMismatch ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[9px] font-black uppercase tracking-wider">
                  <AlertTriangle size={10} /> Math Check Alert
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-black uppercase tracking-wider">
                  <CheckCircle2 size={10} /> Math Verified
                </span>
              )}
              <span className="text-[9px] font-bold text-neutral-300 uppercase">{rows.length} item{rows.length !== 1 ? 's' : ''}</span>
            </div>
          )}
        </div>

        {validation.hasHeaderDiscount && !validation.hasMismatch && (
          <div className="mb-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-900 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold space-y-1">
              <div>
                <span className="font-black uppercase tracking-wider text-emerald-800 mr-2">
                  {validation.hdInfo?.isPercent
                    ? `Invoice-Level Percentage Discount (${validation.hdInfo.percentValue}%) Applied:`
                    : 'Invoice-Level Discount Applied:'}
                </span>
                Gross Line Sum ({fmt(validation.lineSum, currency)}) − {validation.hdInfo?.isPercent ? `${validation.hdInfo.percentValue}% Discount` : 'Footer Discount'} ({fmt(validation.hdVal, currency)}) = Payable Total ({fmt(data.grand_total, currency)})
              </div>
              {validation.hdInfo?.note && (
                <div className="text-[11px] font-semibold text-emerald-800">
                  Invoice Note: <span className="px-2 py-0.5 rounded bg-emerald-100/80 border border-emerald-200 font-bold">"{validation.hdInfo.note}"</span>
                </div>
              )}
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-emerald-700 shrink-0">
              Auto-Prorated on ERP Sync
            </span>
          </div>
        )}

        {validation.hasUnappliedPercentDiscount && (
          <div className="mb-4 p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold">
              <span className="font-black uppercase tracking-wider text-amber-800 mr-2">
                {validation.hdInfo.percentValue}% Discount Detected ({fmt(validation.hdVal, currency)}):
              </span>
              Grand Total is still gross ({fmt(data.grand_total, currency)}). Re-upload the invoice or use <span className="font-black">Edit Data</span> to apply the {validation.hdInfo.percentValue}% deduction down to {fmt(Math.max(0, validation.lineSum - validation.hdVal), currency)}.
            </div>
          </div>
        )}

        {Array.isArray(data.code_suggestions) && data.code_suggestions.length > 0 && (
          <div className="mb-4 p-3.5 bg-blue-50 border border-blue-200 rounded-2xl text-blue-950 space-y-1.5">
            <p className="text-[10px] font-black uppercase tracking-widest text-blue-700">
              Suggested Part Code Corrections (Visual Look-Alikes vs Catalog / Sibling Rows)
            </p>
            <div className="space-y-1">
              {data.code_suggestions.map((sug, sIdx) => (
                <div key={sIdx} className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                  <span>
                    Row #{sug.row_index + 1}: <code className="px-1.5 py-0.5 rounded bg-white border border-blue-200">{sug.extracted_code}</code> → <code className="px-1.5 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900">{sug.suggested_code}</code>
                    <span className="ml-2 text-[11px] font-medium text-blue-700">({sug.reason})</span>
                  </span>
                  {isEditing && (
                    <button
                      type="button"
                      onClick={() => applyCodeSuggestion(sug)}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-black uppercase tracking-wider"
                    >
                      Apply
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {erpPoError && ocr?.po_number && (
          <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-2xl text-red-900 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle size={15} className="text-red-600 shrink-0 mt-0.5" />
              <div className="text-xs font-bold">
                <p className="uppercase tracking-wider text-[10px] font-black text-red-700">ERP Purchase Order Lookup Failed</p>
                <p className="mt-0.5">{erpPoError}</p>
              </div>
            </div>
            {onRetryFetchPo && (
              <button
                type="button"
                onClick={onRetryFetchPo}
                disabled={erpPoLoading}
                className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 hover:bg-red-100 text-[10px] font-black uppercase tracking-wider shrink-0 flex items-center gap-1"
              >
                <RefreshCw size={11} className={erpPoLoading ? 'animate-spin' : ''} /> Retry
              </button>
            )}
          </div>
        )}

        {unlinkedWarning && linkingResult?.active && linkingResult.unlinkedRows.length > 0 && (
          <div className="mb-4 p-4 bg-red-50 border border-red-300 rounded-2xl text-red-900 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-red-800">
              <AlertTriangle size={15} className="text-red-600 shrink-0" />
              <span>Unlinked Invoice Items Detected — Fix Before Approving</span>
            </div>
            <p className="text-xs font-bold text-red-800">
              {linkingResult.unlinkedRows.length} item(s) on this invoice are not linked to PO <span className="font-mono">{erpPo?.po_number || ocr?.po_number}</span>. Check the <span className="underline">ERP Purchase Order</span> tab, click <span className="font-black">Edit Data</span> to update the red item(s), and click <span className="font-black">Save</span> before approving.
            </p>
            <div className="space-y-0.5 pt-1">
              {linkingResult.unlinkedRows.map((u) => (
                <p key={u.rowNumber} className="text-[11px] font-mono text-red-700">
                  • Row #{u.rowNumber}: {u.code || '—'}{u.description ? ` — ${u.description}` : ''}
                </p>
              ))}
            </div>
          </div>
        )}

        {validation.hasMismatch && (
          <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-2xl text-amber-900 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-amber-800">
              <AlertTriangle size={15} className="text-amber-600 shrink-0" />
              <span>OCR Mathematical Verification Warning — Please Review Before Approving</span>
            </div>
            {validation.sumDiscrepancy > 1.0 && (
              <p className="text-xs font-bold text-amber-800">
                Extracted Line Sum ({fmt(validation.lineSum, currency)}) does not match Invoice Total ({fmt(validation.bestTarget, currency)}) — Difference: {fmt(validation.sumDiscrepancy, currency)}.
              </p>
            )}
            {(validation.rowWarnings.length > 0 ? validation.rowWarnings : validation.backendIssues).map((msg, mIdx) => (
              <p key={mIdx} className="text-[11px] font-mono text-amber-800">
                • {msg}
              </p>
            ))}
          </div>
        )}

        {!hasItems ? (
          <div className="p-6 bg-amber-50 border border-amber-100 rounded-2xl text-amber-700 text-xs font-bold text-center flex items-center justify-center gap-2">
            <AlertCircle size={16} /> No line items were extracted from this invoice.
          </div>
        ) : (() => {
          const displayCols = detectInvoiceTableColumns(headers);
          const codeColIdx = displayCols.codeIdx !== -1
            ? displayCols.codeIdx
            : (headers.length > 0 && !isNumericOrSerialHeader(headers[0]) ? 0 : -1);
          const descColIdx = displayCols.descIdx;
          const isPoLinkingActive = Boolean(linkingResult?.active);

          return (
          <div className="rounded-2xl border border-neutral-200 overflow-hidden overflow-x-auto w-full bg-white shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-gradient-to-r from-neutral-50 to-neutral-100 border-b border-neutral-200">
                <tr>
                  {headers.map((h, i) => (
                    <th
                      key={i}
                      className="px-4 py-3 text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {rows.map((row, rIdx) => {
                  const isRowMismatch = validation.mismatchedRows.has(rIdx);
                  const isRowLinked = isPoLinkingActive ? Boolean(linkingResult.rowMatches[rIdx]) : null;
                  const isRowUnlinked = isPoLinkingActive && isRowLinked === false;
                  return (
                  <tr
                    key={rIdx}
                    className={`transition-colors ${
                      isRowUnlinked
                        ? 'bg-red-50/50 hover:bg-red-50/80'
                        : isRowMismatch
                          ? 'bg-amber-50/80 hover:bg-amber-100/70'
                          : `${rIdx % 2 === 0 ? 'bg-white' : 'bg-neutral-50/60'} hover:bg-blue-50/40`
                    }`}
                  >
                    {(row.cells || []).map((cell, cIdx) => {
                      const hdr = (headers[cIdx] || '').toLowerCase();
                      const isNumeric = isPriceHeader(hdr) || isAmountHeader(hdr) || isCtsHeader(hdr) || hdr === 'discounted price';
                      const isReadOnlyCol = isAmountHeader(hdr) || isCtsHeader(hdr) || hdr === 'discounted price';
                      const isQty = hdr === 'qty' || hdr === 'quantity';
                      const isCodeCol = cIdx === codeColIdx;
                      const isDescCol = cIdx === descColIdx;
                      const isHighlightCol = isCodeCol || isDescCol;

                      let cellToneClass = 'text-neutral-600';
                      if (isNumeric) {
                        cellToneClass = 'text-right font-black text-neutral-700';
                      } else if (isPoLinkingActive && isHighlightCol) {
                        cellToneClass = isRowLinked
                          ? (isCodeCol ? 'font-black text-emerald-700' : 'font-bold text-emerald-700')
                          : (isCodeCol ? 'font-black text-red-700' : 'font-bold text-red-700');
                      } else if (isCodeCol) {
                        cellToneClass = 'font-black text-blue-700';
                      }

                      return (
                        <td
                          key={cIdx}
                          className={`px-4 py-3 font-mono whitespace-nowrap ${cellToneClass}`}
                        >
                          {isEditing ? (
                            isReadOnlyCol ? (
                                <span className="font-black text-neutral-500">{cell != null && cell !== '' ? cell : '—'}</span>
                            ) : (
                                <input
                                  value={cell || ''}
                                  onChange={e => handleCellChange(rIdx, cIdx, e.target.value)}
                                  className={`border-b border-blue-300 bg-transparent focus:outline-none focus:border-blue-500 w-full min-w-[60px] ${
                                    isNumeric ? 'text-right' : ''
                                  }`}
                                />
                            )
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              {cell != null && cell !== '' ? cell : '—'}
                              {isRowMismatch && (isQty || hdr.includes('amount') || hdr.includes('total')) && (
                                <AlertTriangle size={12} className="text-amber-600 shrink-0" title="Qty × Net Price does not match Amount" />
                              )}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          );
        })()}
      </div>
    </div>
  );
};


// ── Tab 2: ERP Purchase Order ────────────────────────────────────────────────
const ErpPoTab = ({ ocr, erpPo, loading, error, onRetry }) => {
  return (
    <div className="p-6 space-y-5 overflow-y-auto max-h-[65vh]">
      {/* PO number detected banner */}
      <div className={`flex items-center justify-between px-4 py-3 rounded-xl border ${ocr?.po_number ? 'bg-blue-50 border-blue-100 text-blue-700' : 'bg-amber-50 border-amber-100 text-amber-700'}`}>
        <div className="flex items-center gap-3">
            <FileText size={16} />
            <span className="text-xs font-black uppercase tracking-wider">
            {ocr?.po_number ? `PO Number from invoice: ${ocr.po_number}` : 'No PO number detected in invoice'}
            </span>
        </div>
        {loading ? (
            <div className="flex items-center gap-2 text-xs font-bold text-blue-600">
                <Loader2 size={14} className="animate-spin" /> Fetching ERP data...
            </div>
        ) : ocr?.po_number && onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-blue-600 hover:text-blue-800"
            >
              <RefreshCw size={12} /> Refresh
            </button>
        ) : null}
      </div>

      {error && (
        <div className="flex items-start gap-3 bg-red-50 border border-red-100 rounded-xl p-4">
          <AlertCircle size={16} className="text-red-500 mt-0.5 shrink-0" />
          <p className="text-xs font-bold text-red-600">{error}</p>
        </div>
      )}

      {erpPo && (
        <div className="space-y-4">
          {/* ERP PO Header */}
          <div className="bg-neutral-50 rounded-xl p-5 border border-neutral-200 border-l-4 border-l-[#ee1c24]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">ERP Purchase Order</h4>
              {(erpPo.is_immediate_sales || erpPo.po_type === 'IMMEDIATE_SALES') && (
                <span className="px-2 py-0.5 rounded bg-neutral-900 text-white text-[9px] font-black uppercase tracking-wider">
                  Immediate Sales (Non-Stock)
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              {[['PO Number', erpPo.po_number], ['Supplier', erpPo.supplier], ['Status', erpPo.status || 'Authorised']].map(([l, v]) => (
                <div key={l}>
                  <p className="text-[9px] font-black text-neutral-500 uppercase tracking-widest">{l}</p>
                  <p className="text-sm font-black text-neutral-900 mt-0.5">{v}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Exact ERP Items Table */}
          <div>
            <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2">ERP Items</h4>
            <div className="rounded-2xl border border-neutral-100 overflow-hidden overflow-x-auto w-full">
              <table className="w-full text-left">
                <thead className="bg-neutral-50">
                  <tr>
                    <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Item</th>
                    <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Ordered Qty</th>
                    <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Unit Price</th>
                    <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-50">
                  {(erpPo.items || []).map((erpItem, i) => (
                    <tr key={i} className="hover:bg-neutral-50/50">
                      <td className="px-4 py-3">
                        <p className="text-xs font-black text-neutral-700">{erpItem.name}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="text-[9px] font-black text-neutral-500 font-mono bg-neutral-100 px-1.5 py-0.5 rounded">
                            {erpItem.code}
                          </span>
                          {erpItem.part_number && (
                            <span className="text-[9px] font-black text-blue-700 font-mono bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">
                              Part: {erpItem.part_number}
                            </span>
                          )}
                          {(erpItem.manager_number || erpItem.vehicle_number) && (
                            <span className="text-[9px] font-bold text-neutral-600 bg-neutral-100 px-1.5 py-0.5 rounded">
                              {[erpItem.manager_number, erpItem.vehicle_number].filter(Boolean).join(' / ')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm font-black text-neutral-900">{erpItem.ordered_qty}</td>
                      <td className="px-4 py-3 text-sm font-black text-neutral-900">{fmt(erpItem.unit_price, '')}</td>
                      <td className="px-4 py-3 text-sm font-black text-blue-600 text-right">{fmt(erpItem.ordered_qty * erpItem.unit_price, '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Tab 3: PO Adjustment History ─────────────────────────────────────────────────────
const PoAdjustmentTab = ({ invoice, isSyncing, onSync, erpPo, ocr }) => {
  const history = invoice?.adjustment_history || [];
  const adjustmentStatus = invoice?.adjustment_status || 'NONE';

  // Build map keyed by normalized code for fuzzy matching
  const invoiceItemMap = {};
  
  const parseNumber = (val) => {
    if (typeof val === 'number') return val;
    if (typeof val === 'string') return parseFloat(val.replace(/,/g, '')) || 0;
    return 0;
  };

  const erpPoItemsList = erpPo?.items || [];
  const learnedMappings = erpPo?.learned_mappings || {};

  if (ocr?.table_headers && ocr?.table_rows) {
    const { hLow: headers, codeIdx, descIdx, textIndices } = detectInvoiceTableColumns(ocr.table_headers);
    const qtyIdx = headers.findIndex(h => h === 'qty' || h === 'quantity');
    
    // Check if a discounted price column is present
    let priceIdx = headers.findIndex(h => h.includes('discounted') || h.includes('net'));
    if (priceIdx === -1) {
      priceIdx = headers.findIndex(h => isPriceHeader(h));
    }

    const discIdx = headers.findIndex(h => isDiscountHeader(h));

    ocr.table_rows.forEach((row, rIdx) => {
      const cells = row.cells || [];
      const rawCode = codeIdx >= 0 && codeIdx < cells.length ? String(cells[codeIdx] || '').trim() : '';
      const desc = descIdx >= 0 && descIdx < cells.length ? String(cells[descIdx] || '').trim() : '';
      const extraTexts = textIndices
        .filter((i) => i < cells.length && i !== codeIdx && i !== descIdx)
        .map((i) => String(cells[i] || '').trim())
        .filter(Boolean);

      // Unified Tier 0-3 linker against ERP PO items
      const matchedErpIt = matchInvoiceLineToErpPo(rawCode, desc, erpPoItemsList, { learnedMappings, extraTexts });
      const resolvedCode = matchedErpIt?.code ? String(matchedErpIt.code).trim() : (rawCode || (desc ? desc.slice(0, 20).trim() : `ROW-${rIdx + 1}`));

      if (resolvedCode || desc) {
        const qty = qtyIdx >= 0 ? parseNumber(cells[qtyIdx]) : 1;
        const rawPrice = priceIdx >= 0 ? parseNumber(cells[priceIdx]) : 0;
        
        let discountedPrice = rawPrice;
        // Apply discount dynamically if the column is NOT already net/discounted price
        const isNetPrice = priceIdx !== -1 && (headers[priceIdx].includes('discounted') || headers[priceIdx].includes('net'));
        if (!isNetPrice && discIdx !== -1 && discIdx < cells.length) {
          const disc = parseNumber(cells[discIdx]);
          if (headers[discIdx].includes('%')) {
            discountedPrice = rawPrice * (1 - (disc / 100));
          } else {
            discountedPrice = rawPrice - disc;
          }
        }

        invoiceItemMap[normalizeCode(resolvedCode)] = { 
          qty: qty, 
          price: discountedPrice, 
          name: desc || matchedErpIt?.name || '', 
          rawCode: rawCode || resolvedCode
        };
      }
    });
  } else if (ocr?.item_list) {
    ocr.item_list.forEach((item, rIdx) => {
      const rawCode = String(item.code || '').trim();
      const desc = String(item.name || '').trim();
      const extraTexts = [item.oem_number, item.part_no, item.part_number, item.remarks]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      const matchedErpIt = matchInvoiceLineToErpPo(rawCode, desc, erpPoItemsList, { learnedMappings, extraTexts });
      const resolvedCode = matchedErpIt?.code ? String(matchedErpIt.code).trim() : (rawCode || (desc ? desc.slice(0, 20).trim() : `ROW-${rIdx + 1}`));

      if (resolvedCode || desc) {
        let discountedPrice = item.unit_price || 0;
        const disc = item.line_discount || 0;
        if (item.line_discount_type === 'PERCENT') {
          discountedPrice = discountedPrice * (1 - (disc / 100));
        } else if (item.line_discount_type === 'AMOUNT') {
          discountedPrice = discountedPrice - disc;
        } else if (disc > 0) {
          discountedPrice = discountedPrice * (1 - (disc / 100));
        }
        
        invoiceItemMap[normalizeCode(resolvedCode)] = { 
          qty: item.quantity, 
          price: discountedPrice, 
          name: desc || matchedErpIt?.name || '', 
          rawCode: rawCode || resolvedCode 
        };
      }
    });
  }

  // Match backend sync_to_erp: prorate invoice-level header discount proportionally across comparison map
  const rawHd = parseNumber(ocr?.header_discount);
  const rawGt = parseNumber(ocr?.grand_total);
  if (rawHd > 0 && rawGt > 0) {
    const grossSum = Object.values(invoiceItemMap).reduce((s, it) => s + (Number(it.qty || 0) * Number(it.price || 0)), 0);
    const hdType = String(ocr?.header_discount_type || '').toUpperCase();
    const hdNote = String(ocr?.header_discount_note || '');
    const isPct = (hdType === 'PERCENT' || String(ocr?.header_discount || '').includes('%') || hdNote.includes(`${rawHd}%`)) && rawHd < 100;
    const hdAmt = isPct ? (grossSum * rawHd / 100) : rawHd;
    if (grossSum > rawGt + 1 && Math.abs((grossSum - hdAmt) - rawGt) <= 2) {
      const ratio = rawGt / grossSum;
      Object.values(invoiceItemMap).forEach((it) => {
        it.price = Math.round(Number(it.price || 0) * ratio * 10000) / 10000;
      });
    }
  }

  const adjustedCodes = new Set();
  history.forEach(entry => {
    (entry.changes || []).forEach(change => {
    });
  });

  const erpItemMap = {};
  let hasAnyOverallMismatch = false;
  let allCodes = [];
  
  if (erpPo) {
    (erpPo.items || []).forEach(erpItem => {
      erpItemMap[normalizeCode(erpItem.code)] = erpItem;
    });
    
    allCodes = Array.from(new Set([
      ...Object.keys(erpItemMap),
      ...Object.keys(invoiceItemMap)
    ]));
    
    hasAnyOverallMismatch = allCodes.some(normCode => {
      const erp = erpItemMap[normCode];
      const inv = invoiceItemMap[normCode];
      const erpQty = erp ? erp.ordered_qty : 0;
      const erpPrice = erp ? erp.unit_price : 0;
      const invQty = inv ? inv.qty : 0;
      const invPrice = inv ? inv.price : 0;
      return (invQty - erpQty !== 0) || (invPrice - erpPrice !== 0);
    });
  }

  if (history.length === 0 && adjustmentStatus === 'SENT') return (
    <div className="p-8 flex flex-col items-center gap-3 text-center">
      <div className="w-14 h-14 bg-neutral-50 rounded-2xl flex items-center justify-center text-neutral-300"><Sliders size={28} /></div>
      <p className="text-sm font-black text-neutral-500 uppercase tracking-wider">No Adjustments Sent</p>
      <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest max-w-sm">
        No mismatches were found or no adjustments were required.
      </p>
    </div>
  );

  return (
    <div className="p-6 space-y-6 overflow-y-auto max-h-[65vh]">
      {adjustmentStatus === 'NONE' && invoice?.ocr_status === 'ACCEPTED' ? (
        <div className="space-y-5">
           {erpPo ? (
            <div>
              <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2">Item Comparison (Old vs New Qty &amp; Price)</h4>
              <div className="rounded-2xl border border-neutral-100 overflow-hidden overflow-x-auto w-full shadow-sm">
                <table className="w-full text-left bg-white">
                  <thead className="bg-neutral-50 border-b border-neutral-100">
                    <tr>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Item</th>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">Old Qty</th>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">New Qty</th>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">Old Price</th>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">New Price</th>
                      <th className="px-4 py-3 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-50">
                    {(() => {
                      return allCodes.map((normCode, i) => {
                        const erp = erpItemMap[normCode];
                        const inv = invoiceItemMap[normCode];
                        
                        const itemName = erp ? erp.name : inv.name;
                        const itemCode = erp ? erp.code : inv.rawCode;
                        
                        const erpQty = erp ? erp.ordered_qty : 0;
                        const erpPrice = erp ? erp.unit_price : 0;
                        const invQty = inv ? inv.qty : 0;
                        const invPrice = inv ? inv.price : 0;
                        
                        const qtyDiff = invQty - erpQty;
                        const priceDiff = invPrice - erpPrice;
                        
                        const hasQtyDiff = qtyDiff !== 0;
                        const hasPriceDiff = priceDiff !== 0;
                        const hasAnyDiff = hasQtyDiff || hasPriceDiff;
                        const wasAdjusted = !hasAnyDiff && adjustedCodes.has(normCode);
                        
                        return (
                          <tr key={i} className={hasAnyDiff ? 'bg-amber-50/40' : (wasAdjusted ? 'bg-blue-50/30' : '')}>
                            <td className="px-4 py-3">
                              <p className="text-xs font-black text-neutral-700">{itemName}</p>
                              <p className="text-[9px] font-black text-neutral-400 font-mono mt-0.5">{itemCode}</p>
                            </td>
                            <td className="px-4 py-3 text-sm font-bold text-neutral-500 text-right tabular-nums">
                              {erp ? erp.ordered_qty : '—'}
                            </td>
                            <td className={`px-4 py-3 text-sm font-black text-right tabular-nums ${hasQtyDiff ? 'text-blue-600' : 'text-neutral-900'}`}>
                              {inv ? inv.qty : 0}
                            </td>
                            <td className="px-4 py-3 text-sm font-bold text-neutral-500 text-right tabular-nums">
                              {erp ? fmt(erp.unit_price, '') : '—'}
                            </td>
                            <td className={`px-4 py-3 text-sm font-black text-right tabular-nums ${hasPriceDiff ? 'text-emerald-600' : 'text-neutral-900'}`}>
                              {inv ? fmt(inv.price, '') : '—'}
                            </td>
                            <td className="px-4 py-3">
                              {!hasAnyDiff ? (
                                <span className="inline-flex items-center gap-1 text-emerald-600 text-xs font-black">
                                  <CheckCircle2 size={13} /> Match
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-600 text-xs font-black">
                                  <RefreshCw size={13} /> Adjusted
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </table>
              </div>
            </div>
           ) : (
            <div className="bg-blue-50 border border-blue-100 rounded-xl p-5 text-center text-blue-700">
              <p className="text-xs font-bold">Loading ERP PO comparison...</p>
            </div>
           )}

           {isSyncing && (
             <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 flex items-center justify-center gap-2 text-blue-700">
               <Loader2 size={16} className="animate-spin" />
               <span className="text-xs font-black uppercase tracking-wider">Automatically syncing PO adjustments, GRN &amp; System Invoice...</span>
             </div>
           )}
        </div>
      ) : (
        <>
          <div className="bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-3 flex items-center gap-3">
            <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
            <p className="text-xs font-bold text-emerald-700">
              Automated PO adjustment requests sent to the ERP.
            </p>
          </div>

          <div className="space-y-4">
        {history.map((entry, idx) => (
          <div key={idx} className="bg-white border border-neutral-100 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-3 bg-neutral-50 border-b border-neutral-100 flex justify-between items-center">
              <h4 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest">
                Sent At: {new Date(entry.sent_at).toLocaleString()}
              </h4>
              <span className="text-[9px] font-black bg-neutral-200 text-neutral-600 px-2 py-0.5 rounded-full uppercase">
                PO: {entry.po_number}
              </span>
            </div>
            <div className="p-0 overflow-x-auto w-full">
              <table className="w-full text-left">
                <thead className="bg-white border-b border-neutral-100">
                  <tr>
                    <th className="px-5 py-2.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest">Item</th>
                    <th className="px-5 py-2.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">Old Qty</th>
                    <th className="px-5 py-2.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">New Qty</th>
                    <th className="px-5 py-2.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">Old Price</th>
                    <th className="px-5 py-2.5 text-[9px] font-black text-neutral-400 uppercase tracking-widest text-right">New Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-50">
                  {entry.changes.map((change, cIdx) => {
                    const oldQty = change.old_qty;
                    const newQty = change.adjusted_qty !== undefined ? change.adjusted_qty : change.old_qty;
                    const oldPrice = change.old_price;
                    const newPrice = change.adjusted_price !== undefined ? change.adjusted_price : change.old_price;
                    const qtyChanged = oldQty !== undefined && newQty !== undefined && Number(oldQty) !== Number(newQty);
                    const priceChanged = oldPrice !== undefined && newPrice !== undefined && Number(oldPrice) !== Number(newPrice);
                    return (
                      <tr key={cIdx} className="hover:bg-neutral-50/50">
                        <td className="px-5 py-3">
                          <p className="text-xs font-bold text-neutral-700">{change.name}</p>
                          <p className="text-[9px] font-black text-neutral-400 font-mono mt-0.5">{change.code}</p>
                        </td>
                        <td className="px-5 py-3 text-sm font-bold text-neutral-500 text-right tabular-nums">
                          {oldQty !== undefined ? oldQty : '—'}
                        </td>
                        <td className={`px-5 py-3 text-sm font-black text-right tabular-nums ${qtyChanged ? 'text-blue-600' : 'text-neutral-800'}`}>
                          {newQty !== undefined ? newQty : '—'}
                        </td>
                        <td className="px-5 py-3 text-sm font-bold text-neutral-500 text-right tabular-nums">
                          {oldPrice !== undefined ? fmt(oldPrice, '') : '—'}
                        </td>
                        <td className={`px-5 py-3 text-sm font-black text-right tabular-nums ${priceChanged ? 'text-emerald-600' : 'text-neutral-800'}`}>
                          {newPrice !== undefined ? fmt(newPrice, '') : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))}
          </div>
        </>
      )}
    </div>
  );
};

// ── Tab 4: GRN Document ──────────────────────────────────────────────────────
const GrnTab = ({ invoice, isSyncing }) => {
  const grn = invoice?.grn_data;
  const si = invoice?.erp_supplier_invoice_data;

  if (!grn) return (
    <div className="p-8 flex flex-col items-center gap-3 text-center">
      <div className="w-14 h-14 bg-neutral-50 rounded-2xl flex items-center justify-center text-neutral-300">
        {isSyncing ? <Loader2 size={28} className="animate-spin text-blue-500" /> : <ClipboardList size={28} />}
      </div>
      <p className="text-sm font-black text-neutral-500 uppercase tracking-wider">
        {isSyncing ? 'Generating GRN in ERP...' : 'No GRN Generated Yet'}
      </p>
      <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest max-w-sm">
        The GRN is generated automatically when the invoice is approved.
      </p>
    </div>
  );

  return (
    <div className="p-8 overflow-y-auto max-h-[65vh] bg-neutral-100 flex flex-col items-center gap-8">
      {/* GRN SLIP */}
      <div className="bg-white w-full max-w-3xl shadow-md p-10 min-h-[500px] text-neutral-900 border border-neutral-200">
        <div className="flex justify-between items-start mb-8 border-b-2 border-neutral-900 pb-4">
          <div className="w-20"></div> {/* Spacer for logo if needed */}
          <div className="text-right">
            <h2 className="text-sm font-bold">Kantop 1977 (Pvt) Ltd - SPARE PART</h2>
            <p className="text-xs mt-1">GRN number <span className="font-mono ml-2">{grn.grn_number}</span></p>
            <p className="text-xs mt-1">PO number <span className="font-mono ml-3">{grn.po_number}</span></p>
            <p className="text-[10px] mt-1 text-neutral-600">
              Created: {new Date(grn.created_at || grn.printed_at).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto w-full">
          <table className="w-full text-left border-collapse mb-10 border border-neutral-400">
            <thead>
              <tr className="border-b border-neutral-400">
                <th className="px-2 py-1.5 text-xs font-bold border-r border-neutral-400">Item Number</th>
                <th className="px-2 py-1.5 text-xs font-bold border-r border-neutral-400">Description</th>
                <th className="px-2 py-1.5 text-xs font-bold border-r border-neutral-400">Date Recd</th>
                <th className="px-2 py-1.5 text-xs font-bold border-r border-neutral-400">Supplier</th>
                <th className="px-2 py-1.5 text-xs font-bold text-center">Quantity</th>
              </tr>
            </thead>
            <tbody>
              {(grn.items || []).map((item, idx) => (
                <tr key={idx} className="border-b border-neutral-200 last:border-b-0">
                  <td className="px-2 py-2 text-xs font-mono border-r border-neutral-400">{item.item_number || item.item_code || item.code || '—'}</td>
                  <td className="px-2 py-2 text-xs border-r border-neutral-400 uppercase">{item.description || item.name || '—'}</td>
                  <td className="px-2 py-2 text-xs border-r border-neutral-400">{grn.grn_date || grn.date_recd}</td>
                  <td className="px-2 py-2 text-xs border-r border-neutral-400 uppercase">{grn.supplier}</td>
                  <td className="px-2 py-2 text-xs text-center">{item.quantity ?? item.qty ?? 1}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-16 space-y-8">
          <p className="text-xs font-bold">Date of Receipt: <span className="ml-2 font-normal">{grn.grn_date || grn.date_recd}</span></p>
          <div className="flex items-end gap-3">
            <span className="text-xs font-bold">Signed for</span>
            <div className="flex-1 border-b border-neutral-900 max-w-xs"></div>
          </div>
        </div>
        
        <div className="mt-10 p-5 bg-emerald-50 border border-emerald-200 rounded-xl text-center shadow-inner flex items-center justify-center gap-3">
          <CheckCircle2 size={20} className="text-emerald-500 shrink-0" />
          <div>
            <p className="text-sm font-black text-emerald-800 uppercase tracking-widest">
              Registered in WebERP AP Ledger
            </p>
            <p className="text-[11px] text-emerald-700 font-medium mt-0.5">
              {si?.supplier_invoice_number ? `System Supplier Invoice: ${si.supplier_invoice_number} · ` : ''}
              PO Adjustments, GRN &amp; System Supplier Invoice generated automatically. Ready for Cheque Settlement.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── Tab 5: System Supplier Invoice ──────────────────────────────────────────
const SystemSupplierInvoiceTab = ({ invoice, isSyncing }) => {
  const si = invoice?.erp_supplier_invoice_data;

  if (!si) return (
    <div className="p-8 flex flex-col items-center gap-3 text-center">
      <div className="w-14 h-14 bg-neutral-50 rounded-2xl flex items-center justify-center text-neutral-300">
        {isSyncing ? <Loader2 size={28} className="animate-spin text-blue-500" /> : <FileText size={28} />}
      </div>
      <p className="text-sm font-black text-neutral-500 uppercase tracking-wider">
        {isSyncing ? 'Generating System Supplier Invoice...' : 'No System Invoice Yet'}
      </p>
      <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest max-w-sm">
        The System Supplier Invoice is generated automatically in the ERP when the invoice is approved.
      </p>
    </div>
  );

  return (
    <div className="p-8 overflow-y-auto max-h-[65vh] bg-neutral-100 flex flex-col items-center gap-8">
      <div className="bg-white w-full max-w-3xl shadow-md p-10 text-neutral-900 border border-neutral-200 relative overflow-hidden">
        {/* Background decoration */}
        <div className="absolute -right-16 -top-16 text-blue-50 opacity-50 rotate-12 pointer-events-none">
          <FileText size={250} />
        </div>

        <div className="relative z-10 flex justify-between items-center mb-8 pb-4 border-b-2 border-neutral-200">
          <div>
            <h2 className="text-lg font-black text-blue-900 uppercase tracking-widest">System Supplier Invoice</h2>
            <p className="text-xs font-bold text-neutral-400 mt-1">Generated automatically in ERP</p>
          </div>
          <div className="text-right">
            <p className="text-xs font-bold text-neutral-500 uppercase">Invoice No</p>
            <p className="text-lg font-mono font-black text-neutral-900">{si.supplier_invoice_number}</p>
          </div>
        </div>
        
        <div className="relative z-10 flex gap-16 mb-10">
          <div>
            <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">PO Number</p>
            <p className="text-sm font-mono font-black text-neutral-800">{si.po_number}</p>
          </div>
          <div>
            <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Status</p>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 text-xs font-black shadow-sm">
              <CheckCircle2 size={14} /> Created Successfully
            </span>
          </div>
        </div>
        
        <table className="relative z-10 w-full text-left text-xs mb-8">
          <thead className="bg-neutral-50/80">
            <tr>
              <th className="px-4 py-3 text-neutral-500 font-black uppercase tracking-wider rounded-l-lg">Item / Description</th>
              <th className="px-4 py-3 text-neutral-500 font-black uppercase tracking-wider text-right">Qty</th>
              <th className="px-4 py-3 text-neutral-500 font-black uppercase tracking-wider text-right">Unit Price</th>
              <th className="px-4 py-3 text-neutral-500 font-black uppercase tracking-wider text-right rounded-r-lg">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {(si.items || []).map((item, i) => (
              <tr key={i} className="hover:bg-neutral-50/50 transition-colors">
                <td className="px-4 py-3">
                  <p className="font-black text-neutral-800 uppercase text-[11px]">{item.description || '—'}</p>
                  <p className="font-mono text-[9px] text-neutral-400 mt-0.5">{item.item_code}</p>
                </td>
                <td className="px-4 py-3 font-black text-neutral-700 text-right tabular-nums">{item.qty}</td>
                <td className="px-4 py-3 font-bold text-neutral-600 text-right tabular-nums">{fmt(item.unit_price, '')}</td>
                <td className="px-4 py-3 font-black text-right text-neutral-900 tabular-nums">{fmt(item.total, '')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        
        <div className="relative z-10 flex justify-end pt-5 border-t-2 border-neutral-200">
          <div className="text-right bg-neutral-50 px-6 py-4 rounded-xl border border-neutral-200 shadow-sm">
            <p className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-1">Invoice Total Amount</p>
            <p className="text-xl font-black text-neutral-900 tabular-nums">
              {fmt((si.items || []).reduce((acc, item) => acc + (parseFloat(item.total) || 0), 0), 'LKR')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};



// ── Tab 5: Payment ────────────────────────────────────────────────────────────


// ── Main Modal ───────────────────────────────────────────────────────────────
const TABS = [
  { id: 'invoice',  label: 'Invoice Data', icon: FileText },
  { id: 'erp',      label: 'ERP Purchase Order', icon: Package },
  { id: 'adjust',   label: 'PO Adjustment', icon: Sliders },
  { id: 'grn',      label: 'GRN', icon: ClipboardList },
  { id: 'sys_inv',  label: 'System Invoice', icon: FileText },
];

const SupplierInvoiceV2Modal = ({ isOpen, onClose, invoice, onUpdateInvoice }) => {
  const [activeTab, setActiveTab] = useState('invoice');
  const [erpPo, setErpPo] = useState(null);
  const [erpPoLoading, setErpPoLoading] = useState(false);
  const [erpPoError, setErpPoError] = useState(null);
  const [adjustmentStatus, setAdjustmentStatus] = useState(invoice?.adjustment_status || 'NONE');
  
  const [isEditing, setIsEditing] = useState(false);
  const [editedOcr, setEditedOcr] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSyncedId, setAutoSyncedId] = useState(null);
  const [showApproveConfirm, setShowApproveConfirm] = useState(false);
  const [unlinkedWarning, setUnlinkedWarning] = useState(false);

  const ocr = invoice?.ocr_data || null;
  const savedPoNumber = String(ocr?.po_number || '').trim();
  const hasSavedPoNumber = Boolean(
    savedPoNumber && !['null', 'n/a', 'none'].includes(savedPoNumber.toLowerCase())
  );

  // Reset modal view state only when opening the modal or switching to a different invoice
  useEffect(() => {
    if (isOpen) {
      setActiveTab('invoice');
      setErpPo(null);
      setErpPoError(null);
      setErpPoLoading(false);
      setIsEditing(false);
      setShowApproveConfirm(false);
      setUnlinkedWarning(false);
    }
  }, [isOpen, invoice?.id]);

  // Keep local adjustmentStatus and editedOcr in sync with updated invoice props
  useEffect(() => {
    if (invoice) {
      setAdjustmentStatus(invoice.adjustment_status || 'NONE');
      if (!isEditing) setEditedOcr(invoice.ocr_data || null);
    }
  }, [invoice, isEditing]);

  const fetchErpPo = useCallback(async (targetInvoiceId) => {
    const idToFetch = targetInvoiceId || invoice?.id;
    if (!idToFetch) return;
    setErpPoLoading(true);
    setErpPoError(null);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/${idToFetch}/erp-po`, {
        headers: getAuthHeaders(false),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.detail || 'Failed to fetch ERP PO');
      }
      const data = await res.json();
      setErpPo(data);
      setErpPoError(null);
    } catch (e) {
      setErpPo(null);
      setErpPoError(e.message || 'Failed to fetch ERP PO');
    } finally {
      setErpPoLoading(false);
    }
  }, [invoice?.id]);

  // Automatically fetch ERP PO whenever a saved PO number exists (initially from OCR or after Save)
  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !invoice?.id || !hasSavedPoNumber) {
      setErpPo(null);
      setErpPoError(null);
      setErpPoLoading(false);
      return;
    }

    const loadPo = async () => {
      setErpPoLoading(true);
      setErpPoError(null);
      try {
        const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/erp-po`, {
          headers: getAuthHeaders(false),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.detail || 'Failed to fetch ERP PO');
        }
        const data = await res.json();
        if (!cancelled) {
          setErpPo(data);
          setErpPoError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setErpPo(null);
          setErpPoError(e.message || 'Failed to fetch ERP PO');
        }
      } finally {
        if (!cancelled) {
          setErpPoLoading(false);
        }
      }
    };

    loadPo();
    return () => { cancelled = true; };
  }, [isOpen, invoice?.id, hasSavedPoNumber, savedPoNumber]);

  const activeOcrData = isEditing ? (editedOcr || ocr) : ocr;

  const linkingResult = useMemo(
    () => evaluateInvoicePoLinking(activeOcrData, erpPo),
    [activeOcrData, erpPo]
  );

  // Auto-clear unlinked warning once every invoice line is linked
  useEffect(() => {
    if (unlinkedWarning && (!linkingResult.active || linkingResult.unlinkedRows.length === 0)) {
      setUnlinkedWarning(false);
    }
  }, [unlinkedWarning, linkingResult]);

  const handleSyncToErp = async (silent = false) => {
    if (!invoice?.supplier_id) {
      if (!silent) {
        toast.error('Please select an Official System Supplier before syncing to ERP.');
        setActiveTab('invoice');
      }
      return;
    }

    setIsSyncing(true);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/sync-to-erp`, {
        method: 'POST',
        headers: getAuthHeaders(true)
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || 'Failed to sync to ERP');
      }
      
      const responseData = await res.json();
      
      toast.success('PO Adjustments sent, GRN & System Supplier Invoice generated automatically.');
      
      if (onUpdateInvoice && responseData.record) {
        onUpdateInvoice(responseData.record);
      }
    } catch (e) {
      if (!silent) toast.error(e.message);
    } finally {
      setIsSyncing(false);
    }
  };

  // Automatically complete ERP sync (PO Adjustment + GRN + System Supplier Invoice)
  // if an already-ACCEPTED invoice is opened and was missing GRN or System Invoice data.
  useEffect(() => {
    if (
      isOpen &&
      invoice?.id &&
      invoice?.ocr_status === 'ACCEPTED' &&
      invoice?.supplier_id &&
      invoice?.ocr_data?.po_number &&
      (!invoice?.grn_data || !invoice?.erp_supplier_invoice_data) &&
      autoSyncedId !== invoice.id &&
      !isSyncing
    ) {
      setAutoSyncedId(invoice.id);
      handleSyncToErp(true);
    }
  }, [isOpen, invoice?.id, invoice?.ocr_status, invoice?.supplier_id, invoice?.grn_data, invoice?.erp_supplier_invoice_data]);

  if (!isOpen || !invoice) return null;

  // Save draft edits WITHOUT approving or syncing to ERP
  const handleSaveEdits = async () => {
    setIsSaving(true);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/ocr-data`, {
        method: 'PUT',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ ocr_data: editedOcr || ocr || {} }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed to save invoice changes');
      }
      const responseData = await res.json();
      const updatedRecord = responseData.record;
      setIsEditing(false);
      setUnlinkedWarning(false);

      if (updatedRecord) {
        setEditedOcr(updatedRecord.ocr_data || null);
        if (onUpdateInvoice) {
          onUpdateInvoice(updatedRecord);
        }
        const nextPo = String(updatedRecord?.ocr_data?.po_number || '').trim();
        const nextHasPo = Boolean(nextPo && !['null', 'n/a', 'none'].includes(nextPo.toLowerCase()));
        // Re-fetch PO explicitly if PO number stayed identical after a prior error or refresh
        if (nextHasPo && nextPo === savedPoNumber) {
          fetchErpPo(invoice.id);
        }
      }
      toast.success('Invoice changes saved.');
    } catch (e) {
      toast.error(e.message || 'Failed to save invoice changes');
    } finally {
      setIsSaving(false);
    }
  };

  // Step 1: Validate supplier, PO, and item linking BEFORE opening the Critical ERP Sync dialog
  const handleRequestApproveConfirm = () => {
    if (!invoice?.supplier_id) {
      toast.error('Please select an Official System Supplier before approving this invoice.');
      setActiveTab('invoice');
      return;
    }

    if (!hasSavedPoNumber) {
      toast.warning('Please enter a valid PO number (via Edit Data → Save) before approving and syncing to ERP.');
      setActiveTab('invoice');
      return;
    }

    if (erpPoLoading) {
      toast.info('Fetching ERP Purchase Order details — please wait a moment and try again.');
      return;
    }

    if (erpPoError || !erpPo) {
      toast.error(`PO ${savedPoNumber} could not be loaded from ERP. Please enter a valid PO number and click Save first.`);
      setActiveTab('invoice');
      return;
    }

    if (linkingResult.active && linkingResult.unlinkedRows.length > 0) {
      setUnlinkedWarning(true);
      setActiveTab('invoice');
      const rowList = linkingResult.unlinkedRows
        .slice(0, 4)
        .map((u) => `#${u.rowNumber}`)
        .join(', ');
      const extra = linkingResult.unlinkedRows.length > 4 ? ` +${linkingResult.unlinkedRows.length - 4} more` : '';
      toast.warning(
        `Cannot approve yet: ${linkingResult.unlinkedRows.length} item(s) (Row ${rowList}${extra}) are not linked to PO ${savedPoNumber}. Check ERP Purchase Order, edit the red rows, and click Save first.`
      );
      return;
    }

    setUnlinkedWarning(false);
    setShowApproveConfirm(true);
  };

  // Step 2: Execute the actual approval + automated ERP sync after user re-confirms
  const handleApprove = async () => {
    if (!invoice?.supplier_id) {
      toast.error('Please select an Official System Supplier before approving this invoice.');
      setShowApproveConfirm(false);
      setActiveTab('invoice');
      return;
    }

    setIsApproving(true);
    setIsSyncing(true);
    try {
      const res = await fetch(`${API}/v2/supplier-invoices/${invoice.id}/accept`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ ocr_data: editedOcr || ocr })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed to approve invoice');
      }
      
      const responseData = await res.json();
      
      if (responseData.auto_synced) {
        toast.success('Invoice approved! PO Adjustments sent, GRN & System Supplier Invoice generated automatically.');
      } else if (responseData.sync_error) {
        toast.warning(`OCR Data approved, but ERP sync encountered an issue: ${responseData.sync_error}`);
      } else {
        toast.success('OCR Data approved successfully.');
      }
      setIsEditing(false);
      setShowApproveConfirm(false);
      
      if (onUpdateInvoice && responseData.record) {
        onUpdateInvoice(responseData.record);
      }
      
      // Move to PO Adjustment / ERP tab to view automated pipeline results
      setActiveTab(responseData.auto_synced ? 'adjust' : 'erp');
    } catch (e) {
      setShowApproveConfirm(false);
      toast.error(e.message);
    } finally {
      setIsApproving(false);
      setIsSyncing(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.98, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.15 }}
          className="bg-white rounded-2xl w-[95vw] md:w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col"
          style={{ maxHeight: '92vh' }}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 md:px-7 py-4 md:py-5 border-b border-neutral-100 bg-gradient-to-r from-neutral-50 to-white shrink-0">
            <div>
              <h3 className="text-lg md:text-xl font-black text-neutral-900 uppercase tracking-tight">Supplier Invoice Details</h3>
              <p className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest mt-1 truncate max-w-[200px] md:max-w-none">
                {ocr?.supplier || 'Unknown Supplier'} — {ocr?.invoice_number || invoice.invoice_file}
              </p>
            </div>
            <button onClick={onClose} className="p-2 hover:bg-neutral-100 text-neutral-400 hover:text-neutral-700 rounded-xl transition-all">
              <X size={20} />
            </button>
          </div>

          {/* Tabs */}
          <div className="flex border-b border-neutral-100 shrink-0 px-4 md:px-6 pt-2 gap-1 bg-white overflow-x-auto scrollbar-hide">
            {TABS.map(({ id, label, icon: Icon }) => {
              const isDisabled =
                invoice.ocr_status !== 'ACCEPTED' &&
                id !== 'invoice' &&
                !(id === 'erp' && Boolean(erpPo));
              return (
              <button
                key={id}
                onClick={() => !isDisabled && setActiveTab(id)}
                disabled={isDisabled}
                className={`flex items-center gap-1.5 px-3 md:px-4 py-3 text-[10px] font-black uppercase tracking-widest border-b-2 transition-all whitespace-nowrap shrink-0 ${
                  activeTab === id
                    ? 'border-[#ee1c24] text-[#ee1c24]'
                    : isDisabled
                      ? 'border-transparent text-neutral-300 cursor-not-allowed'
                      : 'border-transparent text-neutral-400 hover:text-neutral-600'
                }`}
              >
                {id === 'erp' && erpPoLoading ? (
                  <Loader2 size={13} className="animate-spin text-blue-500" />
                ) : (
                  <Icon size={13} className={isDisabled ? "opacity-50" : ""} />
                )}
                <span className={isDisabled ? "opacity-50" : ""}>{label}</span>
                {id === 'adjust' && adjustmentStatus === 'SENT' && (
                  <span className="ml-1 w-2 h-2 bg-emerald-400 rounded-full inline-block" />
                )}
              </button>
            );
            })}
          </div>

          {/* Tab Content — scrollable, no overlap */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {activeTab === 'invoice' && (
              <InvoiceDataTab
                ocr={ocr}
                isEditing={isEditing}
                editedOcr={editedOcr}
                setEditedOcr={setEditedOcr}
                invoice={invoice}
                onUpdateInvoice={onUpdateInvoice}
                erpPo={erpPo}
                erpPoLoading={erpPoLoading}
                erpPoError={erpPoError}
                onRetryFetchPo={() => fetchErpPo(invoice.id)}
                linkingResult={linkingResult}
                unlinkedWarning={unlinkedWarning}
              />
            )}
            {activeTab === 'erp' && (
              <ErpPoTab
                ocr={ocr}
                erpPo={erpPo}
                loading={erpPoLoading}
                error={erpPoError}
                onRetry={() => fetchErpPo(invoice.id)}
              />
            )}
            {activeTab === 'adjust' && (
              <PoAdjustmentTab 
                invoice={invoice}
                isSyncing={isSyncing}
                onSync={handleSyncToErp}
                erpPo={erpPo}
                ocr={ocr}
              />
            )}
            {activeTab === 'grn' && (
              <GrnTab 
                invoice={invoice} 
                isSyncing={isSyncing} 
              />
            )}
            {activeTab === 'sys_inv' && (
              <SystemSupplierInvoiceTab
                invoice={invoice}
                isSyncing={isSyncing}
              />
            )}
          </div>

          {/* Action Button Bar — OUTSIDE scroll area, always visible at bottom */}
          {activeTab === 'invoice' && invoice.ocr_status !== 'ACCEPTED' && (
            <div className="shrink-0 px-4 md:px-6 py-4 bg-white border-t border-neutral-100 flex justify-end gap-3 shadow-[0_-8px_20px_-8px_rgba(0,0,0,0.08)]">
              {isEditing ? (
                <>
                  <button
                    onClick={() => { setIsEditing(false); setEditedOcr(ocr); }}
                    disabled={isSaving}
                    className="px-4 py-2 text-xs font-bold text-neutral-500 hover:bg-neutral-100 rounded-xl transition-all disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveEdits}
                    disabled={isSaving}
                    className="px-6 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50 flex items-center gap-2"
                  >
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    {isSaving ? 'Saving...' : 'Save'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => setIsEditing(true)}
                    disabled={isApproving || isSaving}
                    className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold uppercase tracking-widest rounded-xl transition-all disabled:opacity-50 flex items-center gap-2"
                  >
                    <Pencil size={13} /> Edit Data
                  </button>
                  <button
                    onClick={handleRequestApproveConfirm}
                    disabled={isApproving || isSaving}
                    className="px-4 md:px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-blue-500/20 disabled:opacity-50 flex items-center gap-2 whitespace-nowrap"
                  >
                    {isApproving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    Approve OCR Data
                  </button>
                </>
              )}
            </div>
          )}

          {/* Retry ERP Sync Bar — shown if invoice is ACCEPTED but GRN or System Invoice is still missing */}
          {invoice.ocr_status === 'ACCEPTED' && (!invoice.grn_data || !invoice.erp_supplier_invoice_data) && (
            <div className="shrink-0 px-4 md:px-6 py-3.5 bg-amber-50/80 border-t border-amber-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-800 text-xs font-bold">
                <AlertCircle size={15} className="shrink-0 text-amber-600" />
                <span>ERP GRN / System Invoice sync is incomplete for this approved invoice.</span>
              </div>
              <button
                onClick={handleSyncToErp}
                disabled={isSyncing}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-md shadow-blue-500/20 disabled:opacity-50 flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {isSyncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                {isSyncing ? 'Syncing ERP...' : 'Retry ERP Sync'}
              </button>
            </div>
          )}

          {/* Re-Confirmation Dialog before committing OCR Approval & Automated ERP Sync */}
          {showApproveConfirm && (
            <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-neutral-200 overflow-hidden"
              >
                <div className="px-6 py-4 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                    <AlertCircle size={20} />
                  </div>
                  <div>
                    <h4 className="text-sm font-black text-neutral-900 uppercase tracking-tight">
                      Confirm OCR Data Approval
                    </h4>
                    <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider mt-0.5">
                      Critical ERP Sync Checkpoint
                    </p>
                  </div>
                </div>

                <div className="p-6 space-y-4">
                  <p className="text-xs font-medium text-neutral-600 leading-relaxed">
                    Approving this invoice will lock the OCR data and <strong className="text-neutral-900">automatically execute the full ERP pipeline</strong> (PO Adjustment, GRN creation, and System Supplier Invoice generation). Please verify these details before confirming:
                  </p>

                  <div className="bg-neutral-50 rounded-xl p-4 border border-neutral-200 space-y-2.5 text-xs">
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider">Official Supplier</span>
                      <span className="font-black text-neutral-900 text-right truncate max-w-[230px]">
                        {activeOcrData?.supplier || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider">Invoice No</span>
                      <span className="font-mono font-black text-neutral-800">
                        {activeOcrData?.invoice_number || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2">
                      <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider">PO Number</span>
                      <span className="font-mono font-black text-blue-600">
                        {activeOcrData?.po_number || 'None'}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2 pt-2 border-t border-neutral-200">
                      <span className="text-[10px] font-black text-neutral-500 uppercase tracking-wider">Grand Total</span>
                      <span className="text-sm font-black text-emerald-700 tabular-nums">
                        {fmt(activeOcrData?.grand_total || 0, activeOcrData?.currency || 'LKR')}
                      </span>
                    </div>
                  </div>

                  <div className="bg-blue-50/70 border border-blue-100 rounded-xl px-3.5 py-2.5 text-[11px] text-blue-800 space-y-1">
                    <p className="font-black uppercase tracking-wider text-[10px] text-blue-600">Automated Actions on Confirm:</p>
                    <p className="font-semibold">1. Send PO Qty / Price adjustments to ERP</p>
                    <p className="font-semibold">2. Generate Goods Received Note (GRN)</p>
                    <p className="font-semibold">3. Create System Supplier Invoice (SI) for payment</p>
                  </div>
                </div>

                <div className="px-6 py-4 bg-neutral-50 border-t border-neutral-100 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowApproveConfirm(false)}
                    disabled={isApproving}
                    className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-200/70 rounded-xl transition-all disabled:opacity-50"
                  >
                    Review Again
                  </button>
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={isApproving}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-emerald-500/20 disabled:opacity-50 flex items-center gap-2"
                  >
                    {isApproving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    {isApproving ? 'Approving & Syncing...' : 'Yes, Approve & Sync'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default SupplierInvoiceV2Modal;
