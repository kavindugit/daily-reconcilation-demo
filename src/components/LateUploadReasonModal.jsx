'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Clock, Flag, Check, FileText, X, CheckSquare, Square, MessageSquare } from 'lucide-react';

export default function LateUploadReasonModal({
    isOpen,
    files = [],
    methodLabel = '',
    sessionDate = '',
    onCancel,
    onConfirm
}) {
    // 'individual' (default) | 'group'
    const [mode, setMode] = useState('individual');
    // Map of file index -> reason string
    const [reasonsByIndex, setReasonsByIndex] = useState({});
    // Set of selected file indices in 'group' mode
    const [selectedIndices, setSelectedIndices] = useState([]);
    // Shared comment input for 'group' mode
    const [groupComment, setGroupComment] = useState('');
    const [errorMsg, setErrorMsg] = useState('');

    // Reset state whenever modal opens with new files
    useEffect(() => {
        if (isOpen && files.length > 0) {
            setMode('individual');
            setReasonsByIndex({});
            setSelectedIndices([]);
            setGroupComment('');
            setErrorMsg('');
        }
    }, [isOpen, files]);

    // Build preview URLs for images and clean them up
    const filePreviews = useMemo(() => {
        if (!isOpen || !files.length) return [];
        return files.map((file, idx) => {
            const isPdf = file.type === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf');
            const url = !isPdf ? URL.createObjectURL(file) : null;
            return { idx, file, isPdf, url };
        });
    }, [isOpen, files]);

    useEffect(() => {
        return () => {
            filePreviews.forEach(p => {
                if (p.url) URL.revokeObjectURL(p.url);
            });
        };
    }, [filePreviews]);

    if (!isOpen || !files || files.length === 0) return null;

    const uncommentedPreviews = filePreviews.filter(
        p => !reasonsByIndex[p.idx] || !String(reasonsByIndex[p.idx]).trim()
    );
    const commentedCount = filePreviews.length - uncommentedPreviews.length;

    const toggleSelectIndex = (idx) => {
        setErrorMsg('');
        setSelectedIndices(prev =>
            prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]
        );
    };

    const handleSelectAllRemaining = () => {
        setErrorMsg('');
        const remainingIds = uncommentedPreviews.map(p => p.idx);
        const allSelected = remainingIds.every(id => selectedIndices.includes(id));
        if (allSelected) {
            setSelectedIndices([]);
        } else {
            setSelectedIndices(remainingIds);
        }
    };

    const finalizeUpload = (finalReasonsByIndex) => {
        // Build filename -> reason map
        const reasonsByFilename = {};
        files.forEach((f, idx) => {
            reasonsByFilename[f.name] = String(finalReasonsByIndex[idx] || '').trim();
        });
        onConfirm(reasonsByFilename);
    };

    const handleIndividualSubmit = (e) => {
        e.preventDefault();
        for (let i = 0; i < files.length; i++) {
            if (!reasonsByIndex[i] || !String(reasonsByIndex[i]).trim()) {
                setErrorMsg(`Please enter a delay reason for "${files[i].name}".`);
                return;
            }
        }
        finalizeUpload(reasonsByIndex);
    };

    const handleGroupStepSubmit = (e) => {
        e.preventDefault();
        if (selectedIndices.length === 0) {
            setErrorMsg('Please tick at least one slip to apply this reason.');
            return;
        }
        if (!groupComment.trim()) {
            setErrorMsg('Please enter the reason for delay in the comment box.');
            return;
        }

        const updatedReasons = { ...reasonsByIndex };
        selectedIndices.forEach(idx => {
            updatedReasons[idx] = groupComment.trim();
        });

        // Check if any slips still need a reason after this batch
        const stillUncommented = files.filter(
            (_, idx) => !updatedReasons[idx] || !String(updatedReasons[idx]).trim()
        );

        if (stillUncommented.length === 0) {
            // All slips now have a delay reason -> proceed with upload!
            finalizeUpload(updatedReasons);
        } else {
            // Keep modal open for the remaining slips
            setReasonsByIndex(updatedReasons);
            setSelectedIndices([]);
            setGroupComment('');
            setErrorMsg('');
        }
    };

    const allRemainingSelectedInGroup =
        uncommentedPreviews.length > 0 &&
        uncommentedPreviews.every(p => selectedIndices.includes(p.idx));

    return (
        <div className="fixed inset-0 z-[250] bg-neutral-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-2xl rounded-xl shadow-xl border border-neutral-200 overflow-hidden flex flex-col max-h-[90vh]">
                {/* Header */}
                <div className="px-6 py-4 bg-red-50/70 border-b border-red-100 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-red-100 text-[#ee1c24] rounded-2xl">
                            <Flag size={20} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-base font-black text-neutral-900 tracking-tight">
                                    Late Slip Upload â€” Reason Required
                                </h2>
                                <span className="px-2 py-0.5 bg-[#ee1c24] text-white text-[9px] font-black uppercase tracking-widest rounded-full">
                                    Past 11:00 AM Cutoff
                                </span>
                            </div>
                            <p className="text-xs text-neutral-500 mt-0.5">
                                Reconciliation Date: <span className="font-bold text-neutral-700">{sessionDate}</span>
                                {methodLabel ? <> &bull; Category: <span className="font-bold text-neutral-700">{methodLabel}</span></> : null}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="p-2 rounded-xl text-neutral-400 hover:text-neutral-700 hover:bg-white/80 transition-colors"
                        title="Cancel Upload"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Mode Switch Bar (only shown when > 1 file selected) */}
                {files.length > 1 && (
                    <div className="px-6 py-3 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <span className="text-xs font-bold text-neutral-600">
                            Selected <span className="font-black text-neutral-900">{files.length}</span> late slips â€” choose how to add delay reasons:
                        </span>
                        <div className="inline-flex rounded-xl p-1 bg-neutral-200/70 border border-neutral-200">
                            <button
                                type="button"
                                onClick={() => {
                                    setMode('individual');
                                    setErrorMsg('');
                                }}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${
                                    mode === 'individual'
                                        ? 'bg-white text-neutral-900 shadow-sm'
                                        : 'text-neutral-500 hover:text-neutral-800'
                                }`}
                            >
                                Individual Reason
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setMode('group');
                                    setErrorMsg('');
                                }}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${
                                    mode === 'group'
                                        ? 'bg-[#ee1c24] text-white shadow-sm'
                                        : 'text-neutral-500 hover:text-neutral-800'
                                }`}
                            >
                                Group Reason
                            </button>
                        </div>
                    </div>
                )}

                {/* Body */}
                <div className="p-6 overflow-y-auto flex-1 space-y-4 custom-scrollbar">
                    {errorMsg && (
                        <div className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-[#ee1c24] flex items-center gap-2">
                            <Clock size={14} className="shrink-0" />
                            <span>{errorMsg}</span>
                        </div>
                    )}

                    {mode === 'individual' ? (
                        <div className="space-y-3">
                            {filePreviews.map(({ idx, file, isPdf, url }) => (
                                <div
                                    key={idx}
                                    className="p-3.5 rounded-2xl border border-neutral-200 bg-neutral-50/60 flex flex-col sm:flex-row gap-3.5 items-start sm:items-center"
                                >
                                    {/* Small slip preview box */}
                                    <div className="w-16 h-16 rounded-xl border border-neutral-200 bg-white overflow-hidden shrink-0 flex items-center justify-center shadow-sm">
                                        {isPdf ? (
                                            <div className="flex flex-col items-center justify-center text-red-500">
                                                <FileText size={20} />
                                                <span className="text-[8px] font-black uppercase mt-0.5">PDF</span>
                                            </div>
                                        ) : (
                                            <img
                                                src={url}
                                                alt={file.name}
                                                className="w-full h-full object-cover"
                                            />
                                        )}
                                    </div>

                                    {/* Filename + Individual Reason Input */}
                                    <div className="flex-1 w-full space-y-1.5 min-w-0">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-xs font-black text-neutral-800 truncate" title={file.name}>
                                                {file.name}
                                            </p>
                                            <span className="text-[10px] font-bold text-neutral-400 shrink-0">
                                                Slip #{idx + 1}
                                            </span>
                                        </div>
                                        <input
                                            type="text"
                                            value={reasonsByIndex[idx] || ''}
                                            onChange={(e) => {
                                                setErrorMsg('');
                                                setReasonsByIndex(prev => ({
                                                    ...prev,
                                                    [idx]: e.target.value
                                                }));
                                            }}
                                            placeholder="Enter reason for late upload of this slip..."
                                            className="w-full bg-white border border-neutral-200 focus:border-[#ee1c24] focus:ring-2 focus:ring-[#ee1c24]/15 rounded-xl px-3 py-2 text-xs font-semibold text-neutral-800 outline-none transition-all"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        /* GROUP REASON MODE */
                        <div className="space-y-4">
                            {commentedCount > 0 && (
                                <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-xs">
                                    <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                                        <Check size={14} className="text-emerald-600" />
                                        {commentedCount} of {files.length} slip(s) already have a reason assigned.
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setReasonsByIndex({});
                                            setSelectedIndices([]);
                                        }}
                                        className="text-[10px] font-black uppercase tracking-wider text-emerald-700 underline hover:text-emerald-900"
                                    >
                                        Reset All
                                    </button>
                                </div>
                            )}

                            <div className="flex items-center justify-between">
                                <span className="text-xs font-black uppercase tracking-wider text-neutral-500">
                                    Tick Slips to Group ({uncommentedPreviews.length} remaining)
                                </span>
                                {uncommentedPreviews.length > 1 && (
                                    <button
                                        type="button"
                                        onClick={handleSelectAllRemaining}
                                        className="text-xs font-bold text-blue-600 hover:text-blue-800"
                                    >
                                        {allRemainingSelectedInGroup ? 'Deselect All' : 'Select All Remaining'}
                                    </button>
                                )}
                            </div>

                            {/* Grid of remaining uncommented slips with checkboxes */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {uncommentedPreviews.map(({ idx, file, isPdf, url }) => {
                                    const isChecked = selectedIndices.includes(idx);
                                    return (
                                        <div
                                            key={idx}
                                            onClick={() => toggleSelectIndex(idx)}
                                            className={`p-3 rounded-2xl border-2 cursor-pointer transition-all flex items-center gap-3 select-none ${
                                                isChecked
                                                    ? 'border-[#ee1c24] bg-red-50/40 shadow-sm'
                                                    : 'border-neutral-200 bg-neutral-50/60 hover:border-neutral-300'
                                            }`}
                                        >
                                            <div className={`shrink-0 ${isChecked ? 'text-[#ee1c24]' : 'text-neutral-400'}`}>
                                                {isChecked ? <CheckSquare size={20} /> : <Square size={20} />}
                                            </div>

                                            <div className="w-12 h-12 rounded-xl border border-neutral-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                                                {isPdf ? (
                                                    <div className="flex flex-col items-center justify-center text-red-500">
                                                        <FileText size={16} />
                                                        <span className="text-[7px] font-black uppercase">PDF</span>
                                                    </div>
                                                ) : (
                                                    <img
                                                        src={url}
                                                        alt={file.name}
                                                        className="w-full h-full object-cover"
                                                    />
                                                )}
                                            </div>

                                            <div className="min-w-0 flex-1">
                                                <p className="text-xs font-black text-neutral-800 truncate" title={file.name}>
                                                    {file.name}
                                                </p>
                                                <span className="text-[10px] font-bold text-neutral-400">
                                                    Slip #{idx + 1}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Single Shared Textbox for Group Mode */}
                            <div className="pt-2 space-y-1.5">
                                <label className="text-xs font-black text-neutral-700 flex items-center gap-1.5">
                                    <MessageSquare size={13} className="text-[#ee1c24]" />
                                    Reason for Delay (applies to {selectedIndices.length} ticked slip{selectedIndices.length === 1 ? '' : 's'})
                                </label>
                                <textarea
                                    rows={3}
                                    value={groupComment}
                                    onChange={(e) => {
                                        setErrorMsg('');
                                        setGroupComment(e.target.value);
                                    }}
                                    placeholder="Type the delay reason for the ticked slip(s)..."
                                    className="w-full bg-white border border-neutral-200 focus:border-[#ee1c24] focus:ring-2 focus:ring-[#ee1c24]/15 rounded-2xl px-3.5 py-2.5 text-xs font-semibold text-neutral-800 outline-none transition-all resize-none"
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-neutral-50 border-t border-neutral-200 flex items-center justify-end gap-3 shrink-0">
                    <button
                        type="button"
                        onClick={onCancel}
                        className="px-4 py-2.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-100 text-xs font-black uppercase tracking-wider text-neutral-600 transition-colors"
                    >
                        Cancel Upload
                    </button>

                    {mode === 'individual' ? (
                        <button
                            type="button"
                            onClick={handleIndividualSubmit}
                            className="px-5 py-2.5 rounded-xl bg-[#ee1c24] hover:bg-red-700 text-white text-xs font-black uppercase tracking-wider transition-all shadow-md"
                        >
                            Save Reason & Upload {files.length === 1 ? 'Slip' : `All (${files.length})`}
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={handleGroupStepSubmit}
                            className="px-5 py-2.5 rounded-xl bg-[#ee1c24] hover:bg-red-700 text-white text-xs font-black uppercase tracking-wider transition-all shadow-md"
                        >
                            {selectedIndices.length > 0 && selectedIndices.length === uncommentedPreviews.length
                                ? `Save Reason & Upload All (${files.length})`
                                : `Apply Reason to Selected (${selectedIndices.length})`}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

