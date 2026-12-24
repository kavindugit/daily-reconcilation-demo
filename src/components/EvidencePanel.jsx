'use client';

import React from 'react';
import { Difference, Good, Problem, SoldAndSlip, Working } from './ui';
import { methodLabel, money } from '../utils/format';
import { validateCancelSlips } from '../utils/slipChecks';

/** One line for each payment method with money in it. Every cancelled invoice has its own. */
const listBoxes = (invoices, methods, payments, getColumnTotal) =>
  methods
    .filter((method) => getColumnTotal(method.id) > 0)
    .flatMap((method) => {
      if (method.id !== 'cancel') return { id: method.id, label: method.label, entered: getColumnTotal(method.id) };
      return invoices
        .map((inv) => ({
          id: `cancel_${inv.invoice_id}`,
          label: `Cancel - ${inv.invoice_id}`,
          entered: parseFloat(payments[inv.invoice_id]?.cancel) || 0,
          isCancel: true,
        }))
        .filter((box) => box.entered > 0);
    });

/** Compares one line with its slips. A cancelled invoice needs two slips for the same amount. */
const compare = (box, files, ocrTotals) => {
  if (!box.isCancel) {
    const read = ocrTotals[box.id] || 0;
    return { read, agrees: read > 0 && box.entered === read };
  }

  const check = validateCancelSlips(files, 1);
  const read =
    check.isValid && files.length > 0
      ? files.reduce((sum, file) => sum + (parseFloat(file.extractedAmount) || 0), 0) / 2
      : 0;
  const agrees = read > 0 && box.entered === read;
  if (!check.isValid && files.length > 0) return { read, agrees: false, problem: check.reason };
  if (files.length === 2 && !agrees) {
    return {
      read,
      agrees,
      problem: `Amount mismatch: the slips show ${money(read)} but the sales show ${money(box.entered)}`,
    };
  }
  return { read, agrees };
};

export default function EvidencePanel({
  panelRef,
  invoices,
  methods,
  payments,
  getColumnTotal,
  uploadedFiles,
  ocrTotals,
  isReading,
  warnings,
  onDismissWarning,
  fileInputKey,
  onSelectFiles,
  onOpenSlips,
  onFinish,
}) {
  return (
    <section ref={panelRef} aria-label="Audit and evidence panel" className="scroll-mt-20">
      <h2 className="t-3">Audit and evidence panel</h2>
      <p className="mt-1 max-w-[40rem] text-soft">
        Upload the bank slips and card machine slips for each payment method. AI reads the amounts and compares them
        with the sales.
      </p>

      <ul className="mt-5 border-t-2 border-ink">
        {listBoxes(invoices, methods, payments, getColumnTotal).map((box) => {
          const files = uploadedFiles[box.id] || [];
          const name = methodLabel(box.label);
          const { read, agrees, problem } = compare(box, files, ocrTotals);
          const warning = warnings[box.id];

          return (
            <li
              key={box.id}
              className="grid gap-x-10 gap-y-3 border-b py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_21rem] lg:items-center"
            >
              <div className="flex items-baseline justify-between gap-4 md:block">
                <h3 className="t-3">{name}</h3>
                <div className="md:mt-1">
                  {isReading[box.id] ? (
                    <Working>Reading the slips</Working>
                  ) : agrees ? (
                    <Good>Verified</Good>
                  ) : read > 0 ? (
                    <Difference value={read - box.entered} className="text-lg" />
                  ) : (
                    <span className="text-soft">Awaiting evidence</span>
                  )}
                </div>
              </div>

              <SoldAndSlip sold={box.entered} slip={isReading[box.id] ? 'Reading' : read} />

              <div className="pair md:col-start-2 lg:col-start-auto lg:justify-end">
                <label className={`btn btn-solid relative max-sm:flex-1 ${files.length > 0 ? 'cut-r' : ''}`}>
                  Upload slips
                  <input
                    key={fileInputKey}
                    type="file"
                    multiple
                    aria-label={`Upload slips for ${name}`}
                    onChange={(e) => {
                      onSelectFiles(box.id, box.label, e.target.files);
                      e.target.value = '';
                    }}
                    className="absolute inset-0 w-full cursor-pointer opacity-0"
                  />
                </label>
                {files.length > 0 && (
                  <button
                    type="button"
                    title="Preview evidence slips"
                    onClick={() => onOpenSlips(box.id)}
                    className="btn btn-pale cut-l max-sm:flex-1"
                  >
                    See {files.length} {files.length === 1 ? 'slip' : 'slips'}
                    <span className="sr-only"> for {name}</span>
                  </button>
                )}
              </div>

              {(warning || (problem && !isReading[box.id])) && (
                <div className="grid gap-1 md:col-span-full">
                  {warning && (
                    <div className="flex items-baseline justify-between gap-5">
                      <Problem>{warning}</Problem>
                      <button
                        type="button"
                        aria-label="Dismiss warning"
                        onClick={() => onDismissWarning(box.id)}
                        className="link shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                  {!isReading[box.id] && <Problem>{problem}</Problem>}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-8 flex flex-col gap-4 bg-wash p-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8 sm:p-7">
        <p className="max-w-[34rem]">
          Before you finish the day, read the summary. It shows every total that agrees and every one that does not.
        </p>
        <button type="button" onClick={onFinish} className="btn btn-lg btn-solid shrink-0">
          Complete reconciliation
        </button>
      </div>
    </section>
  );
}
