import React, { useContext } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';
import MainLayout from './MainLayout';

const AdminRoute = () => {
  const { token, user, role } = useContext(AuthContext);

  if (!token) {
    return <Navigate to="/login" replace />;
  }
  
  if (user !== 'superadmin@kth' && role !== 'superadmin') {
    return <Navigate to="/" replace />;
  }

  return (
    <MainLayout>
      <Outlet />
    </MainLayout>
  );
};

export default AdminRoute;
