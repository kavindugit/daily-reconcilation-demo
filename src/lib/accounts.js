/**
 * Authorized bank account numbers per branch and payment method.
 * DEMO BUILD: every number below is FICTIONAL.
 */
export const ALLOWED_ACCOUNTS = {
  borella: {
    card: ['001000000090011'],
    cash: ['000400000111'],
    amex: ['9100000011', '9100000012'],
  },
  maradana: {
    card: ['001000000090022'],
    cash: ['000400000222'],
    amex: ['9100000021'],
  },
  panchikawaththa: {
    card: ['9900033'],
    cash: ['000400000333', '000400000334'],
    amex: ['9100000031'],
  },
  spareparts: {
    card: ['1000000090044'],
    cash: ['000400000444'],
    amex: ['9100000041', '9100000042'],
  },
};

export function getAllAllowedAccountsList() {
  const list = [];
  for (const branch of Object.values(ALLOWED_ACCOUNTS)) {
    for (const accs of Object.values(branch)) {
      list.push(...accs);
    }
  }
  return list;
}

export function validateAccount(sbu, method, accountNo) {
  const normalizedMethod = String(method || '').trim().toLowerCase();
  const normalizedSbu = String(sbu || 'borella').trim().toLowerCase();
  const sbuConfig = ALLOWED_ACCOUNTS[normalizedSbu];
  if (!sbuConfig) return true;

  const allowed = sbuConfig[normalizedMethod];
  if (!allowed || allowed.length === 0) return true;
  if (!accountNo || !String(accountNo).trim()) return false;

  const cleanExtracted = String(accountNo).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (cleanExtracted.length < 5) return false;

  for (const acc of allowed) {
    const cleanAcc = String(acc).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (
      cleanExtracted === cleanAcc ||
      cleanExtracted.endsWith(cleanAcc) ||
      cleanAcc.endsWith(cleanExtracted) ||
      cleanExtracted.includes(cleanAcc) ||
      cleanAcc.includes(cleanExtracted)
    ) {
      return true;
    }
  }
  return false;
}
