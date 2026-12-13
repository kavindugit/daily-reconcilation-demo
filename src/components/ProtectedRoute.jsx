'use client';

import React, { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';

const ProtectedRoute = ({ children }) => {
  const { token, authReady } = useContext(AuthContext);
  const router = useRouter();

  useEffect(() => {
    if (authReady && !token) {
      router.replace('/login');
    }
  }, [authReady, token, router]);

  if (!authReady || !token) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <span className="w-6 h-6 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin" />
      </div>
    );
  }

  return <MainLayout>{children}</MainLayout>;
};

export default ProtectedRoute;
