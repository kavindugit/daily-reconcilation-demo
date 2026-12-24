'use client';

import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Cell, Differs, Field, Filters, Good, HeadCell, Pager, Row, Table, Working } from '../components/ui';
import { plainCode } from '../utils/format';

const CATEGORIES = {
  AUTHENTICATION: 'Authentication',
  DATA_ACCESS: 'Data access (GET)',
  DATA_MODIFICATION: 'Data modification (POST/PUT)',
  UI_INTERACTION: 'Screen event',
  SECURITY: 'Security alert',
};

function Outcome({ status }) {
  if (status === 'SUCCESS') return <Good>Success</Good>;
  if (status === 'FAILURE') return <Differs>Failure</Differs>;
  return <span className="font-semibold">{plainCode(status)}</span>;
}

const AuditLogs = () => {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const limit = 50;

  // Filters
  const [userId, setUserId] = useState('');
  const [eventType, setEventType] = useState('');
  const [dateRange, setDateRange] = useState({ start: '', end: '' });

  const fetchLogs = async () => {
    setLoading(true);
    try {
      const params = {
        skip: page * limit,
        limit,
      };
      if (userId) params.user_id = userId;
      if (eventType) params.event_type = eventType;
      if (dateRange.start) params.start_date = new Date(dateRange.start).toISOString();
      if (dateRange.end) {
        const end = new Date(dateRange.end);
        end.setHours(23, 59, 59, 999);
        params.end_date = end.toISOString();
      }

      const response = await axios.get('/api/audit', { params });
      setLogs(response.data.logs);
      setTotal(response.data.total);
    } catch (error) {
      console.error('Failed to fetch audit logs', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const handleFilterSubmit = (e) => {
    e.preventDefault();
    setPage(0);
    fetchLogs();
  };

  return (
    <div className="wrap pb-16 pt-7 md:pt-10">
      <h1 className="t-2">Audit logs</h1>
      <p className="mt-2 text-soft">Every event in the system and who caused it, newest first.</p>

      <form onSubmit={handleFilterSubmit} aria-label="Filter the events" className="mt-6 md:mt-8">
        <Filters id="auditFilters" label="Filter the events">
          <Field label="Username" htmlFor="audit-user-id" className="max-md:col-span-2 md:min-w-[12rem] md:flex-[1.4]">
            <input
              id="audit-user-id"
              type="text"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              className="field"
              placeholder="For example harbour@demo"
            />
          </Field>
          <Field label="Kind of event" htmlFor="audit-event-cat" className="max-md:col-span-2 md:min-w-[12rem] md:flex-[1.4]">
            <select id="audit-event-cat" value={eventType} onChange={(e) => setEventType(e.target.value)} className="field">
              <option value="">All events</option>
              {Object.entries(CATEGORIES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="From" htmlFor="audit-start-date" className="md:min-w-[9.5rem] md:flex-1">
            <input
              id="audit-start-date"
              type="date"
              value={dateRange.start}
              onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
              className="field"
            />
          </Field>
          <Field label="To" htmlFor="audit-end-date" className="md:min-w-[9.5rem] md:flex-1">
            <input
              id="audit-end-date"
              type="date"
              value={dateRange.end}
              onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
              className="field"
            />
          </Field>
          <button type="submit" className="btn btn-solid max-md:col-span-2">
            Apply filters
          </button>
        </Filters>
      </form>

      <div className="mt-6 max-lg:border-t-2 max-lg:border-ink md:mt-8">
        {loading ? (
          <div className="py-14">
            <Working>Loading the events</Working>
          </div>
        ) : logs.length === 0 ? (
          <div className="border-ink py-10 lg:border-t-2">
            <p className="t-3">Nothing found</p>
            <p className="mt-1.5 text-soft">No events match these filters.</p>
          </div>
        ) : (
          <Table className="stack-lg lg:table-fixed">
            <colgroup>
              <col className="w-[15%]" />
              <col className="w-[17%]" />
              <col className="w-[21%]" />
              <col className="w-[22%]" />
              <col className="w-[10%]" />
              <col className="w-[15%]" />
            </colgroup>
            <thead>
              <Row>
                <HeadCell>Time (UTC)</HeadCell>
                <HeadCell>Username</HeadCell>
                <HeadCell>Event</HeadCell>
                <HeadCell>Page or address</HeadCell>
                <HeadCell>Result</HeadCell>
                <HeadCell>Details</HeadCell>
              </Row>
            </thead>
            <tbody>
              {logs.map((log) => (
                <Row key={log.id} className="grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-1 py-4 [overflow-wrap:anywhere]">
                  <Cell className="col-span-2 row-start-3 text-soft">
                    {new Date(log.timestamp).toISOString().replace('T', ' ').substring(0, 19)}
                    <span className="lg:hidden"> UTC</span>
                  </Cell>
                  <Cell className="col-span-2 row-start-2">{log.user_id || 'Not signed in'}</Cell>
                  <Cell className="row-start-1">
                    <span className="font-semibold">{plainCode(log.event_action || log.event_type)}</span>
                    <span className="block text-sm text-soft">{CATEGORIES[log.event_category] || plainCode(log.event_category)}</span>
                  </Cell>
                  <Cell className="col-span-2 row-start-4 text-soft">{log.resource_accessed || log.route || 'None'}</Cell>
                  <Cell className="col-start-2 row-start-1">
                    <Outcome status={log.action_status || 'SUCCESS'} />
                  </Cell>
                  <Cell className="col-span-2 row-start-5">
                    <details>
                      <summary className="link inline-flex min-h-9 cursor-pointer list-none items-center lg:min-h-0">
                        See the details
                      </summary>
                      <dl className="mt-1.5 text-sm">
                        <dt className="text-soft">Reference</dt>
                        <dd>{log.correlation_id || log.session_id || 'None'}</dd>
                        <dt className="mt-1.5 text-soft">What was sent</dt>
                        <dd>
                          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap font-sans">
                            {JSON.stringify(log.event_metadata, null, 2) || 'Nothing'}
                          </pre>
                        </dd>
                      </dl>
                    </details>
                  </Cell>
                </Row>
              ))}
            </tbody>
          </Table>
        )}

        <Pager
          note={`${total === 0 ? 0 : Math.min(page * limit + 1, total)} to ${Math.min((page + 1) * limit, total)} of ${total} events`}
          isFirst={page === 0}
          isLast={(page + 1) * limit >= total}
          onPrevious={() => setPage((p) => Math.max(0, p - 1))}
          onNext={() => setPage((p) => p + 1)}
        />
      </div>
    </div>
  );
};

export default AuditLogs;
