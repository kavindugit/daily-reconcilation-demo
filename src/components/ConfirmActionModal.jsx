'use client';

import React, { useState, useEffect } from 'react';
import { AlertTriangle, CheckCircle, Info } from 'lucide-react';

const intentConfig = {
    danger: {
        icon: AlertTriangle,
        iconColor: 'text-red-600',
        iconBg: 'bg-red-100',
        confirmBtn: 'bg-red-600 hover:bg-red-700 text-white shadow-sm shadow-red-600/30 border-transparent',
    },
    success: {
        icon: CheckCircle,
        iconColor: 'text-emerald-600',
        iconBg: 'bg-emerald-100',
        confirmBtn: 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-600/30 border-transparent',
    },
    info: {
        icon: Info,
        iconColor: 'text-blue-600',
        iconBg: 'bg-blue-100',
        confirmBtn: 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/30 border-transparent',
    }
};

export default function ConfirmActionModal({
    isOpen,
    title,
    message,
    details = null,
    requireCheckbox = false,
    checkboxLabel = '',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    onConfirm,
    onCancel,
    intent = 'info', // 'danger', 'success', 'info'
    isProcessing = false
}) {
    const [checked, setChecked] = useState(false);

    useEffect(() => {
        if (!isOpen) {
            setChecked(false);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const cfg = intentConfig[intent] || intentConfig.info;
    const Icon = cfg.icon;
    const confirmDisabled = isProcessing || (requireCheckbox && !checked);

    return (
        <div 
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-neutral-900/40 backdrop-blur-[2px] animate-in fade-in duration-200" 
            onClick={!isProcessing ? onCancel : undefined}
        >
            <div 
                className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={e => e.stopPropagation()}
            >
                <div className="p-6">
                    <div className="flex flex-col items-center text-center">
                        <div className={`p-3 rounded-full mb-4 ${cfg.iconBg}`}>
                            <Icon size={24} className={cfg.iconColor} strokeWidth={2.5} />
                        </div>
                        <h3 className="text-lg font-black text-neutral-900 mb-2">{title}</h3>
                        <p className="text-sm text-neutral-500 font-medium leading-relaxed">
                            {message}
                        </p>
                    </div>

                    {Array.isArray(details) && details.length > 0 && (
                        <div className="mt-4 bg-neutral-50 border border-neutral-200 rounded-xl p-3.5 space-y-2 text-xs">
                            {details.map((d, idx) => (
                                <div key={idx} className="flex items-center justify-between gap-3">
                                    <span className="font-bold text-neutral-500 uppercase tracking-wider text-[10px]">
                                        {d.label}
                                    </span>
                                    <span className="font-black text-neutral-800 font-mono text-right truncate max-w-[220px]">
                                        {d.value || 'â€”'}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}

                    {requireCheckbox && (
                        <label className="mt-4 flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer select-none text-left">
                            <input
                                type="checkbox"
                                checked={checked}
                                onChange={e => setChecked(e.target.checked)}
                                disabled={isProcessing}
                                className="mt-0.5 h-4 w-4 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                            <span className="text-xs font-bold text-emerald-900 leading-snug">
                                {checkboxLabel || 'I have checked the bank account and verified this payment.'}
                            </span>
                        </label>
                    )}
                </div>
                <div className="bg-neutral-50 p-4 border-t border-neutral-100 flex gap-3">
                    <button
                        onClick={onCancel}
                        disabled={isProcessing}
                        className="flex-1 py-2.5 px-4 rounded-xl text-sm font-bold text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 hover:text-neutral-900 transition-colors disabled:opacity-50"
                    >
                        {cancelText}
                    </button>
                    <button
                        onClick={onConfirm}
                        disabled={confirmDisabled}
                        className={`flex-1 py-2.5 px-4 rounded-xl text-sm font-bold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 ${cfg.confirmBtn}`}
                    >
                        {isProcessing ? (
                            <>
                                <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin"></span>
                                Processing...
                            </>
                        ) : (
                            confirmText
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
