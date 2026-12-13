import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Download, FileText, ImageIcon, ExternalLink, Maximize2, Trash2 } from 'lucide-react';

const DocumentPreviewModal = ({ isOpen, onClose, fileUrl, fileName, onDelete }) => {
  if (!isOpen || !fileUrl) return null;

  const isImage = fileUrl.match(/\.(jpg|jpeg|png|webp|gif)$/i);
  const isPDF = fileUrl.toLowerCase().endsWith('.pdf');

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = fileUrl;
    link.download = fileName || 'document';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 bg-black/70 backdrop-blur-md z-[60] flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          className="bg-white rounded-xl w-[95vw] md:w-full md:max-w-5xl h-[90vh] shadow-xl border border-neutral-200 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 md:px-8 md:py-5 border-b border-neutral-100 bg-white z-10 gap-4">
            <div className="flex items-center gap-4">
              <div className="bg-neutral-100 text-neutral-600 p-3 rounded-2xl">
                {isImage ? <ImageIcon size={20} /> : <FileText size={20} />}
              </div>
              <div>
                <h3 className="text-lg md:text-xl font-black text-neutral-900 uppercase tracking-tight truncate max-w-[200px] sm:max-w-[300px]">
                   {fileName || 'Document Preview'}
                </h3>
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mt-1">Viewing Mode • {isPDF ? 'Adobe PDF' : 'Image'}</p>
              </div>
            </div>
            
            <div className="flex flex-wrap items-center gap-2 sm:gap-4 w-full sm:w-auto justify-end">
              <button 
                onClick={handleDownload}
                className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs font-black uppercase tracking-widest transition-all shadow-lg shadow-blue-500/20"
              >
                <Download size={16} /> Download
              </button>
              {onDelete && (
                <button 
                  onClick={onDelete}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 bg-red-50 text-red-600 hover:bg-red-100 rounded-2xl text-xs font-black uppercase tracking-widest transition-all shadow-sm"
                >
                  <Trash2 size={16} /> Delete
                </button>
              )}
              <a 
                href={fileUrl} 
                target="_blank" 
                rel="noopener noreferrer"
                className="p-2.5 sm:p-3 flex items-center justify-center text-neutral-400 hover:text-neutral-900 transition-colors bg-neutral-50 rounded-2xl"
                title="Open in new tab"
              >
                <ExternalLink size={20} />
              </a>
              <button 
                onClick={onClose} 
                className="p-2.5 sm:p-3 flex items-center justify-center text-neutral-400 hover:text-red-600 transition-colors bg-neutral-50 rounded-2xl"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 bg-neutral-900 overflow-auto flex items-center justify-center p-8 relative group">
            <div className="absolute inset-0 bg-neutral-800 pointer-events-none opacity-50"></div>
            
            {isImage && (
              <motion.img 
                src={fileUrl} 
                alt={fileName} 
                className="max-w-full max-h-full object-contain shadow-2xl rounded-lg z-10"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
              />
            )}

            {isPDF && (
              <iframe 
                src={`${fileUrl}#toolbar=0`} 
                title={fileName}
                className="w-full h-full rounded-xl shadow-2xl z-10 border-none"
              />
            )}

            {!isImage && !isPDF && (
              <div className="text-center z-10 bg-white p-10 rounded-xl shadow-lg border border-neutral-200 max-w-sm">
                <FileText size={64} className="mx-auto text-neutral-200 mb-6" />
                <h4 className="text-xl font-bold text-neutral-800">Preview Unavailable</h4>
                <p className="text-sm text-neutral-500 mt-2 font-medium mb-8">This file type cannot be previewed directly. Please download to view.</p>
                <button 
                  onClick={handleDownload}
                  className="w-full py-4 bg-neutral-900 text-white rounded-2xl text-xs font-black uppercase tracking-widest"
                >
                  Download File
                </button>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default DocumentPreviewModal;
