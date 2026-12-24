'use client';

import React from 'react';
import { Differs, Good, Line, Window } from './ui';
import { methodLabel, money } from '../utils/format';
import { validateAccount } from '../utils/slipChecks';

const isPdfName = (name) => String(name || '').toLowerCase().endsWith('.pdf');

export function SlipPicture({ url, alt, isPdf = isPdfName(url) }) {
  return (
    <div className="bg-wash p-3 sm:p-5">
      {isPdf ? (
        <object data={url} type="application/pdf" className="h-[60vh] w-full bg-white">
          <p className="p-6">
            This PDF cannot be shown here.{' '}
            <a href={url} target="_blank" rel="noreferrer" className="link">
              Download it instead
            </a>
          </p>
        </object>
      ) : (
        <img src={url} alt={alt} className="mx-auto max-h-[60vh] max-w-full object-contain" />
      )}
    </div>
  );
}

/** Was the money paid into an account this branch may use? If that is not clear, somebody decides. */
function AccountCheck({ sbu, method, accountNo, fileName, slip, allowedAccounts, onAccept, onReject }) {
  const group = method.startsWith('credit_') ? 'credit' : method.startsWith('cancel_') ? 'cancel' : method;
  if (allowedAccounts[sbu || 'harbour']?.[group] === undefined) return null;

  const isTransfer = /^(To|From) /.test(accountNo || '') || fileName?.includes('transfer_');
  if (isTransfer) return <Good>Internal transfer: {accountNo}</Good>;

  const check = validateAccount(sbu, method, accountNo, allowedAccounts);
  const isClose = check.isValid && check.isFuzzy;
  if (slip.manuallyApproved) return <Good>Approved by hand</Good>;
  if (check.isValid && !isClose) return <Good>Verified account: {check.account || accountNo || 'match'}</Good>;

  const allowed = check.allowed || [];
  const expected = slip.isFuzzyPending ? slip.fuzzyAccount : check.bestMatch || allowed[0] || 'N/A';
  const others = allowed.filter((account) => account !== expected);
  const similarity = slip.isFuzzyPending ? slip.fuzzySimilarity : check.similarity || 0;

  return (
    <div>
      <Differs>{slip.isFuzzyPending || isClose ? 'Close match found' : 'Account mismatch'}</Differs>
      <dl className="mt-1">
        <Line label="Account on the slip">{accountNo || 'None'}</Line>
        <Line label="Checked against">{expected}</Line>
        {others.length > 0 && <Line label="Other allowed accounts">{others.join(', ')}</Line>}
        <Line label="Similarity">{similarity}%</Line>
      </dl>
      <div className="pair mt-3">
        <button type="button" onClick={() => onAccept(slip.isFuzzyPending || isClose)} className="btn btn-solid cut-r">
          Accept slip
        </button>
        <button type="button" onClick={onReject} className="btn btn-pale cut-l">
          Reject and delete
        </button>
      </div>
    </div>
  );
}

function CancelledInvoice({ vehicle, invoice }) {
  return (
    <dl className="mt-3">
      <Line label="Vehicle">{vehicle || 'Missing'}</Line>
      <Line label="Invoice">{invoice || 'Missing'}</Line>
    </dl>
  );
}

/** The slips just uploaded for one payment method, one at a time. */
export function DocumentGalleryModal({
  isOpen,
  onClose,
  onDelete,
  files,
  currentIndex,
  setCurrentIndex,
  methodId,
  selectedSbu,
  onApprove,
  onApproveFuzzy,
  allowedAccounts,
}) {
  const slip = files?.[currentIndex];
  if (!isOpen || !slip) return null;

  const show = (step) => setCurrentIndex((currentIndex + step + files.length) % files.length);

  return (
    <Window
      title={`${methodLabel(methodId)}, slip ${currentIndex + 1} of ${files.length}`}
      onClose={onClose}
      layer="z-[200]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
          <button type="button" onClick={() => onDelete(currentIndex)} className="link min-h-11">
            Delete this slip
          </button>
          {files.length > 1 && (
            <div className="pair">
              <button type="button" onClick={() => show(-1)} className="btn btn-pale cut-r">
                Previous
              </button>
              <button type="button" onClick={() => show(1)} className="btn btn-pale cut-l">
                Next
              </button>
            </div>
          )}
        </div>
      }
    >
      <SlipPicture
        url={slip.url}
        alt={`Slip ${currentIndex + 1}`}
        isPdf={slip.file?.type === 'application/pdf' || isPdfName(slip.file?.name)}
      />
      {methodId && (
        <div className="mt-4">
          <AccountCheck
            sbu={selectedSbu}
            method={methodId}
            accountNo={slip.accountNo}
            fileName={slip.file?.name}
            slip={slip}
            allowedAccounts={allowedAccounts}
            onAccept={(isClose) => (isClose ? onApproveFuzzy : onApprove)(methodId, slip.slipId)}
            onReject={() => onDelete(currentIndex)}
          />
        </div>
      )}
      {methodId?.toLowerCase().startsWith('cancel') && (
        <CancelledInvoice vehicle={slip.vehicleNo} invoice={slip.referenceNo} />
      )}
    </Window>
  );
}

/** One saved slip, opened from the history. */
export function SlipPreviewModal({
  isOpen,
  onClose,
  slip,
  selectedSbu,
  onApprove,
  onApproveFuzzy,
  onDelete,
  allowedAccounts,
}) {
  if (!isOpen || !slip?.url) return null;

  const url = slip.url.replace(/^http:\/\/localhost:8000/, '');
  const method = slip.payment_method?.toLowerCase();

  return (
    <Window
      title={slip.filename}
      note={`${methodLabel(method)}, ${money(slip.extracted_amount)}`}
      onClose={onClose}
      layer="z-[250]"
    >
      <SlipPicture url={url} alt={slip.filename} isPdf={isPdfName(url) || isPdfName(slip.filename)} />
      {slip.account_no && method && (
        <div className="mt-4">
          <AccountCheck
            sbu={selectedSbu}
            method={method}
            accountNo={slip.account_no}
            fileName={slip.filename}
            slip={slip}
            allowedAccounts={allowedAccounts}
            onAccept={(isClose) => {
              (isClose ? onApproveFuzzy : onApprove)(slip.payment_method, slip.slipId);
              onClose();
            }}
            onReject={() => {
              onDelete();
              onClose();
            }}
          />
        </div>
      )}
      {method === 'cancel' && <CancelledInvoice vehicle={slip.vehicle_no} invoice={slip.reference_no} />}
    </Window>
  );
}
