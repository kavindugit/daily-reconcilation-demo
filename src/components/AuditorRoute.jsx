'use client';

import React, { useContext, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';
import { hasFullAccess } from '../utils/permissions';

/** Route guard — admin, accountant, accountant_higher and superadmin roles can access */
const AuditorRoute = ({ children }) => {
  const { token, user, role, authReady } = useContext(AuthContext);
  const router = useRouter();
  const allowed = hasFullAccess(user, role);

  useEffect(() => {
    if (!authReady) return;
    if (!token) router.replace('/login');
    else if (!allowed) router.replace('/sales-summary');
  }, [authReady, token, allowed, router]);

  if (!authReady || !token || !allowed) {
    return (
      <div className="min-h-screen bg-neutral-50 flex items-center justify-center">
        <span className="w-6 h-6 border-2 border-neutral-300 border-t-[#ee1c24] rounded-full animate-spin" />
      </div>
    );
  }

  return <MainLayout>{children}</MainLayout>;
};

export default AuditorRoute;
