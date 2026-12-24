import React from 'react';

/**
 * The Steadymere mark: three lines of a list, and the middle one doesn't agree.
 * The lines take the text colour. The odd one is always yellow.
 */
export function BrandLogoMark({ className = 'h-5 w-[1.375rem]', working = false }) {
  return (
    <svg
      viewBox="0 0 12 11"
      fill="currentColor"
      aria-hidden="true"
      className={`shrink-0 ${working ? 'mark-working' : ''} ${className}`}
    >
      <path d="M0 0h9v3h-9zM0 8h9v3h-9z" />
      <path d="M3 4h9v3h-9z" fill="#ffb02e" />
    </svg>
  );
}

export default BrandLogoMark;
