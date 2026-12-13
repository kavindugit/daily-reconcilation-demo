import React from 'react'
import { Routes , Route } from 'react-router-dom'
import HomePage from './pages/HomePage'
import SalesSummaryReport from './pages/SalesSummaryReport'
import SupplierInvoiceProcessing from './pages/SupplierInvoiceProcessing'
import SupplierInvoiceProcessingV2 from './pages/SupplierInvoiceProcessingV2'
import SupplierPayments from './pages/SupplierPayments'
import Login from './pages/Login'
import ProtectedRoute from './components/ProtectedRoute'
import AdminRoute from './components/AdminRoute'
import AuditorRoute from './components/AuditorRoute'
import AdminDashboard from './pages/AdminDashboard'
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
        
        {/* Protected Routes */}
        <Route element={<ProtectedRoute />}>
          <Route path='/' element={<HomePage/>} />
          <Route path='/sales-summary' element={<SalesSummaryReport/>} />
          <Route path='/supplier-invoices' element={<SupplierInvoiceProcessing/>} />
          <Route path='/supplier-invoices-v2' element={<SupplierInvoiceProcessingV2/>} />
        </Route>
        
        {/* Admin Route */}
        <Route element={<AdminRoute />}>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/audit-logs" element={<AuditLogs />} />
        </Route>

        {/* Auditor / Accountant Route — Handwriting Review Queue */}
        <Route element={<AuditorRoute />}>
          <Route path="/review-queue" element={<ReviewQueuePage />} />
          <Route path="/cancel-mismatches" element={<CancelMismatchQueuePage />} />
          <Route path="/accountant-activity" element={<AccountantActivity />} />
        </Route>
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