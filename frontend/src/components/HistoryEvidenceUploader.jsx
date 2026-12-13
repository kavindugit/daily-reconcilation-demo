import React, { useRef } from 'react';
import { Upload, Trash2, Eye } from 'lucide-react';

const HistoryEvidenceUploader = ({ 
    method, 
    files = [], 
    isUploading, 
    onUpload, 
    onDelete, 
    onView, 
    isBlocked 
}) => {
    const fileInputRef = useRef(null);

    const handleFileChange = (e) => {
        if (e.target.files && e.target.files.length > 0) {
            onUpload(method.id, e.target.files);
            e.target.value = null; // Reset input
        }
    };

    return (
        <div className="bg-white border border-neutral-200 rounded-2xl p-6 relative group">
            {isBlocked && (
                <div className="absolute inset-0 bg-neutral-50/80 backdrop-blur-[1px] z-10 flex flex-col items-center justify-center rounded-2xl">
                    <span className="text-2xl mb-2">🔒</span>
                    <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 max-w-[200px] text-center">
                        Submit Audit Table first to unlock evidence uploading.
                    </p>
                </div>
            )}
            
            <div className={`flex flex-col h-full ${isBlocked ? 'opacity-30' : ''}`}>
                <div className="flex justify-between items-start mb-4">
                    <div>
                        <h4 className="font-black text-sm uppercase tracking-wider text-neutral-800">{method.label} Evidence</h4>
                        <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mt-1">Bank Slips & Receipts</p>
                    </div>
                    {isUploading && (
                        <div className="w-5 h-5 border-2 border-[#ee1c24] border-t-transparent rounded-full animate-spin"></div>
                    )}
                </div>

                <div className="flex-1 space-y-3 mb-4">
                    {files.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-6 px-4 bg-neutral-50 border-2 border-dashed border-neutral-200 rounded-xl">
                            <Upload size={20} className="text-neutral-300 mb-2" />
                            <p className="text-xs font-bold text-neutral-400 text-center">No documents uploaded yet</p>
                        </div>
                    ) : (
                        files.map((fileObj, idx) => (
                            <div key={idx} className="flex items-center justify-between p-3 bg-neutral-50 border border-neutral-100 rounded-xl group/item hover:bg-neutral-100 transition-colors">
                                <div className="flex items-center gap-3 overflow-hidden">
                                    <div className="w-8 h-8 rounded-lg bg-white border border-neutral-200 flex items-center justify-center shrink-0">
                                        <FileBarChart2 size={14} className="text-[#ee1c24]" />
                                    </div>
                                    <div className="overflow-hidden">
                                        <p className="text-xs font-bold text-neutral-800 truncate" title={fileObj.file?.name || fileObj.filename}>
                                            {fileObj.file?.name || fileObj.filename || "Uploaded Document"}
                                        </p>
                                        <p className="text-[10px] font-bold text-neutral-500 font-mono mt-0.5">
                                            LKR {(fileObj.extractedAmount || 0).toLocaleString()}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1 opacity-0 group-hover/item:opacity-100 transition-opacity">
                                    <button
                                        onClick={() => onView(method.id, idx)}
                                        className="p-1.5 text-neutral-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                        title="View Document"
                                    >
                                        <Eye size={14} />
                                    </button>
                                    <button
                                        onClick={() => onDelete(method.id, idx)}
                                        className="p-1.5 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                        title="Remove Document"
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            </div>
                        ))
                    )}
                </div>

                <div className="mt-auto">
                    <input
                        type="file"
                        multiple
                        accept="image/*,.pdf"
                        ref={fileInputRef}
                        className="hidden"
                        onChange={handleFileChange}
                        disabled={isBlocked || isUploading}
                    />
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isBlocked || isUploading}
                        className="w-full py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white text-[10px] font-black uppercase tracking-widest rounded-xl transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        <Upload size={14} />
                        Upload Files
                    </button>
                </div>
            </div>
        </div>
    );
};

export default HistoryEvidenceUploader;

const FileBarChart2 = ({ size, className }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/>
        <path d="M14 2v4a2 2 0 0 0 2 2h4"/>
        <path d="M12 18v-6"/>
        <path d="M8 18v-1"/>
        <path d="M16 18v-3"/>
    </svg>
);
