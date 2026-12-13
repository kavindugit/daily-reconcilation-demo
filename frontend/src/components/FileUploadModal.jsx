import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Upload, File, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

const FileUploadModal = ({ isOpen, onClose, poId, type, onUploadSuccess }) => {
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef(null);

  if (!isOpen) return null;

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setFile(e.dataTransfer.files[0]);
    }
  };

  const handleChange = (e) => {
    e.preventDefault();
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    setError(null);

    const formData = new FormData();
    formData.append("file", file);

    const endpoint = type === 'invoice' 
      ? `/api/purchase_orders/${poId}/upload-invoice`
      : `/api/purchase_orders/${poId}/upload-grn`;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        throw new Error("Upload failed. Please try again.");
      }

      const result = await response.json();
      onUploadSuccess(result);
      onClose();
      setFile(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-white rounded-2xl w-[95vw] md:w-full md:max-w-md shadow-2xl overflow-hidden flex flex-col"
        >
          <div className="flex items-center justify-between p-4 md:p-6 border-b border-neutral-100 bg-neutral-50/50">
            <h3 className="text-xl font-black text-neutral-900 uppercase tracking-tight">Upload {type === 'invoice' ? 'Supplier Invoice' : 'GRN'}</h3>
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700 transition-colors">
              <X size={24} />
            </button>
          </div>

          <div className="p-4 md:p-6">
            {error && (
              <div className="mb-4 p-4 bg-red-50 text-red-600 rounded-xl text-xs font-bold flex items-center gap-2 border border-red-100">
                <AlertCircle size={14} /> {error}
              </div>
            )}

            <div 
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`relative border-2 border-dashed rounded-2xl p-6 md:p-10 flex flex-col items-center justify-center transition-all cursor-pointer ${
                dragActive ? 'border-blue-500 bg-blue-50' : 'border-neutral-200 bg-neutral-50 hover:bg-neutral-100'
              }`}
            >
              <input 
                type="file" 
                className="hidden" 
                ref={fileInputRef} 
                onChange={handleChange} 
                accept=".pdf,.jpg,.jpeg,.png"
              />
              
              {file ? (
                <div className="flex flex-col items-center">
                  <div className="bg-blue-100 text-blue-600 p-4 rounded-full mb-4">
                    <CheckCircle2 size={32} />
                  </div>
                  <p className="text-sm font-bold text-neutral-800">{file.name}</p>
                  <p className="text-[10px] text-neutral-400 font-bold uppercase mt-1">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
                  <button 
                    onClick={(e) => { e.stopPropagation(); setFile(null); }}
                    className="mt-4 text-[10px] font-black text-red-500 uppercase tracking-wider hover:underline"
                  >
                    Remove File
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center text-center">
                  <div className="bg-neutral-100 text-neutral-400 p-4 rounded-full mb-4">
                    <Upload size={32} />
                  </div>
                  <p className="text-sm font-bold text-neutral-700 uppercase tracking-tight">Drag & Drop file here</p>
                  <p className="text-[10px] text-neutral-400 font-bold uppercase mt-2 tracking-widest">or click to browse files</p>
                  <p className="text-[9px] text-neutral-300 font-bold uppercase mt-4">Accepts PDF, JPG, PNG (Max 5MB)</p>
                </div>
              )}
            </div>
          </div>

          <div className="p-4 md:p-6 border-t border-neutral-100 bg-neutral-50/50 flex flex-col gap-3">
            <button 
              disabled={!file || uploading}
              onClick={handleUpload}
              className={`w-full py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all shadow-lg flex items-center justify-center gap-2 ${
                !file || uploading ? 'bg-neutral-200 text-neutral-400 cursor-not-allowed shadow-none' : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-500/20'
              }`}
            >
              {uploading ? <Loader2 className="animate-spin" size={16} /> : null}
              {uploading ? 'Uploading...' : 'Start Upload'}
            </button>
            <p className="text-[9px] text-center text-neutral-400 font-bold uppercase tracking-widest">System will auto-process via OCR after upload</p>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default FileUploadModal;
