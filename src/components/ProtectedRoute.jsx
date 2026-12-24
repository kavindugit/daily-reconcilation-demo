'use client';

import React, { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';
import { PageWorking } from './ui';

const ProtectedRoute = ({ children }) => {
  const { token, authReady } = useContext(AuthContext);
  const router = useRouter();

  useEffect(() => {
    if (authReady && !token) {
      router.replace('/login');
    }
  }, [authReady, token, router]);

  if (!authReady || !token) {
    return <PageWorking />;
  }

  return <MainLayout>{children}</MainLayout>;
};

export default ProtectedRoute;
