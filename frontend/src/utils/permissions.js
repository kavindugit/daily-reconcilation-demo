// Central permission helpers for the Sales Summary demo.
// Access is decided by ROLE; the legacy username list is only a fallback
// for older browser sessions that have no saved role.

export const FULL_ACCESS_ROLES = ['admin', 'accountant', 'accountant_higher', 'superadmin'];
export const ACCOUNTANT_ROLES = ['accountant', 'accountant_higher'];
const SURPLUS_TRANSFER_ROLES = ['accountant', 'accountant_higher', 'superadmin'];
const QUEUE_APPROVER_ROLES = ['accountant_higher', 'superadmin'];

export const LEGACY_FULL_ACCESS_USERS = ['admin@kth', 'accountant@kth', 'accountant_higher@kth', 'superadmin@kth'];
const LEGACY_ACCOUNTANT_USERS = ['accountant@kth', 'accountant_higher@kth'];

const resolveRole = (role) => role || (typeof localStorage !== 'undefined' ? localStorage.getItem('role') : null);

const resolveRoleArg = (userOrRole, role) => {
  if (role) return role;
  if (userOrRole && !String(userOrRole).includes('@')) return userOrRole;
  return resolveRole(null);
};

export const hasFullAccess = (user, role) =>
  FULL_ACCESS_ROLES.includes(resolveRole(role)) || LEGACY_FULL_ACCESS_USERS.includes(user);

export const isAccountant = (user, role) =>
  ACCOUNTANT_ROLES.includes(resolveRole(role)) || LEGACY_ACCOUNTANT_USERS.includes(user);

export const isAdminRole = (user, role) => resolveRole(role) === 'admin' || user === 'admin@kth';

export const canTransferSurplus = (user, role) =>
  SURPLUS_TRANSFER_ROLES.includes(resolveRole(role)) ||
  ['accountant@kth', 'accountant_higher@kth', 'superadmin@kth'].includes(user);

// Handwriting queue / cancel mismatch accept & reject
export const canApprove = (userOrRole, role) =>
  QUEUE_APPROVER_ROLES.includes(resolveRoleArg(userOrRole, role)) ||
  ['accountant_higher@kth', 'superadmin@kth'].includes(userOrRole);
