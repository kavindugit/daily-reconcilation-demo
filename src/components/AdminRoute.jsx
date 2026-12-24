'use client';

import React, { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';
import { PageWorking } from './ui';

const AdminRoute = ({ children }) => {
  const { token, user, role, authReady } = useContext(AuthContext);
  const router = useRouter();
  const allowed = user === 'superadmin@demo' || role === 'superadmin';

  useEffect(() => {
    if (!authReady) return;
    if (!token) router.replace('/login');
    else if (!allowed) router.replace('/sales-summary');
  }, [authReady, token, allowed, router]);

  if (!authReady || !token || !allowed) {
    return <PageWorking />;
  }

  return <MainLayout>{children}</MainLayout>;
};

export default AdminRoute;
