/**
 * Single source of truth for all authorized bank account numbers per branch and payment method.
 * Mirrors the main product's allowed_accounts.py configuration.
 */
export const ALLOWED_ACCOUNTS = {
  borella: {
    card: ['001000000010539'],
    cash: ['000411003446'],
    amex: ['9170364194', '9170357651'],
  },
  maradana: {
    card: ['001000000010540'],
    cash: ['000411003468'],
    amex: ['9170364160'],
  },
  panchikawaththa: {
    card: ['3093739'],
    cash: ['000410028034', '000411004935'],
    amex: ['9170364160'],
  },
  spareparts: {
    card: ['1000000007663'],
    cash: ['000410027259'],
    amex: ['9170364194', '9170357651'],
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
