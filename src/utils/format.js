// How figures, days and names are written on screen. The same in every country,
// so a visitor in Sydney and one in Colombo read the same thing.

/** 1205153 as "1,205,153.00" */
export const money = (value) =>
  (Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The spaces inside a date do not break, so it stays on one line
const writeDay = (date) =>
  date
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    .replace(/ /g, '\u00a0');

/** "2026-12-22" as "22 Dec 2026" */
export const formatDay = (value) => {
  const [year, month, date] = String(value || '').split('-').map(Number);
  return year && month && date ? writeDay(new Date(year, month - 1, date)) : value || '';
};

/** A moment as "22 Dec 2026, 11:05" */
export const formatTime = (value) => {
  if (!value) return '';
  const moment = new Date(value);
  return `${writeDay(moment)}, ${moment.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};

/** A code from the system, such as "MANUAL_ADJUSTMENT", as "Manual adjustment" */
export const plainCode = (code) =>
  /^[A-Z][A-Z0-9_]*$/.test(code || '') ? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ') : code || '';

const METHODS = {
  cash: 'Cash',
  card: 'Card',
  amex: 'AMEX',
  credit: 'Credit',
  driver_commission: 'Driver commission',
  cancel: 'Cancel',
};

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1).replace(/_/g, ' ');

/** "amex" as "AMEX", "card - harbour" as "Card, Harbour", "cancel_251503" as "Cancel, 251503" */
export const methodLabel = (id) =>
  String(id || '')
    .toLowerCase()
    .replace(/^cancel_/, 'cancel - ')
    .split(/\s*-\s*/)
    .map((part) => METHODS[part] || capital(part))
    .join(', ');
