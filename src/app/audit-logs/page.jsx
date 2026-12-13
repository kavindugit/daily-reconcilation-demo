import AdminRoute from '@/components/AdminRoute';
import AuditLogs from '@/pages_views/AuditLogs';

export default function AuditLogsAppPage() {
  return (
    <AdminRoute>
      <AuditLogs />
    </AdminRoute>
  );
}
