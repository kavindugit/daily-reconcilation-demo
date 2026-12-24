'use client';

import React from 'react';
import { SlipPicture } from './SlipWindows';
import { Tabs, Window, Working } from './ui';

// What the two checking queues share: the page frame, the slip links and the slip window.

const BRANCHES = { harbour: 'Harbour', central: 'Central', airport: 'Airport' };

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export const queueBranch = (sbu, branch) => {
  if (sbu !== 'spareparts') return BRANCHES[sbu] || (sbu ? capital(sbu) : 'Not known');
  if (!branch || branch === 'all') return 'Spareparts';
  return branch === 'spareparts' ? 'Spareparts branch' : `${capital(branch)} spareparts`;
};

export function QueueFrame({
  title,
  text,
  filters,
  filter,
  onFilter,
  onRefresh,
  refreshLabel,
  loading,
  isEmpty,
  children,
}) {
  return (
    <>
      <h1 className="t-2">{title}</h1>
      <p className="mt-2 max-w-[40rem] text-soft">{text}</p>

      <div className="mt-6 flex items-end justify-between gap-5 border-b max-md:border-b-2 max-md:border-ink md:mt-8">
        <div className="[&>div]:border-0">
          <Tabs label="Status" items={filters} value={filter} onChange={onFilter} />
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          aria-label={refreshLabel}
          className="link min-h-11 shrink-0"
        >
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="py-14">
          <Working>Loading the queue</Working>
        </div>
      ) : isEmpty ? (
        <div className="py-10">
          <p className="t-3">All clear</p>
          <p className="mt-1.5 text-soft">{filters.find((item) => item.id === filter)?.empty}</p>
        </div>
      ) : (
        <div className="lg:mt-3">{children}</div>
      )}
    </>
  );
}

export function SlipLink({ name, label = name, onOpen }) {
  return (
    <button
      type="button"
      aria-label={`View slip image ${name}`}
      onClick={onOpen}
      className="link text-left [overflow-wrap:anywhere]"
    >
      {label}
    </button>
  );
}

export function SlipPreview({ url, onClose }) {
  if (!url) return null;
  return (
    <Window title="Slip preview" onClose={onClose} layer="z-50">
      <SlipPicture url={url} alt="The uploaded slip" />
    </Window>
  );
}
