import React, { useState } from 'react';
import axios from 'axios';
import { X, Save, Eye, EyeOff } from 'lucide-react';

const DynamicFormModal = ({ model, token, initialData, onClose, onSuccess }) => {
    const isEdit = !!initialData;
    const isUsersTable = model.table_name === 'users';
    
    // Initialize form state
    const initialState = {};
    model.columns.forEach(c => {
        if (isUsersTable && c.name === 'hashed_password') {
            // Always start password field empty so editing a user doesn't expose raw bcrypt hash
            initialState[c.name] = '';
        } else if (isUsersTable && c.name === 'role' && !initialData) {
            initialState[c.name] = 'branch_user';
        } else {
            initialState[c.name] = initialData ? initialData[c.name] : (c.default !== null ? c.default : '');
        }
    });
    
    const [formData, setFormData] = useState(initialState);
    const [showPassword, setShowPassword] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState(null);

    const handleChange = (e, col) => {
        let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
        setFormData(prev => ({ ...prev, [col.name]: val }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        setError(null);
        
        try {
            // Check if we need to parse JSON objects
            const payload = { ...formData };
            model.columns.forEach(c => {
                if (c.type === 'json' && typeof payload[c.name] === 'string' && payload[c.name].trim() !== '') {
                    try {
                        payload[c.name] = JSON.parse(payload[c.name]);
                    } catch (e) {
                        // ignore if invalid json, backend might handle it or it will fail validation
                    }
                }
            });

            if (isEdit) {
                const pkCol = model.columns.find(c => c.primary_key);
                const recordId = initialData[pkCol.name];
                await axios.put(`/api/admin/${model.table_name}/${recordId}`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
            } else {
                await axios.post(`/api/admin/${model.table_name}`, payload, {
                    headers: { Authorization: `Bearer ${token}` }
                });
            }
            onSuccess();
        } catch (err) {
            setError(err.response?.data?.detail || "Failed to save record");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-neutral-900/40 backdrop-blur-sm">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden border border-neutral-200">
                
                <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-50 shrink-0">
                    <div>
                        <h3 className="text-lg font-black text-neutral-900 uppercase tracking-tight">
                            {isUsersTable
                                ? (isEdit ? 'Edit User Account' : 'Create New User')
                                : (isEdit ? 'Edit Record' : 'Add New Record')}
                        </h3>
                        <p className="text-xs font-bold text-[#ee1c24] mt-0.5">{model.table_name}</p>
                    </div>
                    <button onClick={onClose} className="p-2 text-neutral-400 hover:text-neutral-900 bg-white border border-neutral-200 rounded-lg transition-colors shadow-sm">
                        <X size={18} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
                    {error && <div className="mb-6 p-4 bg-red-50 text-[#ee1c24] text-sm font-bold rounded-xl border border-red-100">{error}</div>}
                    
                    <form id="dynamic-form" onSubmit={handleSubmit} className="space-y-5">
                        {model.columns.map(c => {
                            // Don't show PK for creation usually, or disable it on edit
                            const isPk = c.primary_key;
                            if (isPk && !isEdit && (c.type === 'uuid' || isUsersTable)) return null;
                            if (isUsersTable && c.name === 'created_at') return null;

                            if (isUsersTable && c.name === 'role') {
                                return (
                                    <div key={c.name}>
                                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wide mb-1.5 ml-1">
                                            Role <span className="text-[#ee1c24] ml-1">*</span>
                                        </label>
                                        <select
                                            value={formData.role || 'branch_user'}
                                            onChange={(e) => handleChange(e, c)}
                                            className="w-full px-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 font-semibold focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-all"
                                        >
                                            <option value="branch_user">branch_user — Branch User (POS & Sales Reconciliation)</option>
                                            <option value="accountant">accountant — Accountant (Supplier Invoices & Reconciliation)</option>
                                            <option value="accountant_higher">accountant_higher — Higher Accountant (Handwriting Slip Review & Activity)</option>
                                            <option value="admin">admin — Admin (CEO / Owner Dashboard Access)</option>
                                            <option value="superadmin">superadmin — Super Admin (System & Database Admin Panel)</option>
                                        </select>
                                    </div>
                                );
                            }

                            if (isUsersTable && c.name === 'hashed_password') {
                                return (
                                    <div key={c.name}>
                                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wide mb-1.5 ml-1">
                                            {isEdit ? 'New Password (Optional)' : 'Password'} {!isEdit && <span className="text-[#ee1c24] ml-1">*</span>}
                                        </label>
                                        <div className="relative">
                                            <input
                                                type={showPassword ? 'text' : 'password'}
                                                required={!isEdit}
                                                value={formData[c.name] || ''}
                                                onChange={(e) => handleChange(e, c)}
                                                placeholder={isEdit ? 'Leave blank to keep current password' : 'Enter password for new user'}
                                                className="w-full px-4 py-2.5 pr-11 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-all"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword(prev => !prev)}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 transition-colors p-1"
                                                title={showPassword ? 'Hide password' : 'Show password'}
                                            >
                                                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                            </button>
                                        </div>
                                        {isEdit && (
                                            <p className="text-[11px] font-medium text-neutral-400 mt-1 ml-1">
                                                Only enter a value here if you want to reset this user's password.
                                            </p>
                                        )}
                                    </div>
                                );
                            }

                            const labelText = isUsersTable && c.name === 'full_name'
                                ? 'Full Name / Display Name'
                                : c.name;

                            return (
                                <div key={c.name}>
                                    <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wide mb-1.5 ml-1">
                                        {labelText} {isPk && <span className="text-[#ee1c24] ml-1">*PK</span>}
                                        {isUsersTable && c.name === 'username' && <span className="text-[#ee1c24] ml-1">*</span>}
                                    </label>
                                    
                                    {c.type === 'boolean' ? (
                                        <label className="relative inline-flex items-center cursor-pointer">
                                            <input 
                                                type="checkbox" 
                                                className="sr-only peer"
                                                checked={!!formData[c.name]}
                                                onChange={(e) => handleChange(e, c)}
                                                disabled={isPk && isEdit}
                                            />
                                            <div className="w-11 h-6 bg-neutral-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#ee1c24]"></div>
                                        </label>
                                    ) : c.type === 'date' ? (
                                        <input
                                            type="date"
                                            value={formData[c.name] ? String(formData[c.name]).substring(0,10) : ''}
                                            onChange={(e) => handleChange(e, c)}
                                            disabled={isPk && isEdit}
                                            className="w-full px-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-all disabled:opacity-50"
                                        />
                                    ) : c.type === 'json' ? (
                                         <textarea
                                            value={typeof formData[c.name] === 'object' ? JSON.stringify(formData[c.name], null, 2) : formData[c.name]}
                                            onChange={(e) => handleChange(e, c)}
                                            disabled={isPk && isEdit}
                                            rows={4}
                                            className="w-full px-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-all disabled:opacity-50 font-mono text-xs"
                                            placeholder="{}"
                                        />
                                    ) : (
                                        <input
                                            type={c.type === 'integer' || c.type === 'float' ? 'number' : 'text'}
                                            step={c.type === 'float' ? "0.01" : "1"}
                                            required={isUsersTable && c.name === 'username'}
                                            placeholder={
                                                isUsersTable && c.name === 'username' ? 'e.g. username@kth' :
                                                isUsersTable && c.name === 'full_name' ? 'e.g. Amal (optional display name)' : ''
                                            }
                                            value={formData[c.name] === null ? '' : formData[c.name]}
                                            onChange={(e) => handleChange(e, c)}
                                            disabled={isPk && isEdit}
                                            className="w-full px-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-neutral-900 focus:outline-none focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] transition-all disabled:opacity-50"
                                        />
                                    )}
                                </div>
                            );
                        })}
                    </form>
                </div>
                
                <div className="px-6 py-4 border-t border-neutral-200 bg-neutral-50 shrink-0 flex justify-end gap-3">
                    <button 
                        type="button" 
                        onClick={onClose}
                        className="px-5 py-2.5 text-sm font-bold text-neutral-600 hover:text-neutral-900 bg-white hover:bg-neutral-100 border border-neutral-200 rounded-xl transition-colors shadow-sm"
                    >
                        Cancel
                    </button>
                    <button 
                        form="dynamic-form"
                        type="submit"
                        disabled={isSubmitting}
                        className="flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#ee1c24] hover:bg-red-700 rounded-xl shadow-sm shadow-[#ee1c24]/20 transition-all disabled:opacity-70"
                    >
                        {isSubmitting ? <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : <Save size={16} />}
                        {isUsersTable ? (isEdit ? 'Update User' : 'Create User') : 'Save Record'}
                    </button>
                </div>

            </div>
        </div>
    );
};

export default DynamicFormModal;
