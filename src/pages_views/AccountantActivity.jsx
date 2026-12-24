'use client';

import React, { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../context/AuthContext';
import { Cell, Field, Filters, HeadCell, Problem, Row, Table, Working } from '../components/ui';
import { formatDay, formatTime, money } from '../utils/format';

const ACTIONS = { TRANSFER: 'Fund transfer', SETTLEMENT: 'Settlement' };

/** The detail comes as "Transferred to 2026-12-20: CASH 3000" or "CASH - harbour - MANUAL_ADJUSTMENT (SETTLED)". */
const readable = (detail) =>
  String(detail || '')
    .replace(/\d{4}-\d{2}-\d{2}/g, formatDay)
    .replace(/\b(\d+(?:\.\d+)?)(?=,|$)/g, (amount) => money(amount))
    .replace(/ - ([a-z])/g, (_, first) => `, ${first.toUpperCase()}`)
    .replace(/\b(?!AMEX\b)[A-Z][A-Z_]{2,}\b/g, (code) => code.toLowerCase().replace(/_/g, ' '))
    .replace(/ - /g, ', ')
    .replace(/^./, (first) => first.toUpperCase());

const capital = (text) => String(text || '').replace(/^./, (first) => first.toUpperCase());

const AccountantActivity = () => {
  const { token } = useContext(AuthContext);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ user: '', type: '', start_date: '', end_date: '' });

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => v && params.append(k, v));
      const res = await fetch(`/api/v2/reconciliation/accountant-activity?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail || 'Failed to load activity');
      setRows(body.data || []);
    } catch (e) {
      setError(e.message);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="wrap pb-16 pt-7 md:pt-10">
      <h1 className="t-2">Accountant activity</h1>
      <p className="mt-2 text-soft">Every fund transfer and every settled difference, with the name of who did it.</p>

      <section aria-label="Filter the activity" className="mt-6 md:mt-8">
        <Filters id="activityFilters" label="Filter the activity">
          <Field label="Accountant" htmlFor="activity-user" className="max-md:col-span-2 md:min-w-[14rem] md:flex-[1.6]">
            <input
              id="activity-user"
              className="field"
              placeholder="Name or username"
              value={filters.user}
              onChange={(e) => setFilters({ ...filters, user: e.target.value })}
            />
          </Field>
          <Field label="Action" htmlFor="activity-type" className="max-md:col-span-2 md:min-w-[9.5rem] md:flex-1">
            <select
              id="activity-type"
              className="field"
              value={filters.type}
              onChange={(e) => setFilters({ ...filters, type: e.target.value })}
            >
              <option value="">All actions</option>
              <option value="TRANSFER">Fund transfers</option>
              <option value="SETTLEMENT">Settlements</option>
            </select>
          </Field>
          <Field label="From" htmlFor="activity-from" className="md:min-w-[9.5rem] md:flex-1">
            <input
              id="activity-from"
              type="date"
              className="field"
              value={filters.start_date}
              onChange={(e) => setFilters({ ...filters, start_date: e.target.value })}
            />
          </Field>
          <Field label="To" htmlFor="activity-to" className="md:min-w-[9.5rem] md:flex-1">
            <input
              id="activity-to"
              type="date"
              className="field"
              value={filters.end_date}
              onChange={(e) => setFilters({ ...filters, end_date: e.target.value })}
            />
          </Field>
          <button id="activity-apply" type="button" onClick={load} className="btn btn-solid max-md:col-span-2">
            Apply filters
          </button>
        </Filters>
      </section>

      <Problem className="mt-6">{error}</Problem>

      <div className="mt-6 max-md:border-t-2 max-md:border-ink md:mt-8">
        {loading ? (
          <div className="py-14">
            <Working>Loading the activity</Working>
          </div>
        ) : rows.length === 0 ? (
          <div className="border-ink py-10 md:border-t-2">
            <p className="t-3">Nothing found</p>
            <p className="mt-1.5 text-soft">No accountant activity was recorded for these filters.</p>
          </div>
        ) : (
          <Table>
            <thead>
              <Row>
                <HeadCell>When</HeadCell>
                <HeadCell>Accountant</HeadCell>
                <HeadCell>Action</HeadCell>
                <HeadCell>Branch and day</HeadCell>
                <HeadCell>Detail</HeadCell>
                <HeadCell className="text-right">Amount (LKR)</HeadCell>
              </Row>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <Row key={i} className="grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-1 py-4 md:hover:bg-mist">
                  <Cell className="row-start-4 text-soft md:whitespace-nowrap">{formatTime(row.at)}</Cell>
                  <Cell className="row-start-2">{row.by_name || row.by || 'Not recorded'}</Cell>
                  <Cell className="row-start-1 font-semibold max-md:text-lg">{ACTIONS[row.type] || ACTIONS.SETTLEMENT}</Cell>
                  <Cell className="col-start-2 row-start-2 max-md:text-right">
                    {capital(row.sbu)}
                    <span className="block text-soft max-md:hidden">{formatDay(row.session_date)}</span>
                    <span className="text-soft md:hidden">, {formatDay(row.session_date)}</span>
                  </Cell>
                  <Cell className="col-span-2 row-start-3 [overflow-wrap:anywhere] md:w-[32%]">{readable(row.detail)}</Cell>
                  <Cell className="col-start-2 row-start-1 text-right font-semibold max-md:text-lg">{money(row.amount)}</Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        )}
      </div>
    </div>
  );
};

export default AccountantActivity;
