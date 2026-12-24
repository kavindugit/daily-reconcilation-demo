'use client';

import React from 'react';
import { Cell, HeadCell, Row, Table } from './ui';
import { money } from '../utils/format';

const SparepartsTable = ({ breakdown, getSbuLabel, session }) => {
  if (!breakdown || breakdown.length === 0) return null;

  const expectedTotal = breakdown.reduce((sum, item) => sum + (item.total_amount || 0), 0);
  const block = 'grid-cols-[minmax(0,1fr)_auto] gap-x-5 py-3';

  return (
    <section className="mt-9 max-w-[44rem]">
      <h3 className="t-3">Spareparts sold by {getSbuLabel(session)}</h3>
      <p className="mb-2 mt-1 text-soft max-md:border-b-2 max-md:border-ink max-md:pb-3">
        The system gave these spareparts invoices to {getSbuLabel(session)}.
      </p>
      <Table>
        <thead>
          <Row>
            <HeadCell>Invoice</HeadCell>
            <HeadCell>Manager</HeadCell>
            <HeadCell className="text-right">Expected revenue (LKR)</HeadCell>
          </Row>
        </thead>
        <tbody>
          {breakdown.map((inv) => (
            <Row key={inv.invoice_id} className={block}>
              <Cell className="font-semibold">{inv.invoice_id}</Cell>
              <Cell className="row-start-2 max-md:text-soft">{inv.manager_name || 'N/A'}</Cell>
              <Cell className="text-right">{money(inv.total_amount)}</Cell>
            </Row>
          ))}
        </tbody>
        <tfoot>
          <Row className={`font-semibold max-md:grid ${block}`}>
            <th role="rowheader" scope="row" colSpan={2}>
              Total
            </th>
            <Cell className="text-right">{money(expectedTotal)}</Cell>
          </Row>
        </tfoot>
      </Table>
    </section>
  );
};

export default SparepartsTable;
