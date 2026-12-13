/**
 * SupplierInvoiceProcessingV2.jsx
 * 
 * This is the entry point for the /supplier-invoices-v2 route.
 * The full V2 implementation now lives in SupplierInvoiceProcessing.jsx
 * (with a tab switcher between V2 Smart OCR and V1 Classic POs).
 * 
 * This file redirects to that unified page.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const SupplierInvoiceProcessingV2 = () => {
  const navigate = useNavigate();
  useEffect(() => {
    navigate('/supplier-invoices', { replace: true });
  }, []);
  return null;
};

export default SupplierInvoiceProcessingV2;
