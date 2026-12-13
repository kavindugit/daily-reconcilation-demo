import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle2, UserCheck, AlertCircle } from 'lucide-react';

const AssignSupplierModal = ({ isOpen, onClose, invoice, onUpdateInvoice }) => {
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  
  useEffect(() => {
    if (isOpen) {
      fetchSuppliers();
      setSelectedSupplierId(invoice?.supplier_id || '');
    }
  }, [isOpen, invoice]);

  const fetchSuppliers = async () => {
    try {
      const res = await fetch('/api/v2/suppliers');
      const data = await res.json();
      setSuppliers(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        ...invoice,
        supplier_id: selectedSupplierId
      };
      
      // Update via a PUT endpoint, or if it doesn't exist, use the _save_db backend logic.
      // Wait, there is no generic PUT endpoint for updating just the supplier_id in supplier_invoices!
      // I will need to add a quick patch endpoint for this!
      
      const res = await fetch(`/api/v2/supplier-invoices/${invoice.id}/supplier`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ supplier_id: selectedSupplierId })
      });
      
      if (!res.ok) throw new Error('Failed to assign supplier');
      const updatedInvoice = await res.json();
      
      onUpdateInvoice(updatedInvoice);
      onClose();
    } catch (e) {
      alert(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
        >
          <div className="p-5 border-b border-neutral-100 flex justify-between items-center bg-neutral-50/50">
            <h3 className="font-black text-neutral-800 uppercase tracking-wider flex items-center gap-2">
              <UserCheck size={18} className="text-blue-600" /> Assign System Supplier
            </h3>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-600">
              <X size={20} />
            </button>
          </div>
          
          <div className="p-6">
            <div className="mb-6 p-4 bg-yellow-50 border border-yellow-100 rounded-xl flex items-start gap-3">
               <AlertCircle size={18} className="text-yellow-600 mt-0.5 flex-shrink-0" />
               <p className="text-xs font-semibold text-yellow-800">
                 The OCR detected the supplier as: <br/>
                 <strong className="text-sm font-black text-neutral-900 mt-1 block">
                    {invoice?.ocr_data?.supplier || 'Unknown'}
                 </strong>
               </p>
            </div>
            
            <label className="block text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-2">
              Select Official System Supplier
            </label>
            {loading ? (
              <div className="h-10 bg-neutral-100 animate-pulse rounded-xl w-full"></div>
            ) : (
              <select
                className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-bold text-neutral-900 focus:ring-2 focus:ring-blue-500 outline-none"
                value={selectedSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
              >
                <option value="">-- Unassigned --</option>
                {suppliers.map(sup => (
                  <option key={sup.id} value={sup.id}>{sup.name}</option>
                ))}
              </select>
            )}
            
            <p className="text-[10px] text-neutral-400 font-bold mt-2 leading-relaxed">
              Assigning an official supplier ensures that bulk payments are grouped correctly in the Supplier Payments tab.
            </p>
          </div>
          
          <div className="p-5 border-t border-neutral-100 flex justify-end gap-3 bg-neutral-50/50">
            <button
              onClick={onClose}
              className="px-5 py-2 rounded-xl text-xs font-bold text-neutral-500 hover:bg-neutral-200 transition-colors uppercase tracking-wider"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors flex items-center gap-2 uppercase tracking-wider shadow-md shadow-blue-500/20"
            >
              {saving ? 'Saving...' : <><CheckCircle2 size={16} /> Save Assignment</>}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default AssignSupplierModal;
