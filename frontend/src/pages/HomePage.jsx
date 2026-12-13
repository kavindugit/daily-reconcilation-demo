import React from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, ArrowRight, FileText } from 'lucide-react';

const HomePage = () => {
  return (
    <div className="py-6 px-4 md:px-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 pb-4 border-b border-neutral-200 gap-3">
        <div>
          <h2 className="text-2xl font-black text-neutral-900 tracking-tight uppercase leading-none">
            Modules Dashboard
          </h2>
          <p className="text-xs font-bold text-neutral-500 uppercase tracking-wider mt-1.5">
            Select an ERP operational workspace to continue
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Link
          to="/sales-summary"
          className="erp-panel p-6 border-l-4 border-l-[#ee1c24] hover:border-neutral-400 transition-colors duration-150 group flex flex-col justify-between min-h-[13.5rem] kth-focus-ring"
        >
          <div>
            <div className="w-11 h-11 bg-red-50 text-[#ee1c24] border border-red-200 rounded-lg flex items-center justify-center mb-5">
              <BarChart3 size={22} strokeWidth={2.25} aria-hidden="true" />
            </div>
            <h3 className="text-xl font-black text-neutral-900 tracking-tight uppercase">
              Sales Summary
            </h3>
            <p className="text-sm font-medium text-neutral-600 mt-1.5 leading-relaxed">
              Daily branch sales reconciliation, slip auditing, and discrepancy resolution.
            </p>
          </div>
          <div className="flex items-center text-[#ee1c24] font-bold text-xs uppercase tracking-wider mt-6">
            Open Module
            <ArrowRight size={15} aria-hidden="true" className="ml-1.5 group-hover:translate-x-1 transition-transform duration-150" />
          </div>
        </Link>

        <Link
          to="/supplier-invoices"
          className="erp-panel p-6 border-l-4 border-l-neutral-900 hover:border-neutral-400 transition-colors duration-150 group flex flex-col justify-between min-h-[13.5rem] kth-focus-ring"
        >
          <div>
            <div className="w-11 h-11 bg-neutral-100 text-neutral-900 border border-neutral-200 rounded-lg flex items-center justify-center mb-5">
              <FileText size={22} strokeWidth={2.25} aria-hidden="true" />
            </div>
            <h3 className="text-xl font-black text-neutral-900 tracking-tight uppercase">
              Supplier Invoices
            </h3>
            <p className="text-sm font-medium text-neutral-600 mt-1.5 leading-relaxed">
              Purchase order management, OCR invoice matching, GRN adjustments, item analytics, and bulk supplier payments.
            </p>
          </div>
          <div className="flex items-center text-neutral-900 font-bold text-xs uppercase tracking-wider mt-6">
            Open Module
            <ArrowRight size={15} aria-hidden="true" className="ml-1.5 group-hover:translate-x-1 transition-transform duration-150" />
          </div>
        </Link>
      </div>
    </div>
  );
};

export default HomePage;
