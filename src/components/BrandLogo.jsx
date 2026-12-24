import React from 'react';

/** The Steadymere mark: two blocks that face each other. It takes the text colour. */
export function BrandLogoMark({ className = 'h-5 w-7', working = false }) {
  return (
    <svg
      viewBox="0 0 98 70"
      fill="currentColor"
      aria-hidden="true"
      className={`shrink-0 overflow-visible ${working ? 'mark-working' : ''} ${className}`}
    >
      <path d="M0 0H30L44 14V56L30 70H0V0Z" />
      <path d="M68 0H98V70H68L54 56V14L68 0Z" />
    </svg>
  );
}

export default BrandLogoMark;
