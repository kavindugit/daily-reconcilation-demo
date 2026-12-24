'use client';

import React from 'react';
import { Problem } from './ui';
import { formatDay, formatTime, methodLabel, money } from '../utils/format';
import { validateAccount, validateCancelSlips } from '../utils/slipChecks';

const cancelledAmount = (invoice) => parseFloat(invoice?.allocations?.cancel) || 0;

/** Slips by payment method. Cancelled invoices are kept apart, one group each. */
const groupSlips = (slips) =>
  slips.reduce((groups, slip) => {
    const method = slip.payment_method ? slip.payment_method.toUpperCase() : 'UNKNOWN';
    const invoiceId = slip.invoice_id || slip.reference_no;
    const name = method === 'CANCEL' && invoiceId ? `Cancel - ${invoiceId}` : method;
    (groups[name] = groups[name] || []).push(slip);
    return groups;
  }, {});

/** What is wrong with one group of slips, or null. */
const findProblem = (group, slips, session, allowedAccounts) => {
  const breakdown = session.breakdown || [];

  if (group.toUpperCase().startsWith('CANCEL')) {
    const invoiceId = group.includes('-') ? group.split('-')[1].trim() : null;
    const count = invoiceId ? 1 : breakdown.filter((inv) => cancelledAmount(inv) > 0).length;
    const check = validateCancelSlips(
      slips.map((slip) => ({
        extractedAmount: slip.extracted_amount,
        vehicleNo: slip.vehicle_no,
        referenceNo: slip.reference_no,
        slipId: slip.slip_id,
        file: { name: slip.filename },
        fileHash: slip.file_hash,
        date: slip.date,
      })),
      count
    );
    if (!check.isValid) return check.reason;

    const entered = invoiceId
      ? cancelledAmount(breakdown.find((inv) => inv.invoice_id === invoiceId))
      : breakdown.reduce((sum, inv) => sum + cancelledAmount(inv), 0);
    // A cancelled invoice needs two slips for the same amount
    const read = slips.reduce((sum, slip) => sum + (parseFloat(slip.extracted_amount) || 0), 0) / 2;
    const agrees = read > 0 && Math.abs(entered - read) < 0.01;
    return slips.length === 2 * count && !agrees
      ? `Amount mismatch: the slips show ${money(read)} but the sales show ${money(entered)}`
      : null;
  }

  if (group === 'CARD' || group === 'AMEX') {
    for (const slip of slips) {
      const isTransfer = /^(To|From) /.test(slip.account_no || '') || slip.filename?.includes('transfer_');
      if (!slip.account_no || isTransfer) continue;
      const check = validateAccount(session.sbu || 'harbour', group.toLowerCase(), slip.account_no, allowedAccounts);
      if (!check.isValid) return `Account mismatch on slip "${slip.filename}": ${check.reason}`;
    }
  }
  return null;
};

function Slip({ slip, showInvoice, onOpen, onShowReason, onDelete }) {
  const person = slip.performed_by_name || slip.uploaded_by_name;
  const isTransfer = slip.is_settlement || String(slip.slip_id || '').startsWith('transfer-');

  return (
    <li className="flex items-start justify-between gap-5 border-b py-3.5">
      <div className="min-w-0">
        {slip.url ? (
          <button
            type="button"
            title="Preview slip"
            onClick={() => onOpen(slip)}
            className="link text-left [overflow-wrap:anywhere]"
          >
            {slip.filename}
          </button>
        ) : (
          <p className="font-semibold [overflow-wrap:anywhere]">{slip.filename}</p>
        )}
        <p className="mt-0.5 text-sm text-soft">
          {slip.is_settlement && 'Settlement slip. '}
          {showInvoice && `Invoice ${slip.invoice_id || slip.reference_no || 'not known'}. `}
          {person
            ? `${slip.performed_by_name ? 'Transferred' : 'Uploaded'} by ${person}, ${
                slip.performed_at ? formatTime(slip.performed_at) : formatDay(slip.uploaded_at?.slice(0, 10))
              }.`
            : isTransfer
              ? 'Name not recorded.'
              : `Uploaded ${formatDay(slip.uploaded_at?.slice(0, 10))}.`}
        </p>
        {slip.is_delayed && (
          <p className="mt-0.5 text-sm">
            <span className="font-semibold">Uploaded late.</span>{' '}
            <button type="button" title="View Delay Reason" onClick={() => onShowReason(slip)} className="link">
              See the reason
            </button>
          </p>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="font-semibold">{money(slip.extracted_amount)}</p>
        <button type="button" title="Delete Slip" onClick={() => onDelete(slip)} className="link -mb-2 min-h-9 text-sm">
          Delete
        </button>
      </div>
    </li>
  );
}

/** The saved slips of one day. */
export default function EvidenceSlips({
  session,
  slips,
  allowedAccounts,
  isBusy,
  onOpen,
  onShowReason,
  onDelete,
}) {
  if (slips.length === 0) return <p className="text-soft">No slips were uploaded for this date.</p>;

  return (
    <div className="grid gap-x-14 gap-y-9 lg:grid-cols-2">
      {Object.entries(groupSlips(slips)).map(([group, groupedSlips]) => (
        <section key={group}>
          <div className="flex items-baseline justify-between gap-5 border-b-2 border-ink pb-2">
            <h3 className="t-3">{methodLabel(group)}</h3>
            <p className="text-soft">
              {groupedSlips.length} {groupedSlips.length === 1 ? 'slip' : 'slips'}
            </p>
          </div>
          {!isBusy && (
            <Problem className="mt-3">{findProblem(group, groupedSlips, session, allowedAccounts)}</Problem>
          )}
          <ul>
            {groupedSlips.map((slip) => (
              <Slip
                key={slip.slip_id}
                slip={slip}
                showInvoice={/^(credit|cancel)/i.test(group)}
                onOpen={onOpen}
                onShowReason={onShowReason}
                onDelete={onDelete}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
