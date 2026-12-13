import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, FileText, Upload, AlertCircle } from 'lucide-react';

const UploadInvoiceModal = ({ isOpen, onClose, poData, onUploaded }) => {
  const [formData, setFormData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (poData) {
      // Simulate OCR by pre-filling with PO data
      setFormData({
        date: new Date().toISOString().split('T')[0],
        supplier: poData.supplier,
        amount: poData.amount,
        items: poData.items.map(item => ({ ...item }))
      });
    }
  }, [poData]);

  if (!isOpen || !formData) return null;

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleItemChange = (index, field, value) => {
    const newItems = [...formData.items];
    newItems[index][field] = value;
    setFormData({ ...formData, items: newItems });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`/api/purchase_orders/${poData.id}/invoice`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          amount: Number(formData.amount),
          items: formData.items.map(item => ({
            ...item,
            quantity: Number(item.quantity),
            price: Number(item.price)
          }))
        })
      });
      if (!resp.ok) throw new Error('Failed to update invoice');
      const updatedPo = await resp.json();
      onUploaded(updatedPo);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl w-[95vw] md:w-full md:max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        >
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 md:p-6 border-b border-neutral-100 bg-neutral-50/50 gap-4">
            <div className="flex items-center gap-3">
              <div className="bg-blue-100 text-blue-600 p-2 rounded-lg">
                <FileText size={20} />
              </div>
              <h3 className="text-xl font-black text-neutral-900 uppercase tracking-tight">Verify Extracted Invoice Data</h3>
            </div>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 transition-colors">
              <X size={24} />
            </button>
          </div>

          <div className="p-4 bg-yellow-50 border-b border-yellow-100 flex items-start gap-3">
             <AlertCircle size={18} className="text-yellow-600 mt-0.5" />
             <p className="text-xs font-semibold text-yellow-800">OCR has extracted data from the document. Please verify all fields before saving to the ERP.</p>
          </div>

          <form onSubmit={handleSubmit} className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto">
            {error && (
              <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-semibold border border-red-100">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:gap-6 mb-8">
              <div>
                <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-wider mb-2">Invoice Date</label>
                <input required type="date" name="date" value={formData.date} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-semibold" />
              </div>
              <div>
                <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-wider mb-2">Supplier</label>
                <input required type="text" name="supplier" value={formData.supplier} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-semibold" />
              </div>
              <div className="col-span-1 sm:col-span-2">
                <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-wider mb-2">Total Amount (Detected)</label>
                <input required type="number" step="0.01" name="amount" value={formData.amount} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-bold text-neutral-900" />
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-wider mb-2">Line Items (Detected prices)</label>
              <div className="space-y-3">
                {formData.items.map((item, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row gap-2 sm:gap-3 items-start sm:items-center bg-neutral-50 p-3 sm:p-2 rounded-xl border border-neutral-100">
                    <div className="w-full sm:flex-1 font-semibold text-sm text-neutral-700">{item.name}</div>
                    <div className="w-full sm:w-20 text-left sm:text-center text-xs text-neutral-400 font-bold">Qty: {item.quantity}</div>
                    <div className="w-full sm:w-32 flex items-center gap-2">
                       <span className="text-xs font-bold text-neutral-400">Rs.</span>
                       <input required type="number" step="0.01" value={item.price} onChange={(e) => handleItemChange(idx, 'price', e.target.value)} className="w-full bg-white border border-neutral-200 rounded-lg px-2 py-1 text-sm font-bold text-right" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </form>

          <div className="p-4 md:p-6 border-t border-neutral-100 bg-neutral-50/50 flex flex-col-reverse sm:flex-row justify-end gap-3">
            <button type="button" onClick={onClose} className="w-full sm:w-auto px-6 py-2.5 rounded-xl text-sm font-bold text-neutral-600 hover:bg-neutral-200 transition-colors uppercase tracking-wider">
              Cancel
            </button>
            <button onClick={handleSubmit} disabled={loading} className="w-full sm:w-auto flex justify-center items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors uppercase tracking-wider shadow-md shadow-blue-500/20 disabled:opacity-50">
              {loading ? 'Processing...' : <><Upload size={16} /> Save Invoice</>}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default UploadInvoiceModal;
