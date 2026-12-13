import React, { useState, useEffect, useContext } from 'react';
import axios from 'axios';
import { AuthContext } from '../context/AuthContext';
import DynamicTable from '../components/admin/DynamicTable';
import HandwritingReviewQueue from '../components/HandwritingReviewQueue';
import SystemControls from '../components/admin/SystemControls';
import { FolderOpen, Folder, Trash2, ChevronDown, ChevronRight, LayoutDashboard, DatabaseZap, Users, ShieldAlert, SlidersHorizontal, BarChart3, FileText } from 'lucide-react';

const AdminDashboard = () => {
    const { token } = useContext(AuthContext);
    const [models, setModels] = useState([]);
    const [selectedModel, setSelectedModel] = useState(null);
    const [isFileManagerOpen, setIsFileManagerOpen] = useState(false);
    const [isReviewQueueOpen, setIsReviewQueueOpen] = useState(false);
    const [isControlsOpen, setIsControlsOpen] = useState(false);
    const [uploads, setUploads] = useState([]);
    const [loadingUploads, setLoadingUploads] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isTablesOpen, setIsTablesOpen] = useState(false);

    useEffect(() => {
        const fetchModels = async () => {
            try {
                const response = await axios.get('/api/admin/models', {
                    headers: { Authorization: `Bearer ${token}` }
                });
                setModels(response.data);
                if (response.data.length > 0) {
                    setSelectedModel(response.data[0]);
                }
            } catch (err) {
                console.error("Failed to fetch models", err);
            } finally {
                setIsLoading(false);
            }
        };
        fetchModels();
    }, [token]);

    const fetchUploads = async () => {
        setLoadingUploads(true);
        try {
            const response = await axios.get('/api/admin/uploads', {
                headers: { Authorization: `Bearer ${token}` }
            });
            setUploads(response.data);
        } catch (err) {
            console.error("Failed to fetch uploads", err);
        } finally {
            setLoadingUploads(false);
        }
    };

    const handleDeleteFile = async (folder, filename) => {
        if (!window.confirm(`Are you sure you want to permanently delete ${filename}? This action cannot be undone and may cause broken links in the application.`)) {
            return;
        }
        try {
            await axios.delete(`/api/admin/uploads/${folder}/${filename}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchUploads();
        } catch (err) {
            alert(err.response?.data?.detail || "Failed to delete file.");
        }
    };

    const handleDeleteFolder = async (folder) => {
        if (!window.confirm(`WARNING: Are you sure you want to permanently delete the entire "${folder}" folder and ALL its files? This action cannot be undone.`)) {
            return;
        }
        try {
            await axios.delete(`/api/admin/uploads/${folder}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchUploads();
        } catch (err) {
            alert(err.response?.data?.detail || "Failed to delete folder.");
        }
    };

    if (isLoading) return <div className="p-8 text-center text-neutral-500 font-bold">Loading Database Schema...</div>;

    return (
        <div className="flex h-[calc(100vh-64px)] bg-neutral-50">
            {/* Sidebar */}
            <div className="w-72 bg-white border-r border-neutral-200 overflow-y-auto custom-scrollbar shrink-0 z-10 flex flex-col">
                <div className="p-5">
                    <h2 className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                        <LayoutDashboard size={13} aria-hidden="true" /> Admin Workspace
                    </h2>

                    <div className="space-y-1">

                        {/* System Controls (all global switches in one place) */}
                        <button
                            type="button"
                            onClick={() => { setIsControlsOpen(true); setIsFileManagerOpen(false); setIsReviewQueueOpen(false); setSelectedModel(null); }}
                            className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-2.5 kth-focus-ring ${isControlsOpen
                                    ? 'bg-[#ee1c24] text-white'
                                    : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
                                }`}
                        >
                            <SlidersHorizontal size={16} aria-hidden="true" />
                            System Controls
                        </button>

                        {/* Storage */}
                        <button
                            type="button"
                            onClick={() => { setIsFileManagerOpen(true); setIsControlsOpen(false); setSelectedModel(null); fetchUploads(); }}
                            className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-2.5 kth-focus-ring ${isFileManagerOpen && !isControlsOpen
                                    ? 'bg-[#ee1c24] text-white'
                                    : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
                                }`}
                        >
                            <FolderOpen size={16} aria-hidden="true" />
                            File Manager
                        </button>

                        {/* Handwriting Review Queue */}
                        <button
                            type="button"
                            onClick={() => { setIsReviewQueueOpen(true); setIsControlsOpen(false); setIsFileManagerOpen(false); setSelectedModel(null); }}
                            className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-2.5 kth-focus-ring ${isReviewQueueOpen
                                    ? 'bg-[#ee1c24] text-white'
                                    : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
                                }`}
                        >
                            <ShieldAlert size={16} aria-hidden="true" />
                            Fraud Review Queue
                        </button>

                        {/* Standalone User Accounts */}
                        <button
                            type="button"
                            onClick={() => {
                                const userM = models.find(m => m.table_name === 'users');
                                if (userM) { setSelectedModel(userM); setIsFileManagerOpen(false); setIsReviewQueueOpen(false); setIsControlsOpen(false); }
                            }}
                            className={`w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-2.5 kth-focus-ring ${selectedModel?.table_name === 'users' && !isFileManagerOpen
                                    ? 'bg-[#ee1c24] text-white'
                                    : 'text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900'
                                }`}
                        >
                            <Users size={16} aria-hidden="true" />
                            User Accounts
                        </button>

                        {/* System Tables Accordion */}
                        <div>
                            <button
                                type="button"
                                aria-expanded={isTablesOpen}
                                onClick={() => setIsTablesOpen(!isTablesOpen)}
                                className="w-full text-left px-3.5 py-2.5 rounded-lg text-xs font-bold transition-colors flex items-center justify-between text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900 mt-2 kth-focus-ring"
                            >
                                <div className="flex items-center gap-2.5">
                                    <DatabaseZap size={16} aria-hidden="true" />
                                    Data Management
                                </div>
                                {isTablesOpen ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                            </button>

                            {isTablesOpen && (
                                <div className="mt-2 ml-2 space-y-4 py-1.5">
                                    {/* Sales Summary Report Category */}
                                    <div>
                                        <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-neutral-700 bg-neutral-100 border border-neutral-200 rounded-md mb-1.5 flex items-center gap-1.5">
                                            <BarChart3 size={12} className="text-neutral-600" aria-hidden="true" />
                                            <span>Sales Summary Report</span>
                                        </div>
                                        <ul className="space-y-0.5 border-l-2 border-neutral-200 pl-2.5 ml-1">
                                            {models.filter(m => m.category === 'Sales Summary Report' || ['sales_reconciliation_sessions', 'reconciliation_slips', 'system_settings'].includes(m.table_name)).map(m => (
                                                <li key={m.table_name}>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setSelectedModel(m); setIsFileManagerOpen(false); setIsReviewQueueOpen(false); setIsControlsOpen(false); }}
                                                        className={`w-full text-left px-3 py-1.5 rounded-md text-xs font-bold transition-colors kth-focus-ring ${selectedModel?.table_name === m.table_name && !isFileManagerOpen
                                                                ? 'bg-[#ee1c24] text-white'
                                                                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                                            }`}
                                                    >
                                                        {m.table_name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    {/* Supplier Invoice Processing Category */}
                                    <div>
                                        <div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-neutral-700 bg-neutral-100 border border-neutral-200 rounded-md mb-1.5 flex items-center gap-1.5">
                                            <FileText size={12} className="text-[#ee1c24]" aria-hidden="true" />
                                            <span>Supplier Invoice Processing</span>
                                        </div>
                                        <ul className="space-y-0.5 border-l-2 border-neutral-200 pl-2.5 ml-1">
                                            {models.filter(m => m.category === 'Supplier Invoice Processing' || (!['sales_reconciliation_sessions', 'reconciliation_slips', 'system_settings'].includes(m.table_name))).map(m => (
                                                <li key={m.table_name}>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setSelectedModel(m); setIsFileManagerOpen(false); setIsReviewQueueOpen(false); setIsControlsOpen(false); }}
                                                        className={`w-full text-left px-3 py-1.5 rounded-md text-xs font-bold transition-colors kth-focus-ring ${selectedModel?.table_name === m.table_name && !isFileManagerOpen
                                                                ? 'bg-[#ee1c24] text-white'
                                                                : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                                                            }`}
                                                    >
                                                        {m.table_name.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Content */}
            <div className="flex-1 p-8 overflow-y-auto custom-scrollbar flex flex-col relative">
                {/* System Controls Panel */}
                {isControlsOpen && (
                    <div className="animate-fadeIn h-full flex flex-col">
                        <div className="mb-6 shrink-0">
                            <div className="flex items-center text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2 gap-2">
                                <span>Admin</span> <ChevronRight size={12} /> <span className="text-[#ee1c24]">System Controls</span>
                            </div>
                            <h1 className="text-2xl font-black text-neutral-800 tracking-tight">System Controls</h1>
                            <p className="text-sm text-neutral-500 mt-1">All global switches in one place: ERP environment, Spareparts source, and Sales Summary settings.</p>
                        </div>
                        <SystemControls token={token} />
                    </div>
                )}

                {/* Handwriting Fraud Review Queue Panel */}
                {isReviewQueueOpen && !isFileManagerOpen && !isControlsOpen && !selectedModel && (
                    <div className="animate-fadeIn h-full flex flex-col">
                        <div className="mb-6 shrink-0">
                            <div className="flex items-center text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2 gap-2">
                                <span>Admin</span> <ChevronRight size={12} /> <span className="text-[#ee1c24]">Fraud Review Queue</span>
                            </div>
                            <h1 className="text-2xl font-black text-neutral-800 tracking-tight">Handwriting Fraud Review</h1>
                            <p className="text-sm text-neutral-500 mt-1">Review slips rejected by the OCR fraud guard. Accept legitimate slips or permanently delete fraudulent ones.</p>
                        </div>
                        <div className="flex-1 overflow-hidden">
                            <HandwritingReviewQueue reviewerUsername="admin@kth" />
                        </div>
                    </div>
                )}

                {!isFileManagerOpen && !isReviewQueueOpen && !isControlsOpen && selectedModel && (
                    <div className="animate-fadeIn h-full flex flex-col">
                        <div className="mb-6">
                            <div className="flex items-center text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2 gap-2">
                                <span>Admin</span> <ChevronRight size={12} /> <span>Data Management</span> <ChevronRight size={12} /> <span className="text-[#ee1c24]">{selectedModel.table_name}</span>
                            </div>
                            <h1 className="text-2xl font-black text-neutral-800 tracking-tight capitalize">{selectedModel.table_name.replace(/_/g, ' ')} Data</h1>
                        </div>
                        <div className="flex-1 bg-white rounded-xl border border-neutral-200 overflow-hidden">
                            <DynamicTable model={selectedModel} token={token} />
                        </div>
                    </div>
                )}


                {isFileManagerOpen && !isControlsOpen && (
                    <div className="animate-fadeIn max-w-6xl mx-auto w-full flex flex-col h-full">
                        <div className="mb-6 flex items-end justify-between shrink-0">
                            <div>
                                <div className="flex items-center text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-2 gap-2">
                                    <span>Admin</span> <ChevronRight size={12} aria-hidden="true" /> <span className="text-[#ee1c24]">Storage</span>
                                </div>
                                <h1 className="text-2xl font-black text-neutral-900 tracking-tight">File Manager</h1>
                                <p className="text-sm text-neutral-500 mt-1">
                                    Manage server uploads, slips, and stored assets.
                                </p>
                            </div>
                            <button type="button" onClick={fetchUploads} className="px-4 py-2 bg-[#ee1c24] text-white rounded-lg font-bold text-xs uppercase tracking-wider hover:bg-[#d0141b] transition-colors flex items-center gap-2 kth-focus-ring">
                                Refresh Files
                            </button>
                        </div>
                        <div className="flex-1 bg-white rounded-xl border border-neutral-200 overflow-hidden flex flex-col">
                            <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
                                {loadingUploads ? (
                                    <div className="text-center p-8 text-neutral-400 font-bold">Scanning Uploads...</div>
                                ) : uploads.length === 0 ? (
                                    <div className="text-center p-8 text-neutral-400 font-bold">No uploaded files found.</div>
                                ) : (
                                    <div className="space-y-5">
                                        {uploads.map((folderData) => (
                                            <div key={folderData.folder} className="border border-neutral-200 rounded-lg overflow-hidden">
                                                <div className="bg-neutral-50 border-b border-neutral-200 px-4 py-3 font-bold text-neutral-800 flex justify-between items-center">
                                                    <div className="flex items-center gap-2">
                                                        <Folder size={15} className="text-neutral-500" aria-hidden="true" />
                                                        <span className="text-sm">{folderData.folder}</span>
                                                        <span className="text-neutral-500 text-xs font-semibold tabular-nums">({folderData.files.length} files)</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteFolder(folderData.folder)}
                                                        className="px-2.5 py-1 bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 rounded-md text-[10px] uppercase tracking-wider font-black transition-colors flex items-center gap-1 kth-focus-ring"
                                                        title="Delete entire folder"
                                                    >
                                                        <Trash2 size={12} aria-hidden="true" />
                                                        Delete Folder
                                                    </button>
                                                </div>
                                                <div className="divide-y divide-neutral-100">
                                                    {folderData.files.length === 0 ? (
                                                        <div className="p-4 text-sm text-neutral-400">Empty directory</div>
                                                    ) : (
                                                        folderData.files.map((file) => (
                                                            <div key={file.filename} className="p-3 flex items-center justify-between hover:bg-neutral-50 transition-colors">
                                                                <div>
                                                                    <div className="text-sm font-semibold text-neutral-800 truncate max-w-md" title={file.filename}>
                                                                        {file.filename}
                                                                    </div>
                                                                    <div className="text-xs text-neutral-500 mt-0.5 tabular-nums">
                                                                        {(file.size / 1024).toFixed(1)} KB · {new Date(file.modified_at).toLocaleString()}
                                                                    </div>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeleteFile(folderData.folder, file.filename)}
                                                                    aria-label={`Delete ${file.filename}`}
                                                                    className="p-2 text-neutral-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors kth-focus-ring"
                                                                    title="Delete permanently"
                                                                >
                                                                    <Trash2 size={16} aria-hidden="true" />
                                                                </button>
                                                            </div>
                                                        ))
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AdminDashboard;
