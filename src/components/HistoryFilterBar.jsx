'use client';

import React from 'react';
import { Field, Filters } from './ui';
import { formatDay } from '../utils/format';
import { hasFullAccess } from '../utils/permissions';

const STATUS_LABELS = { RECONCILED: 'Verified', DISCREPANCY: 'Discrepancy', SETTLED: 'Settled' };

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const HistoryFilterBar = ({
  user,
  historyStartDate,
  setHistoryStartDate,
  historyEndDate,
  setHistoryEndDate,
  historySbuFilter,
  setHistorySbuFilter,
  historyBranchFilter,
  setHistoryBranchFilter,
  historyStatusFilter,
  setHistoryStatusFilter,
  onApplyFilters,
  totalRecords,
  loading,
}) => {
  const isAdminOrAccountant = hasFullAccess(user) || user === 'system_admin@demo' || user === 'systemadmin@demo';
  const showBranchFilter = isAdminOrAccountant && (historySbuFilter === 'spareparts' || historySbuFilter === 'all');

  const clearSbu = () => {
    setHistorySbuFilter('all');
    setHistoryBranchFilter('all');
  };

  const active = [
    historyStartDate && {
      text: `From ${formatDay(historyStartDate)}`,
      action: 'Remove start date filter',
      clear: () => setHistoryStartDate(''),
    },
    historyEndDate && {
      text: `To ${formatDay(historyEndDate)}`,
      action: 'Remove end date filter',
      clear: () => setHistoryEndDate(''),
    },
    historySbuFilter !== 'all' && {
      text: capital(historySbuFilter),
      action: 'Remove branch filter',
      clear: clearSbu,
    },
    historyBranchFilter !== 'all' && {
      text: `Spareparts from ${capital(historyBranchFilter)}`,
      action: 'Remove spareparts filter',
      clear: () => setHistoryBranchFilter('all'),
    },
    historyStatusFilter !== 'all' && {
      text: STATUS_LABELS[historyStatusFilter] || historyStatusFilter,
      action: 'Remove status filter',
      clear: () => setHistoryStatusFilter('all'),
    },
  ].filter(Boolean);

  const clear = (filters) => {
    filters.forEach((filter) => filter.clear());
    setTimeout(onApplyFilters, 0);
  };

  return (
    <section aria-label="Filter the days">
      <Filters id="historyFilters" label="Filter the days">
        <Field label="From" htmlFor="historyFilterStartDate" className="md:min-w-[9.5rem] md:flex-1">
          <input
            id="historyFilterStartDate"
            type="date"
            value={historyStartDate}
            onChange={(e) => setHistoryStartDate(e.target.value)}
            className="field"
          />
        </Field>

        <Field label="To" htmlFor="historyFilterEndDate" className="md:min-w-[9.5rem] md:flex-1">
          <input
            id="historyFilterEndDate"
            type="date"
            value={historyEndDate}
            onChange={(e) => setHistoryEndDate(e.target.value)}
            className="field"
          />
        </Field>

        {/* Accountants and admins see every branch, so only they can choose one */}
        {isAdminOrAccountant && (
          <Field label="Branch" htmlFor="historyFilterSbu" className="md:min-w-[9.5rem] md:flex-1">
            <select
              id="historyFilterSbu"
              value={historySbuFilter}
              onChange={(e) => {
                setHistorySbuFilter(e.target.value);
                setHistoryBranchFilter('all');
              }}
              className="field"
            >
              <option value="all">All branches</option>
              <option value="harbour">Harbour</option>
              <option value="central">Central</option>
              <option value="airport">Airport</option>
              <option value="spareparts">Spareparts</option>
            </select>
          </Field>
        )}

        {/* Spareparts are sent in by more than one branch */}
        {showBranchFilter && (
          <Field label="Spareparts from" htmlFor="historyFilterBranch" className="md:min-w-[9.5rem] md:flex-1">
            <select
              id="historyFilterBranch"
              value={historyBranchFilter}
              onChange={(e) => setHistoryBranchFilter(e.target.value)}
              className="field"
            >
              <option value="all">All branches</option>
              <option value="harbour">Harbour</option>
              <option value="central">Central</option>
              <option value="spareparts">Spareparts division</option>
            </select>
          </Field>
        )}

        <Field label="Status" htmlFor="historyFilterStatus" className="md:min-w-[9.5rem] md:flex-1">
          <select
            id="historyFilterStatus"
            value={historyStatusFilter}
            onChange={(e) => setHistoryStatusFilter(e.target.value)}
            className="field"
          >
            <option value="all">All statuses</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>

        <div className="pair max-md:col-span-2">
          <button
            type="button"
            onClick={onApplyFilters}
            disabled={loading}
            className={`btn btn-solid max-md:flex-1 ${active.length > 0 ? 'cut-r' : ''}`}
          >
            Apply filters
          </button>
          {active.length > 0 && (
            <button type="button" id="historyFilterClearAll" onClick={() => clear(active)} className="btn btn-pale cut-l">
              Clear
            </button>
          )}
        </div>
      </Filters>

      {active.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          {active.map((filter) => (
            <button
              key={filter.action}
              type="button"
              aria-label={`${filter.text}. ${filter.action}`}
              onClick={() => clear([filter])}
              className="inline-flex min-h-11 items-center gap-2 bg-wash px-3 hover:bg-wash-deep md:min-h-9"
            >
              {filter.text}
              <svg viewBox="0 0 20 20" aria-hidden="true" className="h-3.5 w-3.5 text-cobalt">
                <path d="M3 3L17 17M17 3L3 17" stroke="currentColor" strokeWidth="3" />
              </svg>
            </button>
          ))}
          {totalRecords !== undefined && <p className="ml-auto pl-3 text-soft">{totalRecords} records found</p>}
        </div>
      )}
    </section>
  );
};

export default HistoryFilterBar;
