import React, { useContext } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';
import { hasFullAccess } from '../utils/permissions';

/** Route guard — admin, accountant, accountant_higher and superadmin roles can access */
const AuditorRoute = () => {
  const { token, user, role } = useContext(AuthContext);

  if (!token) return <Navigate to="/login" replace />;
  if (!hasFullAccess(user, role)) return <Navigate to="/" replace />;

  return (
    <MainLayout>
      <Outlet />
    </MainLayout>
  );
};

export default AuditorRoute;
