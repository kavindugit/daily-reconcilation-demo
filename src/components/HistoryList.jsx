'use client';

import React from 'react';
import { Cell, Difference, Differs, Good, HeadCell, Row, Table } from './ui';
import { formatDay, money } from '../utils/format';
import { getSbuLabel } from '../utils/slipChecks';

export function SessionStatus({ status }) {
  if (status === 'RECONCILED') return <Good>Verified</Good>;
  if (status === 'SETTLED') return <Good>Settled</Good>;
  if (status === 'DISCREPANCY') return <Differs>Discrepancy</Differs>;
  return null;
}

/**
 * Every checked day. From 900 px it is a table. On a phone each day is a block,
 * with the sales and the bank slips facing each other and the difference below.
 */
export default function HistoryList({ sessions, onReview }) {
  return (
    <Table>
      <thead>
        <Row>
          <HeadCell>Date</HeadCell>
          <HeadCell>Branch</HeadCell>
          <HeadCell className="text-right">Sold (LKR)</HeadCell>
          <HeadCell className="text-right">On the slips (LKR)</HeadCell>
          <HeadCell className="text-right">Difference (LKR)</HeadCell>
          <HeadCell>Status</HeadCell>
          <HeadCell>
            <span className="sr-only">Review</span>
          </HeadCell>
        </Row>
      </thead>
      <tbody>
        {sessions.map((session, i) => {
          const branch = getSbuLabel(session);
          const date = formatDay(session.date);
          const totals = session.totals || {};
          const hasLateSlip = (session.uploaded_slips || []).some((slip) => slip.is_delayed);

          return (
            <Row key={`${session.date}_${session.sbu}_${i}`} className="grid-cols-6 gap-x-1.5 py-4 md:hover:bg-mist">
              <Cell className="col-span-4 row-start-2 max-md:text-soft">
                <span className="md:font-semibold">{date}</span>
                <span className="block text-sm text-soft max-md:hidden">by {session.auditor_id}</span>
              </Cell>
              <Cell className="col-span-4 row-start-1 max-md:text-lg max-md:font-semibold">{branch}</Cell>
              <Cell label="Sold" className="col-span-3 mt-3 text-right max-md:duo-side max-md:cut-r md:mt-0">
                <span className="max-md:text-lg max-md:font-semibold">
                  {money(totals.declared_ledger ?? totals.expected_revenue)}
                </span>
              </Cell>
              <Cell label="On the slips" className="col-span-3 mt-3 max-md:duo-side max-md:cut-l md:mt-0 md:text-right">
                <span className="max-md:text-lg max-md:font-semibold">{money(totals.verified_ocr)}</span>
              </Cell>
              <Cell label="Difference" className="col-span-4 mt-3 md:mt-0 md:text-right">
                <Difference value={totals.variance} className="max-md:text-lg" />
              </Cell>
              <Cell className="col-span-2 col-start-5 row-span-2 row-start-1 max-md:text-right">
                <SessionStatus status={session.status} />
                {hasLateSlip && <span className="block text-sm text-soft">Late slip</span>}
              </Cell>
              <Cell className="col-span-2 mt-3 self-end text-right md:mt-0">
                <button
                  type="button"
                  onClick={() => onReview(session)}
                  className={`btn cut-l ${session.status === 'DISCREPANCY' ? 'btn-solid' : 'btn-pale'}`}
                >
                  Review
                  <span className="sr-only">
                    {branch}, {date}
                  </span>
                </button>
              </Cell>
            </Row>
          );
        })}
      </tbody>
    </Table>
  );
}
