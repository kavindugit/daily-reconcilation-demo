import React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import SalesSummaryReport from './pages/SalesSummaryReport'
import Login from './pages/Login'
import ProtectedRoute from './components/ProtectedRoute'
import AdminRoute from './components/AdminRoute'
import AuditorRoute from './components/AuditorRoute'
import ReviewQueuePage from './pages/ReviewQueuePage'
import CancelMismatchQueuePage from './pages/CancelMismatchQueuePage'
import AuditLogs from './pages/AuditLogs'
import AccountantActivity from './pages/AccountantActivity'
import { AuthProvider } from './context/AuthContext'
import { useGlobalAudit } from './hooks/useGlobalAudit'

const AppContent = () => {
  useGlobalAudit(); // Attach global audit listeners (page loads, clicks, axios errors)
  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      {/* Sales Summary Demo Routes — lands straight on Sales Summary */}
      <Route element={<ProtectedRoute />}>
        <Route path="/" element={<Navigate to="/sales-summary" replace />} />
        <Route path="/sales-summary" element={<SalesSummaryReport />} />
      </Route>

      {/* Superadmin Route — Audit Logs */}
      <Route element={<AdminRoute />}>
        <Route path="/audit-logs" element={<AuditLogs />} />
      </Route>

      {/* Auditor / Accountant / Admin Routes — Sales Summary Queues & Activity */}
      <Route element={<AuditorRoute />}>
        <Route path="/review-queue" element={<ReviewQueuePage />} />
        <Route path="/cancel-mismatches" element={<CancelMismatchQueuePage />} />
        <Route path="/accountant-activity" element={<AccountantActivity />} />
      </Route>

      {/* Redirect any removed or unknown route (e.g. supplier modules) to Sales Summary */}
      <Route path="*" element={<Navigate to="/sales-summary" replace />} />
    </Routes>
  );
};

const App = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;
