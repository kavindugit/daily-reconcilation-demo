'use client';

import React, { useEffect } from 'react';
import { AuthProvider } from '../context/AuthContext';
import { useGlobalAudit } from '../hooks/useGlobalAudit';

function InstallFetchAuthAndAudit({ children }) {
  useGlobalAudit();

  useEffect(() => {
    if (typeof window === 'undefined' || window.__kthFetchPatched) return;
    window.__kthFetchPatched = true;

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (url, options = {}) => {
      let token = null;
      try {
        token = localStorage.getItem('token');
      } catch {
        token = null;
      }

      if (token && typeof url === 'string' && (url.includes('/api/') || url.includes('/v2/'))) {
        const newOptions = { ...options };
        if (newOptions.headers instanceof Headers) {
          newOptions.headers = new Headers(newOptions.headers);
          if (!newOptions.headers.has('Authorization')) {
            newOptions.headers.set('Authorization', `Bearer ${token}`);
          }
        } else {
          newOptions.headers = {
            ...(newOptions.headers || {}),
            Authorization: (newOptions.headers && newOptions.headers.Authorization) || `Bearer ${token}`,
          };
        }
        return originalFetch(url, newOptions);
      }

      return originalFetch(url, options);
    };
  }, []);

  return children;
}

export default function Providers({ children }) {
  return (
    <AuthProvider>
      <InstallFetchAuthAndAudit>{children}</InstallFetchAuthAndAudit>
    </AuthProvider>
  );
}
