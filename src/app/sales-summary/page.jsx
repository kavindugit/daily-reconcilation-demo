import ProtectedRoute from '@/components/ProtectedRoute';
import SalesSummaryReport from '@/pages_views/SalesSummaryReport';

export default function SalesSummaryPage() {
  return (
    <ProtectedRoute>
      <SalesSummaryReport />
    </ProtectedRoute>
  );
}
