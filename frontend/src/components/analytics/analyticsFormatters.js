export const fmt = (val) =>
  new Intl.NumberFormat('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(val) || 0);

export const fmtCompactLkr = (val) => {
  const n = Number(val) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}LKR ${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${sign}LKR ${(abs / 1_000).toFixed(1)}K`;
  return `${sign}LKR ${fmt(abs)}`;
};

export const fmtQty = (val) => {
  const n = Number(val || 0);
  return Number.isInteger(n)
    ? n.toLocaleString('en-LK')
    : n.toLocaleString('en-LK', { maximumFractionDigits: 2 });
};

export const BRANCH_LABELS = {
  borella: 'Borella',
  maradana: 'Maradana',
  panchikawaththa: 'Panchikawaththa',
  panchikawatta: 'Panchikawaththa',
  spareparts: 'Spareparts',
  legacy_old_spareparts: 'Spareparts (Legacy)',
  test_spareparts: 'Test Sandbox',
  unassigned: 'HQ / Unassigned',
};

export const formatBranchLabel = (b) => {
  if (!b) return 'HQ / Unassigned';
  return BRANCH_LABELS[String(b).toLowerCase()] || b;
};

export const formatShortDate = (dateStr) => {
  if (!dateStr || dateStr === '—') return '—';
  const s = String(dateStr).trim();
  // Handle DD/MM/YYYY and MM/DD/YYYY cleanly without JS month-overflow rollover (e.g. 10/13/2026 -> 13 Oct 2026)
  const parts = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (parts) {
    const a = Number(parts[1]);
    const b = Number(parts[2]);
    const year = Number(parts[3]);
    const isMdy = b > 12 && a >= 1 && a <= 12;
    const day = isMdy ? b : a;
    const month = isMdy ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(year, month - 1, day);
      if (!Number.isNaN(dt.getTime()) && dt.getMonth() === month - 1 && dt.getDate() === day) {
        return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  return s;
};

export const formatTimestamp = (dateObj) => {
  if (!dateObj) return '—';
  const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

export const stockBasisLabel = (basis) => {
  switch (basis) {
    case 'exact_snapshot':
      return 'Exact pre-GRN';
    case 'projected':
      return 'Projected';
    case 'derived_from_snapshot':
      return 'GRN snapshot';
    case 'estimated_from_live':
      return 'Est.';
    default:
      return '';
  }
};

export const downloadCsv = (filename, headers, rows) => {
  const esc = (cell) => {
    const str = cell == null ? '' : String(cell);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(esc).join(','),
    ...rows.map((r) => r.map(esc).join(',')),
  ].join('\r\n');

  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
