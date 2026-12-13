import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Upload, FileText, Trash2, Eye, File, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';

const DocumentItem = ({ filename, category, onPreview, onDelete }) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (window.confirm('Are you sure you want to delete this file?')) {
      setIsDeleting(true);
      await onDelete(filename, category);
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex items-center justify-between p-3 bg-white border border-neutral-100 rounded-xl hover:shadow-sm transition-all group">
      <div className="flex items-center gap-3 overflow-hidden">
        <div className={`p-2 rounded-lg ${category === 'invoices' ? 'bg-blue-50 text-blue-500' : 'bg-green-50 text-green-500'}`}>
          <File size={16} />
        </div>
        <span className="text-xs font-bold text-neutral-700 truncate max-w-[140px] sm:max-w-[180px]">{filename.split('_').pop()}</span>
      </div>
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
        <button 
          onClick={() => onPreview(filename, category)}
          className="p-1.5 text-neutral-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
          title="View"
        >
          <Eye size={14} />
        </button>
        <button 
          onClick={handleDelete}
          disabled={isDeleting}
          className="p-1.5 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
          title="Delete"
        >
          {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
        </button>
      </div>
    </div>
  );
};

const UploadZone = ({ category, poId, onUploadSuccess }) => {
  const [uploading, setUploading] = useState(false);

  const handleFileChange = async (e) => {
    if (e.target.files && e.target.files.length > 0) {
      const files = Array.from(e.target.files);
      setUploading(true);
      
      const endpoint = category === 'invoices'
        ? `/api/purchase_orders/${poId}/upload-invoice`
        : `/api/purchase_orders/${poId}/upload-grn`;

      try {
        for (let i = 0; i < files.length; i++) {
          const formData = new FormData();
          formData.append("file", files[i]);
          const response = await fetch(endpoint, { method: "POST", body: formData });
          if (!response.ok) throw new Error(`Upload failed for ${files[i].name}`);
        }
        onUploadSuccess();
      } catch (err) {
        alert(err.message);
      } finally {
        setUploading(false);
      }
    }
  };

  return (
    <label className="mt-2 flex flex-col items-center justify-center p-4 border-2 border-dashed border-neutral-100 rounded-xl bg-neutral-50 hover:bg-neutral-100 transition-all cursor-pointer">
      <input type="file" className="hidden" onChange={handleFileChange} disabled={uploading} multiple />
      {uploading ? (
        <Loader2 className="animate-spin text-blue-500" size={20} />
      ) : (
        <div className="flex items-center gap-2 text-neutral-400">
          <Upload size={16} />
          <span className="text-[10px] font-black uppercase tracking-widest">Add {category === 'invoices' ? 'Invoice' : 'GRN'}</span>
        </div>
      )}
    </label>
  );
};

const PODocumentManagerModal = ({ isOpen, onClose, po, onUpdate, onPreviewFile }) => {
  if (!isOpen || !po) return null;

  const handleDeleteFile = async (filename, category) => {
    try {
      const encodedFilename = encodeURIComponent(filename);
      const res = await fetch(`/api/purchase_orders/${po.id}/files/${category}/${encodedFilename}`, {
        method: 'DELETE'
      });
      if (!res.ok) throw new Error('Failed to delete file');
      onUpdate();
    } catch (err) {
      alert(err.message);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-xl w-[95vw] md:w-full md:max-w-3xl shadow-xl border border-neutral-200 overflow-hidden flex flex-col"
        >
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 md:p-6 border-b border-neutral-100 bg-neutral-50/50 gap-4">
            <div>
              <h3 className="text-xl font-black text-neutral-900 uppercase tracking-tight leading-none">Document Manager</h3>
              <p className="text-[10px] font-black text-blue-500 uppercase tracking-widest mt-2">Managing files for {po.po_number}</p>
            </div>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 transition-colors bg-white p-2 rounded-xl shadow-sm border border-neutral-100">
              <X size={20} />
            </button>
          </div>

          <div className="p-4 md:p-8 grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8 max-h-[70vh] overflow-y-auto">
            {/* Invoices Section */}
            <div>
              <div className="flex items-center gap-2 mb-4">
                <FileText size={18} className="text-blue-500" />
                <h4 className="text-sm font-black text-neutral-700 uppercase tracking-wider">Supplier Invoices</h4>
                <span className="ml-auto text-[10px] bg-blue-50 text-blue-600 px-2 py-0.5 rounded-full font-black">
                   {(po.invoice_files || []).length}
                </span>
              </div>
              <div className="space-y-2">
                {(po.invoice_files || []).map((file, idx) => (
                  <DocumentItem key={idx} filename={file} category="invoices" onPreview={(f, c) => onPreviewFile(f, c, po.id)} onDelete={handleDeleteFile} />
                ))}
                {(po.invoice_files || []).length === 0 && (
                  <div className="text-[10px] text-neutral-400 font-bold uppercase py-4 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-100">No invoices uploaded</div>
                )}
                <UploadZone category="invoices" poId={po.id} onUploadSuccess={onUpdate} />
              </div>
            </div>

            {/* GRN Section */}
            <div>
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle2 size={18} className="text-green-500" />
                <h4 className="text-sm font-black text-neutral-700 uppercase tracking-wider">GRN Documents</h4>
                <span className="ml-auto text-[10px] bg-green-50 text-green-600 px-2 py-0.5 rounded-full font-black">
                   {(po.grn_files || []).length}
                </span>
              </div>
              <div className="space-y-2">
                {(po.grn_files || []).map((file, idx) => (
                  <DocumentItem key={idx} filename={file} category="grns" onPreview={(f, c) => onPreviewFile(f, c, po.id)} onDelete={handleDeleteFile} />
                ))}
                {(po.grn_files || []).length === 0 && (
                  <div className="text-[10px] text-neutral-400 font-bold uppercase py-4 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-100">No GRNs uploaded</div>
                )}
                <UploadZone category="grns" poId={po.id} onUploadSuccess={onUpdate} />
              </div>
            </div>
          </div>

          <div className="p-4 md:p-6 border-t border-neutral-100 bg-neutral-50/50 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
             <div className="flex items-center gap-2 text-neutral-400">
               <AlertCircle size={14} className="shrink-0" />
               <p className="text-[9px] font-bold uppercase tracking-widest leading-relaxed">OCR extraction logic will prioritize the latest file</p>
             </div>
             <button onClick={onClose} className="w-full sm:w-auto px-8 py-2.5 bg-neutral-900 text-white rounded-xl text-xs font-black uppercase tracking-widest hover:bg-black transition-colors">
               Finish Managing
             </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default PODocumentManagerModal;
