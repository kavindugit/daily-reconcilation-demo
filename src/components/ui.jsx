'use client';

import React, { useEffect, useRef, useState } from 'react';
import BrandLogoMark from './BrandLogo';
import { money } from '../utils/format';

export function Tick({ className = 'h-[1.05rem] w-[1.25rem]' }) {
  return (
    <svg
      viewBox="0 0 27 23"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 self-center ${className}`}
    >
      <path d="M3 12.5C5 14 7 17 8.6 20.4C12 12 17 6 24 2" />
    </svg>
  );
}

/** Checked and in order. */
export function Good({ children }) {
  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap font-semibold text-cobalt">
      <Tick />
      {children}
    </span>
  );
}

/** Something that differs. Apart from form errors, nothing else is red. */
export function Differs({ children }) {
  return <span className="font-semibold text-pen">{children}</span>;
}

/** "2,500.00 over", "3,200.50 short" or "0.00". More on the slip than was sold is over. */
export function Difference({ value, className = '' }) {
  const amount = money(Math.abs(value || 0));
  if (amount === '0.00') return <span className={`text-soft ${className}`}>{amount}</span>;
  return (
    <span className={`whitespace-nowrap font-semibold text-pen ${className}`}>
      {amount} {value > 0 ? 'over' : 'short'}
    </span>
  );
}

/** What was sold and what the bank slips say, side by side. */
export function SoldAndSlip({ sold, slip, slipLabel = 'On the slips' }) {
  return (
    <dl className="duo">
      <div className="duo-side cut-r text-right">
        <dt className="text-soft">Sold</dt>
        <dd className="text-xl font-semibold">{money(sold)}</dd>
      </div>
      <div className="duo-side cut-l">
        <dt className="text-soft">{slipLabel}</dt>
        <dd className="text-xl font-semibold">{typeof slip === 'number' ? money(slip) : slip}</dd>
      </div>
    </dl>
  );
}

/** One line of a list: what it is on the left, its value on the right. */
export function Line({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-5 py-1">
      <dt className="text-soft">{label}</dt>
      <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** Shown while something loads. The words matter: the mark stands still for people who turn animations off. */
export function Working({ children }) {
  return (
    <p role="status" className="flex items-center gap-4 text-soft">
      <BrandLogoMark working className="h-5 w-[1.375rem] text-cobalt" />
      {children}
    </p>
  );
}

export function PageWorking() {
  return (
    <div className="grid min-h-screen place-items-center p-6">
      <Working>Opening AutoLedger</Working>
    </div>
  );
}

/** An error in what somebody typed or sent. */
export function Problem({ children, className = '' }) {
  if (!children) return null;
  return (
    <p role="alert" className={`font-semibold text-pen ${className}`}>
      {children}
    </p>
  );
}

/** A label above the box it belongs to. */
export function Field({ label, htmlFor, className = '', children }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={htmlFor} className="mb-1.5 block font-semibold">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Filters sit in a row. On a phone they stay folded, so the first results are on the first screen. */
export function Filters({ id, label, children }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => setIsOpen(!isOpen)}
        className="btn btn-pale w-full md:hidden"
      >
        {isOpen ? 'Hide the filters' : label}
      </button>
      <div
        id={id}
        className={`${isOpen ? 'max-md:grid' : 'max-md:hidden'} grid-cols-2 gap-x-3 gap-y-4 max-md:mt-4 md:flex md:flex-wrap md:items-end`}
      >
        {children}
      </div>
    </>
  );
}

/** Views to switch between. A thick blue line marks the open one. */
export function Tabs({ label, items, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-x-6 border-b">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
          className={`-mb-px min-h-11 border-b-[3px] font-semibold ${
            value === item.id
              ? 'border-cobalt text-cobalt'
              : 'border-transparent text-soft hover:border-rule hover:text-ink'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function Pager({ note, onPrevious, onNext, isFirst, isLast }) {
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 pt-5">
      <p className="text-soft">{note}</p>
      <div className="pair">
        <button type="button" onClick={onPrevious} disabled={isFirst} aria-label="Previous page" className="btn btn-pale cut-r">
          Previous
        </button>
        <button type="button" onClick={onNext} disabled={isLast} aria-label="Next page" className="btn btn-pale cut-l">
          Next
        </button>
      </div>
    </nav>
  );
}

/*
 * Table parts. On a narrow screen the rows are laid out as blocks, and some
 * browsers then forget that they are a table, so every part names its own role.
 * A cell with a label shows it there, because the column headings are gone.
 */
export const Table = ({ className = 'stack-md', ...props }) => (
  <table role="table" className={`ledger ${className}`} {...props} />
);

export const HeadCell = (props) => <th role="columnheader" scope="col" {...props} />;

export const Row = (props) => <tr role="row" {...props} />;

export function Cell({ label = null, children, ...props }) {
  return (
    <td role="cell" {...props}>
      {label && (
        <span aria-hidden="true" className="cell-label">
          {label}
        </span>
      )}
      {children}
    </td>
  );
}

const openWindows = [];

const keepTabInside = (event, box) => {
  const stops = box.querySelectorAll(
    'a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, summary'
  );
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const here = document.activeElement;
  if (event.shiftKey && (here === first || here === box)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && here === last) {
    event.preventDefault();
    first.focus();
  }
};

/**
 * The white window every pop-up uses. It fills a phone's screen, unless it is
 * small. With keepOpen, only its own buttons close it, so nothing typed is lost.
 */
export function Window({
  label = '',
  title,
  note = null,
  footer = null,
  onClose,
  children,
  small = false,
  keepOpen = false,
  width = 'sm:max-w-3xl',
  layer = 'z-[100]',
}) {
  const box = useRef(null);
  const close = useRef(onClose);

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = /** @type {HTMLElement | null} */ (document.activeElement);
    const self = box.current;
    openWindows.push(self);
    self.focus({ preventScroll: true });

    const onKeyDown = (event) => {
      if (openWindows[openWindows.length - 1] !== self) return;
      if (event.key === 'Escape' && !keepOpen) close.current?.();
      if (event.key === 'Tab') keepTabInside(event, self);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openWindows.splice(openWindows.indexOf(self), 1);
      opener?.focus?.({ preventScroll: true });
    };
  }, [keepOpen]);

  return (
    <div
      className={`fixed inset-0 flex items-end justify-center bg-ink/60 sm:p-6 ${
        small ? 'sm:items-center' : 'sm:items-start sm:pt-[6vh]'
      } ${layer}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !keepOpen) onClose();
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label || (typeof title === 'string' ? title : undefined)}
        tabIndex={-1}
        className={`flex w-full flex-col bg-white outline-none sm:h-auto sm:max-h-full ${
          small ? 'max-h-full' : 'h-full'
        } ${width}`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b-2 border-ink px-4 py-3 sm:px-7 sm:py-4">
          <div className="min-w-0 self-center">
            <h2 className="t-3 [overflow-wrap:anywhere]">{title}</h2>
            {note && <div className="mt-1 text-soft">{note}</div>}
          </div>
          {onClose && (
            <button type="button" data-close-window onClick={onClose} className="btn btn-pale cut-l shrink-0">
              Close
            </button>
          )}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-7 sm:py-6">{children}</div>
        {footer && <footer className="shrink-0 border-t px-4 py-3 sm:px-7 sm:py-4">{footer}</footer>}
      </div>
    </div>
  );
}
