import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Plus, Trash2 } from 'lucide-react';

const CreatePOModal = ({ isOpen, onClose, onFinish, editData = null }) => {
  const [formData, setFormData] = useState({
    po_number: '',
    grw_no: '',
    invoice_no: '',
    date: new Date().toISOString().split('T')[0],
    amount: '',
    supplier: '',
    items: [{ name: '', quantity: 1, price: 0 }]
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (editData && isOpen) {
      setFormData({
        po_number: editData.po_number || '',
        grw_no: editData.grw_no || '',
        invoice_no: editData.invoice_no || '',
        date: editData.date,
        amount: editData.amount,
        supplier: editData.supplier,
        items: editData.items ? editData.items.map(item => ({ ...item })) : [{ name: '', quantity: 1, price: 0 }]
      });
    } else if (isOpen) {
      setFormData({
        po_number: '',
        grw_no: '',
        invoice_no: '',
        date: new Date().toISOString().split('T')[0],
        amount: '',
        supplier: '',
        items: [{ name: '', quantity: 1, price: 0 }]
      });
    }
  }, [editData, isOpen]);

  if (!isOpen) return null;

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleItemChange = (index, field, value) => {
    const newItems = [...formData.items];
    newItems[index][field] = value;
    setFormData({ ...formData, items: newItems });
  };

  const addItem = () => {
    setFormData({ ...formData, items: [...formData.items, { name: '', quantity: 1, price: 0 }] });
  };

  const removeItem = (index) => {
    const newItems = formData.items.filter((_, i) => i !== index);
    setFormData({ ...formData, items: newItems });
  };

  const calculateTotal = () => {
    return formData.items.reduce((sum, item) => sum + (Number(item.quantity) * Number(item.price)), 0);
  };

  const validateForm = () => {
    if (!formData.po_number.trim()) return "PO Number is required";
    if (!formData.supplier.trim()) return "Supplier name is required";
    if (formData.items.length === 0) return "At least one line item is required";

    for (let i = 0; i < formData.items.length; i++) {
        const item = formData.items[i];
        if (!item.name.trim()) return `Item ${i + 1} name is required`;
        if (Number(item.quantity) <= 0) return `Item ${i + 1} quantity must be greater than 0`;
        if (Number(item.price) < 0) return `Item ${i + 1} price cannot be negative`;
    }

    const calculatedTotal = calculateTotal();
    if (formData.amount && Math.abs(Number(formData.amount) - calculatedTotal) > 0.01) {
        return `Manual total (Rs. ${formData.amount}) does not match calculated total (Rs. ${calculatedTotal.toFixed(2)})`;
    }

    return null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    
    const validationError = validateForm();
    if (validationError) {
        setError(validationError);
        return;
    }

    setLoading(true);
    setError(null);
    
    // Use calculated total if manual amount is empty
    const finalAmount = formData.amount || calculateTotal();

    try {
      const isEdit = !!editData;
      const url = isEdit ? `/api/purchase_orders/${editData.id}` : '/api/purchase_orders';
      const method = isEdit ? 'PUT' : 'POST';

      const resp = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          amount: Number(finalAmount),
          items: formData.items.map(item => ({
            ...item,
            quantity: Number(item.quantity),
            price: Number(item.price)
          }))
        })
      });

      if (!resp.ok) {
        const errData = await resp.json();
        throw new Error(errData.detail || (isEdit ? 'Failed to update PO' : 'Failed to create PO'));
      }

      const returnedPo = await resp.json();
      onFinish(returnedPo, isEdit);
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
          <div className="flex items-center justify-between p-4 md:p-6 border-b border-neutral-100 bg-neutral-50/50">
            <h3 className="text-xl font-black text-neutral-900 uppercase tracking-tight">{editData ? 'Edit Purchase Order' : 'Create Purchase Order'}</h3>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 transition-colors">
              <X size={24} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4 md:p-6 flex-1 min-h-0 overflow-y-auto">
            {error && (
              <div className="mb-6 p-4 bg-red-50 text-red-600 rounded-xl text-sm font-semibold border border-red-100">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:gap-6 mb-8">
              <div>
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">PO Number</label>
                <input required type="text" name="po_number" value={formData.po_number} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" placeholder="e.g. PO-2023-001" />
              </div>
              <div>
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Date</label>
                <input required type="date" name="date" value={formData.date} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" />
              </div>
              <div className="col-span-1 sm:col-span-1">
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Supplier</label>
                <input required type="text" name="supplier" value={formData.supplier} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" placeholder="Enter supplier name" />
              </div>
              <div className="col-span-1 sm:col-span-1">
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Expected GRW No</label>
                <input type="text" name="grw_no" value={formData.grw_no} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" placeholder="Optional" />
              </div>
              <div className="col-span-1 sm:col-span-1">
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Expected Invoice No</label>
                <input type="text" name="invoice_no" value={formData.invoice_no} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" placeholder="Optional" />
              </div>
              <div className="col-span-1 sm:col-span-1">
                <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Total Amount (Rs.)</label>
                <input type="number" step="0.01" name="amount" value={formData.amount} onChange={handleChange} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all" placeholder={calculateTotal()} />
                <p className="text-[10px] text-neutral-400 mt-1">Leave empty to auto-calculate from items.</p>
              </div>
            </div>

            <div className="mb-2 flex items-center justify-between">
              <label className="block text-xs font-bold text-neutral-500 uppercase tracking-wider">Line Items</label>
              <button type="button" onClick={addItem} className="text-xs font-bold text-blue-600 bg-blue-50 px-3 py-1 rounded-lg hover:bg-blue-100 transition-colors flex items-center">
                <Plus size={14} className="mr-1" /> Add Item
              </button>
            </div>
            
            <div className="space-y-3 mb-6 overflow-x-auto w-full">
              <div className="min-w-[500px] space-y-3">
              {formData.items.map((item, idx) => (
                <div key={idx} className="flex gap-3 items-center">
                  <div className="flex-1">
                    <input required type="text" placeholder="Item name" value={item.name} onChange={(e) => handleItemChange(idx, 'name', e.target.value)} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-semibold" />
                  </div>
                  <div className="w-24">
                    <input required type="number" min="1" placeholder="Qty" value={item.quantity} onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-semibold" />
                  </div>
                  <div className="w-28">
                    <input required type="number" step="0.01" placeholder="Price" value={item.price} onChange={(e) => handleItemChange(idx, 'price', e.target.value)} className="w-full bg-neutral-50 border border-neutral-200 rounded-xl px-4 py-2 text-sm font-semibold" />
                  </div>
                  <div className="w-28">
                    <div className="w-full bg-neutral-100 border border-transparent rounded-xl px-4 py-2 text-sm font-black text-neutral-500 overflow-hidden text-ellipsis whitespace-nowrap" title={`Rs. ${(Number(item.quantity || 0) * Number(item.price || 0)).toLocaleString()}`}>
                      Rs. {(Number(item.quantity || 0) * Number(item.price || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                  <button type="button" onClick={() => removeItem(idx)} className="p-2 text-red-500 hover:bg-red-50 rounded-xl transition-colors">
                    <Trash2 size={18} />
                  </button>
                </div>
              ))}
              {formData.items.length === 0 && (
                <div className="text-center py-4 bg-neutral-50 rounded-xl border border-dashed border-neutral-200 text-sm text-neutral-400">
                  No items added. Click 'Add Item' to include line items.
                </div>
              )}
              </div>
            </div>
            
          </form>

          <div className="p-4 md:p-6 border-t border-neutral-100 bg-neutral-50/50 flex flex-col-reverse sm:flex-row justify-end gap-3">
            <button type="button" onClick={onClose} className="w-full sm:w-auto px-6 py-2.5 rounded-xl text-sm font-bold text-neutral-600 hover:bg-neutral-200 transition-colors uppercase tracking-wider">
              Cancel
            </button>
            <button onClick={handleSubmit} disabled={loading} className="w-full sm:w-auto px-6 py-2.5 rounded-xl text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors uppercase tracking-wider shadow-md shadow-blue-500/20 disabled:opacity-50">
              {loading ? 'Saving...' : (editData ? 'Update PO' : 'Create PO')}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default CreatePOModal;
