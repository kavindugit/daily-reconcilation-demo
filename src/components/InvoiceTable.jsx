'use client';

import React from 'react';
import { HeadCell, Row, Table, Tick } from './ui';
import { money } from '../utils/format';

const shortLabel = (method) => (method.id === 'driver_commission' ? 'Driver comm.' : method.label);

// The places in a block: invoice and amount on the first line, then the payment methods.
const block = 'grid-cols-6 items-end gap-x-1.5 gap-y-2.5 py-4';
const firstPlace = 'col-span-3 sm:col-span-4';
const lastPlace = 'col-span-3 col-start-4 row-start-1 text-right font-semibold sm:col-span-2 sm:col-start-5';
const methodPlace = 'col-span-2 sm:col-span-1 lg:text-right';

/**
 * How each invoice was paid. From 1120 px it is a table with nine columns. On a
 * smaller screen every invoice is a block with its payment boxes under it.
 */
export default function InvoiceTable({ invoices, methods, payments, canEdit, isMatched, onChange, totals = null }) {
  return (
    <Table className="stack-lg">
      <thead>
        <Row>
          <HeadCell>Invoice</HeadCell>
          <HeadCell>Manager</HeadCell>
          {methods.map((method) => (
            <HeadCell key={method.id} title={method.label} className="text-right">
              {shortLabel(method)}
            </HeadCell>
          ))}
          <HeadCell className="text-right">Invoice amount</HeadCell>
        </Row>
      </thead>
      <tbody>
        {invoices.map((invoice) => {
          const editable = canEdit(invoice);
          const matched = isMatched(invoice);
          return (
            <Row key={invoice.invoice_id} className={block}>
              <td role="cell" className={`${firstPlace} font-semibold`}>
                {invoice.invoice_id}
                <span className="ml-2 font-normal text-soft lg:hidden">{invoice.manager_name}</span>
              </td>
              <td role="cell" className="max-lg:hidden">
                {invoice.manager_name || 'N/A'}
              </td>
              {methods.map((method) => {
                const value = payments[invoice.invoice_id]?.[method.id];
                const isEmpty = !editable && !Number(value);
                return (
                  <td key={method.id} role="cell" className={`${methodPlace} ${isEmpty ? 'max-lg:hidden' : ''}`}>
                    <span aria-hidden="true" className="mb-1 block text-sm text-soft lg:hidden">
                      {shortLabel(method)}
                    </span>
                    {editable ? (
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        aria-label={`${method.label}, invoice ${invoice.invoice_id}`}
                        value={value || ''}
                        onChange={(e) => onChange(invoice.invoice_id, method.id, e.target.value)}
                        className="field no-spinner px-2 text-right lg:min-h-[2.375rem] lg:py-1"
                      />
                    ) : (
                      !isEmpty && money(value)
                    )}
                  </td>
                );
              })}
              <td role="cell" className={lastPlace}>
                <span className={`inline-flex items-baseline gap-2 ${matched ? 'text-cobalt' : ''}`}>
                  {matched && <Tick />}
                  {money(invoice.total_amount)}
                </span>
              </td>
            </Row>
          );
        })}
      </tbody>
      {totals && (
        <tfoot>
          <Row className={`${block} font-semibold`}>
            <th role="rowheader" scope="row" colSpan={2} className={firstPlace}>
              Day total
            </th>
            {methods.map((method) => (
              <td key={method.id} role="cell" className={methodPlace}>
                <span aria-hidden="true" className="mb-1 block text-sm font-normal text-soft lg:hidden">
                  {shortLabel(method)}
                </span>
                {money(totals[method.id])}
              </td>
            ))}
            <td role="cell" className={lastPlace}>
              {money(totals.invoices)}
            </td>
          </Row>
        </tfoot>
      )}
    </Table>
  );
}
