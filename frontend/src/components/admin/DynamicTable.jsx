import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Plus, Edit2, Trash2, RefreshCw, Eye, Code, X, Copy, Check } from 'lucide-react';
import DynamicFormModal from './DynamicFormModal';

const DynamicTable = ({ model, token }) => {
    const [data, setData] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [selectedRecord, setSelectedRecord] = useState(null);
    const [error, setError] = useState(null);
    const [viewingJson, setViewingJson] = useState(null);
    const [copied, setCopied] = useState(false);

    // Filters for sales_reconciliation_sessions
    const [filterBranch, setFilterBranch] = useState('all');
    const [filterSessionDate, setFilterSessionDate] = useState('');
    const [filterCreatedAt, setFilterCreatedAt] = useState('');

    const fetchData = async () => {
        setIsLoading(true);
        setError(null);
        try {
            const res = await axios.get(`/api/admin/${model.table_name}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setData(res.data);
        } catch (err) {
            setError(err.response?.data?.detail || "Failed to fetch data");
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, [model]);

    const handleDelete = async (record) => {
        if (!window.confirm(`Are you sure you want to delete this ${model.table_name} record? This action cannot be undone.`)) return;
        
        const pkCol = model.columns.find(c => c.primary_key);
        const recordId = record[pkCol.name];
        
        try {
            await axios.delete(`/api/admin/${model.table_name}/${recordId}`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            fetchData();
        } catch (err) {
            alert(err.response?.data?.detail || "Failed to delete record");
        }
    };

    let filteredData = data;
    if (model.table_name === 'sales_reconciliation_sessions') {
        filteredData = data.filter(row => {
            const rowDate = row.date || '';
            const rowCreatedAt = row.created_at || '';
            
            if (filterBranch !== 'all' && !rowDate.startsWith(filterBranch)) return false;
            if (filterSessionDate && !rowDate.includes(filterSessionDate)) return false;
            if (filterCreatedAt && !rowCreatedAt.startsWith(filterCreatedAt)) return false;
            
            return true;
        });
    }

    return (
        <div className="bg-white rounded-2xl shadow-sm border border-neutral-200 flex flex-col h-full overflow-hidden">
            <div className="p-5 border-b border-neutral-200 flex items-center justify-between shrink-0 bg-white z-10">
                <div>
                    <h2 className="text-xl font-black text-neutral-900 uppercase tracking-tight">{model.table_name}</h2>
                    <p className="text-xs font-bold text-neutral-400 mt-0.5">
                        {filteredData.length} {filteredData.length !== data.length ? `(filtered from ${data.length})` : ''} records
                    </p>
                </div>
                <div className="flex gap-2">
                    <button 
                        onClick={fetchData} 
                        className="p-2 text-neutral-500 hover:text-[#ee1c24] bg-neutral-50 hover:bg-red-50 rounded-lg transition-colors border border-neutral-200"
                        title="Refresh"
                    >
                        <RefreshCw size={18} className={isLoading ? "animate-spin" : ""} />
                    </button>
                    <button 
                        onClick={() => { setSelectedRecord(null); setIsModalOpen(true); }}
                        className="flex items-center gap-2 bg-[#ee1c24] hover:bg-red-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-sm shadow-[#ee1c24]/20 transition-all"
                    >
                        <Plus size={16} /> {model.table_name === 'users' ? 'Create User' : 'Add Record'}
                    </button>
                </div>
            </div>

            {error && <div className="p-4 bg-red-50 text-[#ee1c24] text-sm font-bold border-b border-red-100 shrink-0">{error}</div>}

            {model.table_name === 'sales_reconciliation_sessions' && (
                <div className="bg-neutral-50 border-b border-neutral-200 px-5 py-3 flex flex-wrap items-center gap-3 shrink-0">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mr-2">Filters:</span>
                    
                    <div className="flex items-center gap-2 bg-white border border-neutral-200 rounded-lg px-3 py-1.5">
                        <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest whitespace-nowrap">Branch</span>
                        <select 
                            value={filterBranch} 
                            onChange={e => setFilterBranch(e.target.value)}
                            className="appearance-none bg-transparent border-none text-xs font-bold text-neutral-800 outline-none cursor-pointer pr-4"
                        >
                            <option value="all">All Branches</option>
                            <option value="borella">Borella</option>
                            <option value="maradana">Maradana</option>
                            <option value="panchikawaththa">Panchikawaththa</option>
                            <option value="spareparts">Spareparts</option>
                        </select>
                    </div>

                    <div className="flex items-center gap-2 bg-white border border-neutral-200 rounded-lg px-3 py-1.5">
                        <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest whitespace-nowrap">Session Date</span>
                        <input 
                            type="date" 
                            value={filterSessionDate} 
                            onChange={e => setFilterSessionDate(e.target.value)}
                            className="bg-transparent border-none text-xs font-bold text-neutral-800 outline-none cursor-pointer"
                        />
                    </div>

                    <div className="flex items-center gap-2 bg-white border border-neutral-200 rounded-lg px-3 py-1.5">
                        <span className="text-[9px] font-black text-neutral-400 uppercase tracking-widest whitespace-nowrap">Created At</span>
                        <input 
                            type="date" 
                            value={filterCreatedAt} 
                            onChange={e => setFilterCreatedAt(e.target.value)}
                            className="bg-transparent border-none text-xs font-bold text-neutral-800 outline-none cursor-pointer"
                        />
                    </div>

                    {(filterBranch !== 'all' || filterSessionDate || filterCreatedAt) && (
                        <button 
                            onClick={() => { setFilterBranch('all'); setFilterSessionDate(''); setFilterCreatedAt(''); }}
                            className="px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-neutral-500 hover:text-neutral-800 hover:bg-neutral-200 rounded-lg transition-colors ml-auto flex items-center gap-1"
                        >
                            <X size={12} /> Clear Filters
                        </button>
                    )}
                </div>
            )}

            <div className="flex-1 overflow-auto custom-scrollbar relative">
                <table className="w-full text-left border-collapse">
                    <thead className="bg-neutral-50 sticky top-0 z-10 outline outline-1 outline-neutral-200">
                        <tr>
                            {model.columns.map(c => (
                                <th key={c.name} className="px-4 py-3 text-[10px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap bg-neutral-50">
                                    {c.name}
                                </th>
                            ))}
                            <th className="px-4 py-3 text-[10px] font-black text-neutral-500 uppercase tracking-widest sticky right-0 bg-neutral-50 outline outline-1 outline-neutral-200 w-24">
                                Actions
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                        {filteredData.map((row, i) => (
                            <tr key={i} className="hover:bg-neutral-50 transition-colors group">
                                {model.columns.map(c => {
                                    let val = row[c.name];
                                    
                                    // Custom renderer for session_data in sales_reconciliation_sessions
                                    if (c.name === 'session_data' && val) {
                                        let sData = val;
                                        if (typeof sData === 'string') {
                                            try { sData = JSON.parse(sData); } catch (e) {}
                                        }
                                        if (typeof sData === 'object' && sData !== null) {
                                            const status = sData.status || 'DRAFT';
                                            const totals = sData.totals || {};
                                            const breakdown = sData.breakdown || [];
                                            const slips = sData.uploaded_slips || [];

                                            return (
                                                <td key={c.name} className="px-4 py-3 text-xs font-medium">
                                                    <div className="flex items-center gap-2">
                                                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider ${
                                                            status === 'RECONCILED' ? 'bg-emerald-100 text-emerald-700' :
                                                            status === 'SETTLED' ? 'bg-blue-100 text-blue-700' : 'bg-red-100 text-red-700'
                                                        }`}>
                                                            {status}
                                                        </span>
                                                        <span className="text-xs font-black font-mono text-neutral-800">
                                                            LKR {(totals.declared_ledger || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                        </span>
                                                        <span className="text-[10px] text-neutral-400 font-bold">
                                                            ({breakdown.length} invs, {slips.length} slips)
                                                        </span>
                                                        <button
                                                            onClick={() => setViewingJson({ title: `Session Details — ${row.date || row.id}`, data: sData })}
                                                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors ml-auto border border-blue-100 shadow-sm"
                                                            title="Inspect Full Session JSON"
                                                        >
                                                            <Eye size={14} />
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                    }

                                    // Custom renderer for extracted_data in reconciliation_slips
                                    if (c.name === 'extracted_data' && val) {
                                        let ext = val;
                                        if (typeof ext === 'string') {
                                            try { ext = JSON.parse(ext); } catch (e) {}
                                        }
                                        if (typeof ext === 'object' && ext !== null) {
                                            const method = ext.payment_method || 'SLIP';
                                            const amount = ext.extracted_amount || ext.amount || 0;
                                            const refNo = ext.reference_no || 'N/A';

                                            return (
                                                <td key={c.name} className="px-4 py-3 text-xs font-medium">
                                                    <div className="flex items-center gap-2">
                                                        <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase bg-neutral-100 text-neutral-700 border border-neutral-200">
                                                            {method}
                                                        </span>
                                                        <span className="text-xs font-black font-mono text-neutral-800">
                                                            LKR {(amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                        </span>
                                                        <span className="text-[10px] text-neutral-400 font-mono">
                                                            Ref: {refNo}
                                                        </span>
                                                        <button
                                                            onClick={() => setViewingJson({ title: `Slip OCR Details — ${row.slip_id}`, data: ext })}
                                                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors ml-auto border border-blue-100 shadow-sm"
                                                            title="Inspect Slip JSON"
                                                        >
                                                            <Eye size={14} />
                                                        </button>
                                                    </div>
                                                </td>
                                            );
                                        }
                                    }

                                    // Generic JSON / Object renderer
                                    if (typeof val === 'object' && val !== null) {
                                        return (
                                            <td key={c.name} className="px-4 py-3 text-xs">
                                                <button
                                                    onClick={() => setViewingJson({ title: `${c.name} Object Details`, data: val })}
                                                    className="px-2.5 py-1 bg-neutral-50 hover:bg-blue-50 text-neutral-700 hover:text-blue-600 border border-neutral-200 hover:border-blue-200 rounded-lg text-[10px] font-black tracking-wider transition-colors flex items-center gap-1.5 shadow-sm"
                                                >
                                                    <Code size={12} /> Inspect JSON
                                                </button>
                                            </td>
                                        );
                                    }

                                    if (model.table_name === 'users' && c.name === 'hashed_password') {
                                        return (
                                            <td key={c.name} className="px-4 py-3 text-xs">
                                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-neutral-100 text-neutral-500 font-mono text-[11px] font-bold border border-neutral-200">
                                                    •••••••• (Encrypted)
                                                </span>
                                            </td>
                                        );
                                    }

                                    if (model.table_name === 'users' && c.name === 'role') {
                                        const roleColors = {
                                            superadmin: 'bg-neutral-900 text-white border-neutral-900',
                                            admin: 'bg-red-100 text-red-700 border-red-200',
                                            accountant_higher: 'bg-amber-100 text-amber-800 border-amber-200',
                                            accountant: 'bg-emerald-100 text-emerald-700 border-emerald-200',
                                            branch_user: 'bg-blue-100 text-blue-700 border-blue-200',
                                        };
                                        return (
                                            <td key={c.name} className="px-4 py-3 text-xs">
                                                <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${roleColors[val] || 'bg-neutral-100 text-neutral-700 border-neutral-200'}`}>
                                                    {val || 'branch_user'}
                                                </span>
                                            </td>
                                        );
                                    }

                                    if (typeof val === 'boolean') val = val ? 'True' : 'False';
                                    
                                    return (
                                        <td key={c.name} className="px-4 py-3 text-sm text-neutral-700 truncate max-w-[200px]" title={String(val)}>
                                            {val !== null && val !== undefined ? String(val) : <span className="text-neutral-300 italic text-xs">null</span>}
                                        </td>
                                    );
                                })}
                                <td className="px-4 py-3 sticky right-0 bg-white group-hover:bg-neutral-50 flex gap-2 border-l border-neutral-100 outline outline-1 outline-neutral-100/0">
                                    <button 
                                        onClick={() => { setSelectedRecord(row); setIsModalOpen(true); }}
                                        className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                                        title="Edit"
                                    >
                                        <Edit2 size={16} />
                                    </button>
                                    <button 
                                        onClick={() => handleDelete(row)}
                                        className="p-1.5 text-[#ee1c24] hover:bg-red-50 rounded-md transition-colors"
                                        title="Delete"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </td>
                            </tr>
                        ))}
                        {filteredData.length === 0 && !isLoading && (
                            <tr><td colSpan={model.columns.length + 1} className="p-12 text-center text-neutral-400 font-bold">No records found matching filters.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>

            {isModalOpen && (
                <DynamicFormModal 
                    model={model} 
                    token={token} 
                    initialData={selectedRecord} 
                    onClose={() => setIsModalOpen(false)} 
                    onSuccess={() => { setIsModalOpen(false); fetchData(); }} 
                />
            )}

            {/* JSON Viewer Lightbox Modal */}
            {viewingJson && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-900/60 backdrop-blur-sm animate-fadeIn">
                    <div className="bg-white rounded-xl shadow-xl border border-neutral-200 max-w-3xl w-full overflow-hidden flex flex-col max-h-[85vh]">
                        <div className="px-6 py-4 border-b border-neutral-100 bg-neutral-50 flex items-center justify-between">
                            <div>
                                <h3 className="font-black text-neutral-800 text-sm uppercase tracking-wider">{viewingJson.title}</h3>
                                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mt-0.5">Structured JSON Object Inspector</p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => {
                                        navigator.clipboard.writeText(JSON.stringify(viewingJson.data, null, 2));
                                        setCopied(true);
                                        setTimeout(() => setCopied(false), 2000);
                                    }}
                                    className="px-3 py-1.5 bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
                                >
                                    {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                                    {copied ? "Copied!" : "Copy JSON"}
                                </button>
                                <button
                                    onClick={() => setViewingJson(null)}
                                    className="p-1.5 hover:bg-neutral-200 text-neutral-400 hover:text-neutral-700 rounded-xl transition-colors"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>
                        <div className="p-6 overflow-y-auto custom-scrollbar bg-neutral-900 flex-1">
                            <pre className="text-emerald-400 font-mono text-xs leading-relaxed whitespace-pre-wrap selection:bg-emerald-900 selection:text-white">
                                {JSON.stringify(viewingJson.data, null, 2)}
                            </pre>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DynamicTable;
