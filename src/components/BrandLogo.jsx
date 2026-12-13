'use client';

import React from 'react';

export function BrandLogoMark({ size = 40, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="autoledger-mark-grad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e3a8a" />
          <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#autoledger-mark-grad)" />
      <rect x="13" y="15" width="24" height="5" rx="2.5" fill="white" fillOpacity="0.95" />
      <rect x="13" y="25" width="18" height="5" rx="2.5" fill="white" fillOpacity="0.72" />
      <rect x="13" y="35" width="12" height="5" rx="2.5" fill="white" fillOpacity="0.52" />
      <circle cx="43" cy="41" r="12" fill="#0f172a" fillOpacity="0.28" />
      <circle cx="43" cy="41" r="10.5" fill="#10b981" />
      <path
        d="M38.5 41.2L41.6 44.3L47.8 38.1"
        stroke="white"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default BrandLogoMark;
