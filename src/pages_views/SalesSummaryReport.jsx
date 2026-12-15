'use client';

import React, { useState, useRef, useEffect, useContext } from 'react';
import { hasFullAccess, isAdminRole } from '../utils/permissions';
import { motion, AnimatePresence } from 'framer-motion';
import { AuthContext } from '../context/AuthContext';
import { MoreHorizontal, ChevronLeft, ChevronRight, X, FileText, CheckCircle2, AlertCircle, AlertTriangle, Upload, Eye, Trash2, FileBarChart2, Share2, Lock } from 'lucide-react';
import ReconciliationSummaryModal from '../components/ReconciliationSummaryModal';
import HistorySession from '../components/HistorySession';
import LateUploadReasonModal from '../components/LateUploadReasonModal';
import { useSalesAudit } from '../hooks/useSalesAudit';
import { compressSlipForUpload } from '../utils/imageCompress';

// ALLOWED_ACCOUNTS is loaded dynamically from the backend API on component mount.
// To add or edit account numbers, update: src/lib/accounts.js (fictional numbers only)


const getSbuLabel = (session) => {
    const sbu = session.sbu || 'harbour';
    if (sbu === 'spareparts') {
        const auditor = String(session.auditor_id || '').toLowerCase();
        if (auditor.includes('harbour')) return 'Harbour Spareparts';
        if (auditor.includes('central')) return 'Central Spareparts';
        return 'Spareparts';
    }
    if (sbu === 'airport') return 'Airport';
    return sbu.charAt(0).toUpperCase() + sbu.slice(1);
};

const getSbuBadgeStyle = (session) => {
    const sbu = session.sbu || 'harbour';
    const auditor = String(session.auditor_id || '').toLowerCase();

    let effectiveSbu = sbu;
    if (sbu === 'spareparts') {
        if (auditor.includes('harbour')) effectiveSbu = 'harbour';
        else if (auditor.includes('central')) effectiveSbu = 'central';
    }

    if (effectiveSbu === 'harbour') {
        return 'bg-blue-50 text-blue-600 border-blue-100';
    } else if (effectiveSbu === 'central') {
        return 'bg-amber-50 text-amber-700 border-amber-100';
    } else if (effectiveSbu === 'airport') {
        return 'bg-neutral-100 text-neutral-700 border-neutral-200';
    }
    return 'bg-rose-50 text-rose-600 border-rose-100';
};

const validateAccount = (sbu, methodId, extractedAcc, allowedAccounts) => {
    const normalizedMethod = methodId.startsWith('credit_') ? 'credit' : (methodId.startsWith('cancel_') ? 'cancel' : methodId);
    const branchAccounts = (allowedAccounts || {})[sbu?.toLowerCase() || 'harbour'];
    if (!branchAccounts) return { isValid: true, allowed: [] };
    const allowed = branchAccounts[normalizedMethod] || [];
    if (!allowed || allowed.length === 0) return { isValid: true, allowed: [] };

    if (!extractedAcc) {
        return {
            isValid: false,
            reason: "No account number found on slip",
            extracted: "None",
            bestMatch: null,
            similarity: 0,
            allowed: allowed
        };
    }

    const cleanExtracted = String(extractedAcc).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (cleanExtracted.length < 5) {
        return {
            isValid: false,
            reason: `Account number too short: "${extractedAcc}"`,
            extracted: extractedAcc,
            bestMatch: null,
            similarity: 0,
            allowed: allowed
        };
    }

    const getLevenshteinDistance = (a, b) => {
        const matrix = [];
        for (let i = 0; i <= b.length; i++) matrix[i] = [i];
        for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
        for (let i = 1; i <= b.length; i++) {
            for (let j = 1; j <= a.length; j++) {
                if (b.charAt(i - 1) === a.charAt(j - 1)) {
                    matrix[i][j] = matrix[i - 1][j - 1];
                } else {
                    matrix[i][j] = Math.min(
                        matrix[i - 1][j - 1] + 1, // substitution
                        matrix[i][j - 1] + 1,     // insertion
                        matrix[i - 1][j] + 1      // deletion
                    );
                }
            }
        }
        return matrix[b.length][a.length];
    };

    // Calculate matches and find the best match
    let bestMatch = allowed[0];
    let highestSimilarity = 0;
    let exactMatchAcc = null;
    let fuzzyMatchAcc = null;
    let fuzzySimilarity = 0;

    for (const acc of allowed) {
        const cleanAcc = String(acc).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

        // Check exact match
        if (cleanExtracted === cleanAcc ||
            cleanExtracted.endsWith(cleanAcc) ||
            cleanAcc.endsWith(cleanExtracted) ||
            cleanExtracted.includes(cleanAcc) ||
            cleanAcc.includes(cleanExtracted)) {
            exactMatchAcc = acc;
            highestSimilarity = 100;
            bestMatch = acc;
            break;
        }

        // Calculate similarity
        if (cleanAcc.length >= 5 && cleanExtracted.length >= 5) {
            const distance = getLevenshteinDistance(cleanAcc, cleanExtracted);
            const similarity = Math.round((1 - distance / Math.max(cleanAcc.length, cleanExtracted.length)) * 100);
            if (similarity > highestSimilarity) {
                highestSimilarity = similarity;
                bestMatch = acc;
            }
            if (similarity >= 80 && !fuzzyMatchAcc) {
                fuzzyMatchAcc = acc;
                fuzzySimilarity = similarity;
            }
        }
    }

    if (exactMatchAcc) {
        return { isValid: true, account: exactMatchAcc, isFuzzy: false, allowed, bestMatch, similarity: 100 };
    }

    if (fuzzyMatchAcc) {
        return { isValid: true, account: fuzzyMatchAcc, isFuzzy: true, similarity: fuzzySimilarity, allowed, bestMatch };
    }

    return {
        isValid: false,
        reason: `Invalid account: "${extractedAcc}"`,
        extracted: extractedAcc,
        bestMatch: bestMatch,
        similarity: highestSimilarity,
        allowed: allowed
    };
};

const validateCancelSlips = (files, cancelRowCount) => {
    if (cancelRowCount === 0) {
        return { isValid: true };
    }
    if (!files || files.length === 0) {
        return { isValid: false, reason: "Awaiting evidence documents" };
    }

    // Validate each document individually first (check if vehicle number is missing)
    for (let i = 0; i < files.length; i++) {
        const doc = files[i];
        if (doc.vehicleNo === null || doc.vehicleNo === undefined || String(doc.vehicleNo).trim() === '') {
            if (doc.extractedAmount !== undefined) {
                return {
                    isValid: false,
                    reason: `Vehicle number missing on Document ${i + 1}`
                };
            }
        }
    }

    const expectedCount = 2 * cancelRowCount;
    if (files.length < expectedCount) {
        return { isValid: false, reason: `Upload incomplete: Uploaded ${files.length}/${expectedCount} documents (Each cancel entry requires 2 matching slips)` };
    }
    if (files.length > expectedCount) {
        return { isValid: false, reason: `Too many documents: Uploaded ${files.length}/${expectedCount} (expected exactly 2 slips per cancel entry)` };
    }

    // If we have exactly 2 documents (most common case)
    if (files.length === 2) {
        const doc1 = files[0];
        const doc2 = files[1];

        const amt1 = doc1.extractedAmount;
        const amt2 = doc2.extractedAmount;
        const veh1 = String(doc1.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const veh2 = String(doc2.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const ref1 = String(doc1.referenceNo || '').trim().toLowerCase();
        const ref2 = String(doc2.referenceNo || '').trim().toLowerCase();

        if (amt1 !== amt2) {
            return {
                isValid: false,
                reason: `Amount mismatch: Document 1 shows LKR ${amt1?.toLocaleString()} but Document 2 shows LKR ${amt2?.toLocaleString()}`
            };
        }

        if (veh1 !== veh2) {
            return {
                isValid: false,
                reason: `Vehicle number mismatch: Document 1 shows "${doc1.vehicleNo || 'Missing'}" but Document 2 shows "${doc2.vehicleNo || 'Missing'}"`
            };
        }
        
        const date1 = String(doc1.date || '').trim();
        const date2 = String(doc2.date || '').trim();
        if (date1 !== date2) {
            return {
                isValid: false,
                reason: `Date mismatch: Document 1 shows "${doc1.date || 'Missing'}" but Document 2 shows "${doc2.date || 'Missing'}"`
            };
        }

        if (ref1 && ref2 && ref1 === ref2) {
            return {
                isValid: false,
                reason: `Duplicate slip reference: Both matching slips have the same reference/slip number: "${doc1.referenceNo}"`
            };
        }
    } else {
        // Group files by (amount, vehicleNo) for multi-row cancel entries
        const groups = {};
        for (const f of files) {
            const amt = f.extractedAmount;
            if (amt === undefined) continue; // still processing

            const cleanVeh = String(f.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const key = `${amt}_${cleanVeh}`;
            if (!groups[key]) {
                groups[key] = [];
            }
            groups[key].push(f);
        }

        for (const [key, groupFiles] of Object.entries(groups)) {
            if (groupFiles.length !== 2) {
                return {
                    isValid: false,
                    reason: `Mismatch: Found ${groupFiles.length} slip(s) for LKR ${groupFiles[0].extractedAmount?.toLocaleString()} / Vehicle "${groupFiles[0].vehicleNo || ''}" (Each cancel entry requires exactly 2 matching slips)`
                };
            }

            const doc1 = groupFiles[0];
            const doc2 = groupFiles[1];
            const ref1 = String(doc1.referenceNo || '').trim().toLowerCase();
            const ref2 = String(doc2.referenceNo || '').trim().toLowerCase();

            if (ref1 && ref2 && ref1 === ref2) {
                return {
                    isValid: false,
                    reason: `Duplicate slip reference: Both matching slips for LKR ${doc1.extractedAmount?.toLocaleString()} / "${doc1.vehicleNo}" have the same reference/slip number: "${doc1.referenceNo}"`
                };
            }
        }
    }

    return { isValid: true };
};

const DocumentGalleryModal = ({ isOpen, onClose, onDelete, files, currentIndex, setCurrentIndex, methodId, selectedSbu, onApprove, onApproveFuzzy, onRejectFuzzy, allowedAccounts }) => {
    if (!isOpen || !files || files.length === 0) return null;

    const next = () => setCurrentIndex((currentIndex + 1) % files.length);
    const prev = () => setCurrentIndex((currentIndex - 1 + files.length) % files.length);

    const currentItem = files[currentIndex];
    const isPdf = currentItem?.file?.type === 'application/pdf' || currentItem?.file?.name?.toLowerCase().endsWith('.pdf');

    return (
        <AnimatePresence>
            <div className="fixed inset-0 bg-black/90 backdrop-blur-xl z-[200] flex flex-col items-center justify-center p-4 md:p-8">
                <button onClick={() => onDelete(currentIndex)} className="absolute top-4 right-16 md:top-8 md:right-24 text-red-500/80 hover:text-red-500 transition-colors bg-white/10 hover:bg-white/20 p-2.5 md:p-3 rounded-2xl pointer-events-auto z-[210] shadow-lg backdrop-blur-md">
                    <Trash2 size={20} />
                </button>
                <button onClick={onClose} className="absolute top-4 right-4 md:top-8 md:right-8 text-white/50 hover:text-white transition-colors bg-white/10 p-2.5 md:p-3 rounded-2xl pointer-events-auto z-[210]">
                    <X size={20} />
                </button>

                <div className="relative w-[95vw] md:max-w-5xl h-[60vh] md:h-[70vh] flex items-center justify-center pointer-events-auto">
                    <button onClick={prev} className="absolute left-0 z-10 p-4 bg-white/10 hover:bg-white/20 text-white rounded-2xl transition-all shadow-2xl backdrop-blur-md">
                        <ChevronLeft size={32} />
                    </button>

                    <motion.div
                        key={currentIndex}
                        initial={{ opacity: 0, x: 100 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -100 }}
                        className="w-full h-full flex items-center justify-center pointer-events-none"
                    >
                        {isPdf ? (
                            <object
                                data={currentItem.url}
                                type="application/pdf"
                                className="w-full h-full rounded-2xl shadow-[0_0_100px_rgba(255,255,255,0.1)] pointer-events-auto bg-neutral-900 overflow-hidden border border-white/10"
                            >
                                <div className="flex flex-col items-center justify-center h-full space-y-4">
                                    <p className="text-white/70 font-mono text-sm tracking-widest uppercase">Preview Unavailable</p>
                                    <a href={currentItem.url} target="_blank" rel="noreferrer" className="text-[#ee1c24] font-black uppercase tracking-widest text-xs hover:text-red-400 transition-colors pointer-events-auto underline">
                                        Download PDF Instead
                                    </a>
                                </div>
                            </object>
                        ) : (
                            <img
                                src={currentItem.url}
                                alt={`Slip ${currentIndex + 1}`}
                                className="max-w-full max-h-full object-contain rounded-2xl shadow-[0_0_100px_rgba(255,255,255,0.1)] pointer-events-auto"
                            />
                        )}
                    </motion.div>

                    <button onClick={next} className="absolute right-0 z-10 p-4 bg-white/10 hover:bg-white/20 text-white rounded-2xl transition-all shadow-2xl backdrop-blur-md">
                        <ChevronRight size={32} />
                    </button>
                </div>

                {methodId && currentItem && (allowedAccounts[selectedSbu || 'harbour']?.[methodId.startsWith('credit_') ? 'credit' : (methodId.startsWith('cancel_') ? 'cancel' : methodId)] !== undefined) && (
                    <div className="mt-4 px-6 py-3 rounded-2xl bg-white/5 border border-white/10 flex flex-col items-center gap-2.5 pointer-events-auto max-w-md text-center text-xs">
                        {(() => {
                            const isTransfer = (currentItem.accountNo && (currentItem.accountNo.startsWith('To ') || currentItem.accountNo.startsWith('From '))) || (currentItem.file?.name && currentItem.file.name.includes('transfer_'));
                            if (isTransfer) {
                                return (
                                    <div className="flex items-center gap-2 text-emerald-400 font-mono text-[11px] font-bold">
                                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                                        <span>Internal Transfer: {currentItem.accountNo}</span>
                                    </div>
                                );
                            }
                            const validation = validateAccount(selectedSbu, methodId, currentItem.accountNo, allowedAccounts);
                            if ((validation.isValid && !validation.isFuzzy) || currentItem.manuallyApproved) {
                                return (
                                    <div className="flex items-center gap-2 text-emerald-400 font-mono text-[11px] font-bold">
                                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
                                        <span>{currentItem.manuallyApproved ? "Manually Approved ✓" : `Verified Account: ${validation.account || currentItem.accountNo || "Match"}`}</span>
                                    </div>
                                );
                            } else {
                                // Mismatch or fuzzy match pending!
                                const extracted = currentItem.accountNo || "None";
                                const allowedList = validation.allowed || [];
                                const isFuzzy = currentItem.isFuzzyPending || (validation.isValid && validation.isFuzzy);
                                const similarity = currentItem.isFuzzyPending ? currentItem.fuzzySimilarity : (validation.similarity || 0);
                                const targetAcc = currentItem.isFuzzyPending ? currentItem.fuzzyAccount : (validation.bestMatch || allowedList[0] || "N/A");

                                return (
                                    <div className="flex flex-col items-center gap-3">
                                        <div className="flex flex-col gap-1">
                                            <span className="text-amber-400 font-mono text-[11px] font-bold animate-pulse uppercase tracking-wider">
                                                {isFuzzy ? "Close Match Found" : "Account Mismatch"}
                                            </span>
                                            <div className="text-[10px] text-white/70 space-y-1 font-mono mt-1 text-left bg-black/30 p-3 rounded-xl border border-white/5">
                                                <div><span className="text-white/40">Extracted from Slip:</span> <span className="text-rose-400 font-bold">"{extracted}"</span></div>
                                                <div><span className="text-white/40">Checking Against:</span> <span className="text-emerald-400 font-bold">"{targetAcc}"</span></div>
                                                {allowedList.length > 1 && (
                                                    <div><span className="text-white/40">Other Allowed:</span> <span className="text-neutral-300">[{allowedList.filter(a => a !== targetAcc).join(', ')}]</span></div>
                                                )}
                                                <div><span className="text-white/40">Similarity:</span> <span className={`${similarity >= 80 ? 'text-amber-400' : 'text-rose-400'} font-bold`}>{similarity}% match</span></div>
                                            </div>
                                        </div>
                                        <div className="flex gap-3 mt-1">
                                            <button
                                                onClick={() => {
                                                    if (currentItem.isFuzzyPending || (validation.isValid && validation.isFuzzy)) {
                                                        onApproveFuzzy(methodId, currentItem.slipId);
                                                    } else {
                                                        onApprove(methodId, currentItem.slipId);
                                                    }
                                                }}
                                                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                            >
                                                Accept Slip ✓
                                            </button>
                                            <button
                                                onClick={() => onDelete(currentIndex)}
                                                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                            >
                                                Reject & Delete ✕
                                            </button>
                                        </div>
                                    </div>
                                );
                            }
                        })()}
                    </div>
                )}

                {methodId?.toLowerCase().startsWith('cancel') && currentItem && (
                    <div className="mt-4 px-6 py-3 rounded-2xl bg-white/5 border border-white/10 flex items-center gap-6 pointer-events-auto text-amber-400 text-xs font-mono font-bold">
                        <span>Vehicle: {currentItem.vehicleNo || 'Missing'}</span>
                        <span>Invoice: {currentItem.referenceNo || 'Missing'}</span>
                    </div>
                )}

                <div className="mt-12 flex flex-col items-center gap-4">
                    <p className="text-[10px] font-black text-white/40 uppercase tracking-[0.4em]">Evidence Inspection Control</p>
                    <div className="flex gap-2">
                        {files.map((_, idx) => (
                            <button
                                key={idx}
                                onClick={() => setCurrentIndex(idx)}
                                className={`h-1.5 rounded-full transition-all duration-500 ${idx === currentIndex ? 'w-12 bg-blue-500' : 'w-2 bg-white/20'}`}
                            ></button>
                        ))}
                    </div>
                    <span className="text-white font-black text-lg mt-2 font-mono">{currentIndex + 1} / {files.length}</span>
                </div>
            </div>
        </AnimatePresence>
    );
};

const SlipPreviewModal = ({ isOpen, onClose, slip, selectedSbu, onApprove, onApproveFuzzy, onRejectFuzzy, onDelete, allowedAccounts }) => {
    if (!isOpen || !slip || !slip.url) return null;

    const slipUrl = slip.url.startsWith('http://localhost:8000')
        ? slip.url.replace('http://localhost:8000', '')
        : slip.url;

    const isPdf = slipUrl.toLowerCase().endsWith('.pdf') || slip.filename?.toLowerCase().endsWith('.pdf');

    return (
        <AnimatePresence>
            <div className="fixed inset-0 bg-black/90 backdrop-blur-xl z-[250] flex flex-col items-center justify-center p-8">
                {/* Close Button */}
                <button onClick={onClose} className="absolute top-8 right-8 text-white/50 hover:text-white transition-colors bg-white/10 p-3 rounded-2xl pointer-events-auto z-[260]">
                    <X size={24} />
                </button>

                <div className="text-center mb-6 z-[260] flex flex-col items-center">
                    <h3 className="text-white text-lg font-black uppercase tracking-widest">{slip.filename}</h3>
                    <p className="text-white/40 text-[9px] font-black uppercase tracking-wider mt-1">Category: {slip.payment_method} · Amount: LKR {slip.extracted_amount?.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                    {slip.payment_method?.toLowerCase() === 'cancel' && (
                        <div className="mt-2 px-4 py-1.5 rounded-xl bg-white/5 border border-white/10 flex items-center gap-4 text-[10px] font-mono font-bold text-amber-400">
                            <span>Vehicle: {slip.vehicle_no || 'Missing'}</span>
                            <span>Invoice: {slip.reference_no || 'Missing'}</span>
                        </div>
                    )}
                    {slip.account_no && slip.payment_method && (() => {
                        const normMethod = slip.payment_method.toLowerCase();
                        return (allowedAccounts[selectedSbu || 'harbour']?.[normMethod.startsWith('credit_') ? 'credit' : (normMethod.startsWith('cancel_') ? 'cancel' : normMethod)]) !== undefined;
                    })() && (
                            <div className="mt-2 px-4 py-1.5 rounded-xl bg-white/5 border border-white/10 flex flex-col items-center gap-2.5 text-center text-xs">
                                {(() => {
                                    const isTransfer = (slip.account_no.startsWith('To ') || slip.account_no.startsWith('From ')) || (slip.filename && slip.filename.includes('transfer_'));
                                    if (isTransfer) {
                                        return (
                                            <span className="text-emerald-400 font-mono text-[10px] font-bold">
                                                Internal Transfer: {slip.account_no} ✓
                                            </span>
                                        );
                                    }
                                    const validation = validateAccount(selectedSbu, slip.payment_method.toLowerCase(), slip.account_no, allowedAccounts);
                                    if ((validation.isValid && !validation.isFuzzy) || slip.manuallyApproved) {
                                        return (
                                            <span className="text-emerald-400 font-mono text-[10px] font-bold">
                                                {slip.manuallyApproved ? 'Manually Approved ✓' : `Verified Account: ${validation.account || slip.account_no} ✓`}
                                            </span>
                                        );
                                    } else {
                                        const extracted = slip.account_no || "None";
                                        const allowedList = validation.allowed || [];
                                        const isFuzzy = slip.isFuzzyPending || (validation.isValid && validation.isFuzzy);
                                        const similarity = slip.isFuzzyPending ? slip.fuzzySimilarity : (validation.similarity || 0);
                                        const targetAcc = slip.isFuzzyPending ? slip.fuzzyAccount : (validation.bestMatch || allowedList[0] || "N/A");

                                        return (
                                            <div className="flex flex-col items-center gap-3">
                                                <div className="flex flex-col gap-1">
                                                    <span className="text-amber-400 font-mono text-[10px] font-bold animate-pulse uppercase tracking-wider">
                                                        {isFuzzy ? "Close Match Found" : "Account Mismatch"}
                                                    </span>
                                                    <div className="text-[9px] text-white/70 space-y-1 font-mono mt-1 text-left bg-black/30 p-3 rounded-xl border border-white/5">
                                                        <div><span className="text-white/40">Extracted from Slip:</span> <span className="text-rose-400 font-bold">"{extracted}"</span></div>
                                                        <div><span className="text-white/40">Checking Against:</span> <span className="text-emerald-400 font-bold">"{targetAcc}"</span></div>
                                                        {allowedList.length > 1 && (
                                                            <div><span className="text-white/40">Other Allowed:</span> <span className="text-neutral-300">[{allowedList.filter(a => a !== targetAcc).join(', ')}]</span></div>
                                                        )}
                                                        <div><span className="text-white/40">Similarity:</span> <span className={`${similarity >= 80 ? 'text-amber-400' : 'text-rose-400'} font-bold`}>{similarity}% match</span></div>
                                                    </div>
                                                </div>
                                                <div className="flex gap-3 mt-1">
                                                    <button
                                                        onClick={() => {
                                                            if (slip.isFuzzyPending || (validation.isValid && validation.isFuzzy)) {
                                                                onApproveFuzzy(slip.payment_method, slip.slipId);
                                                            } else {
                                                                onApprove(slip.payment_method, slip.slipId);
                                                            }
                                                            onClose();
                                                        }}
                                                        className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                                    >
                                                        Accept Slip ✓
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            onDelete();
                                                            onClose();
                                                        }}
                                                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                                    >
                                                        Reject & Delete ✕
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    }
                                })()}
                            </div>
                        )}
                </div>

                <div className="relative w-[95vw] md:max-w-4xl h-[60vh] md:h-[75vh] flex items-center justify-center pointer-events-auto z-[260]">
                    <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="w-full h-full flex items-center justify-center"
                    >
                        {isPdf ? (
                            <object
                                data={slipUrl}
                                type="application/pdf"
                                className="w-full h-full rounded-2xl shadow-[0_0_100px_rgba(255,255,255,0.1)] bg-neutral-900 overflow-hidden border border-white/10"
                            >
                                <div className="flex flex-col items-center justify-center h-full space-y-4">
                                    <p className="text-white/70 font-mono text-sm tracking-widest uppercase">Preview Unavailable</p>
                                    <a href={slipUrl} target="_blank" rel="noreferrer" className="text-[#ee1c24] font-black uppercase tracking-widest text-xs hover:text-red-400 transition-colors pointer-events-auto underline">
                                        Download PDF Instead
                                    </a>
                                </div>
                            </object>
                        ) : (
                            <img
                                src={slipUrl}
                                alt={slip.filename}
                                className="max-w-full max-h-full object-contain rounded-2xl shadow-[0_0_100px_rgba(255,255,255,0.1)]"
                            />
                        )}
                    </motion.div>
                </div>
            </div>
        </AnimatePresence>
    );
};

const SalesSummaryReport = () => {
    const { user } = useContext(AuthContext);

    const getFilteredIssues = (session) => {
        if (!session) return [];
        return (session.issues || []).filter(issue => {
            if (session.sbu !== 'spareparts') return true;
            if (!user || hasFullAccess(user) || user === 'spareparts@demo') return true;
            const userBranch = user.split('@')[0].toLowerCase();
            const pm = (issue.payment_method || '').toLowerCase();
            const hasAnyBranchSignature = pm.includes('harbour') || pm.includes('central') || pm.includes('airport');
            if (!hasAnyBranchSignature) return true;
            if (userBranch === 'harbour') return pm.includes('harbour');
            if (userBranch === 'central') return pm.includes('central');
            if (userBranch === 'airport') return pm.includes('airport');
            return true;
        });
    };

    // Determine allowed SBUs based on user
    const getAllowedSbus = () => {
        if (!user || hasFullAccess(user)) return ['harbour', 'central', 'airport', 'spareparts'];
        if (user === 'spareparts@demo') return ['spareparts'];
        if (user === 'harbour@demo') return ['harbour', 'spareparts'];
        if (user === 'central@demo') return ['central', 'spareparts'];
        if (user === 'airport@demo') return ['airport'];
        return ['harbour', 'central', 'airport', 'spareparts'];
    };

    const isInvoiceEditable = (managerName) => {
        const activeSbu = selectedSession?.sbu || selectedSbu;
        if (activeSbu !== 'spareparts') return true;
        if (!user || hasFullAccess(user)) return true;

        if (!managerName) return true;
        const match = managerName.match(/\d+/);
        if (!match) return true;
        const num = parseInt(match[0], 10);

        if (user === 'harbour@demo' && num >= 1 && num <= 10) return true;
        if (user === 'central@demo' && num >= 11 && num <= 20) return true;
        if (user === 'spareparts@demo' && num >= 21 && num <= 30) return true;

        return false;
    };

    const filterSlipsByBranch = (slips) => {
        if (!slips) return [];
        const activeSbu = selectedSession?.sbu || selectedSbu;
        if (activeSbu !== 'spareparts') return slips;
        if (!user || hasFullAccess(user) || user === 'spareparts@demo') return slips;
        
        const userBranch = user.split('@')[0].toLowerCase();
        return slips.filter(slip => {
            const uploader = (slip.uploader_sbu || '').toLowerCase();
            if (uploader) {
                return uploader === userBranch || userBranch.includes(uploader) || uploader.includes(userBranch);
            }
            // fallback: check invoice manager
            const invId = slip.invoice_id || slip.reference_no;
            if (invId) {
                const breakdown = selectedSession?.breakdown || invoices || [];
                const matchingInv = breakdown.find(i => i.invoice_id === invId);
                if (matchingInv) {
                    return isInvoiceEditable(matchingInv.manager_name);
                }
            }
            return false;
        });
    };

    const allowedSbus = getAllowedSbus();
    const defaultSbu = allowedSbus.length > 0 ? allowedSbus[0] : 'harbour';

    const getYesterdayDateString = () => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };

    const [selectedDate, _setSelectedDate] = useState('');
    const [isAutoDateEnforced, setIsAutoDateEnforced] = useState(false);
    const [selectedSbu, _setSelectedSbu] = useState(defaultSbu);
    
    const salesAudit = useSalesAudit();
    const setSelectedDate = salesAudit.trackDateChange(_setSelectedDate);
    const setSelectedSbu = salesAudit.trackSbuChange(_setSelectedSbu);
    const [isLoading, setIsLoading] = useState(false);
    const [invoices, setInvoices] = useState([]);
    const [payments, setPayments] = useState({}); // { invoice_id: { cash: 0, card: 0, ... } }
    const [ocrTotals, setOcrTotals] = useState({ cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 });
    const [isOcrProcessing, setIsOcrProcessing] = useState({}); // { methodId: boolean }
    const [uploadedFiles, setUploadedFiles] = useState({}); // { methodId: [{ file, url }] }
    const [fileInputKey, setFileInputKey] = useState(0); // Key to force file input re-render
    const [error, setError] = useState(null);
    const [toasts, setToasts] = useState([]);
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [isLocked, setIsLocked] = useState(false);
    const [allowedAccounts, setAllowedAccounts] = useState({});
    const currentLoadedDateRef = useRef(null);
    const [demoSamples, setDemoSamples] = useState([]);
    const autoLoadedRef = useRef(false);

    // Fetch the authorized account numbers from the backend central config on mount
    useEffect(() => {
        fetch('/api/config/accounts')
            .then(r => r.json())
            .then(data => setAllowedAccounts(data))
            .catch(() => console.error('Failed to load allowed accounts config'));
    }, []);

    // Gallery State
    const [gallery, setGallery] = useState({ isOpen: false, methodId: null, index: 0 });
    const [bucketWarnings, setBucketWarnings] = useState({});
    const [isReportOpen, setIsReportOpen] = useState(false);

    // Ref for scrolling
    const auditPanelRef = useRef(null);
    const isInitialLoadDone = useRef(false);
    const autoSaveInitialRender = useRef(true);

    // Helper to check if a spareparts row is editable based on the user's role/login
    const isRowEditable = (inv) => {
        if (selectedSbu !== 'spareparts') return true;
        if (!user) return true;

        // admin and accountant can edit everything
        if (hasFullAccess(user)) return true;

        const managerMatch = inv?.manager_name?.match(/\d+/);
        if (!managerMatch) return false;
        const num = parseInt(managerMatch[0], 10);

        if (user === 'harbour@demo') {
            return num >= 1 && num <= 10;
        }
        if (user === 'central@demo') {
            return num >= 11 && num <= 20;
        }
        if (user === 'airport@demo') {
            return false;
        }
        if (user === 'spareparts@demo') {
            return num >= 21 && num <= 30;
        }
        return false;
    };

    // Reconciliation History State
    const [activeTab, setActiveTab] = useState(hasFullAccess(user) ? 'history' : 'reconciliation'); // 'reconciliation' or 'history'
    const [history, setHistory] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(false);
    const getFormattedDateString = (date) => {
        const d = new Date(date);
        let month = '' + (d.getMonth() + 1);
        let day = '' + d.getDate();
        if (month.length < 2) month = '0' + month;
        if (day.length < 2) day = '0' + day;
        return [d.getFullYear(), month, day].join('-');
    };


    // Auto-Set Audited Date on Mount
    const [cutoffTimeStr, setCutoffTimeStr] = useState('11:00');
    const [lateUploadModal, setLateUploadModal] = useState({
        isOpen: false,
        methodId: null,
        methodLabel: '',
        files: []
    });

    useEffect(() => {
        const fetchDateSetting = async () => {
            // The practice day comes from the server, so it is right in every time zone
            let openDay = getYesterdayDateString();
            try {
                const infoRes = await fetch('/api/demo/info');
                const info = infoRes.ok ? await infoRes.json() : null;
                if (info?.open_date) openDay = info.open_date;
                setDemoSamples(info?.samples || []);
            } catch {
                // keep yesterday's date
            }
            try {
                const settingsRes = await fetch('/api/system-settings');
                if (settingsRes.ok) {
                    const settingsData = await settingsRes.json();
                    if (settingsData.email_trigger_time) {
                        setCutoffTimeStr(settingsData.email_trigger_time);
                    }
                    if (settingsData.auto_set_yesterday_date !== false) {
                        setSelectedDate(openDay);
                        setIsAutoDateEnforced(true);
                    } else {
                        setIsAutoDateEnforced(false);
                        _setSelectedDate(openDay);
                    }
                } else {
                    // Fallback to true if API fails
                    setSelectedDate(openDay);
                    setIsAutoDateEnforced(true);
                }
            } catch (error) {
                console.error("Error fetching date setting:", error);
                // Fallback to true if API fails
                setSelectedDate(openDay);
                setIsAutoDateEnforced(true);
            }
        };
        fetchDateSetting();
    }, []);

    const [selectedSession, setSelectedSession] = useState(null);
    const [shareForm, setShareForm] = useState({ receiverDate: '', transfers: {} });
    const [isSharing, setIsSharing] = useState(false);
    const [previewSlip, setPreviewSlip] = useState(null);
    const [isSettlementLoading, setIsSettlementLoading] = useState(false);
    const [settlementFiles, setSettlementFiles] = useState({});

    const fetchHistory = async () => {
        setLoadingHistory(true);
        try {
            const response = await fetch('/api/v2/reconciliation/history?sbu=all');
            if (response.ok) {
                const data = await response.json();
                setHistory(data);
            }
        } catch (e) {
            console.error("Failed to fetch history:", e);
        } finally {
            setLoadingHistory(false);
        }
    };

    const _handleSettleIssue = async (date, issueId, resolutionAction, resolutionNote, files = []) => {
        setIsSettlementLoading(true);
        try {
            const formData = new FormData();
            formData.append('issue_id', issueId);
            formData.append('resolution_action', resolutionAction);
            formData.append('resolution_note', resolutionNote);

            if (files && files.length > 0) {
                Array.from(files).forEach(file => {
                    formData.append('files', file);
                });
            }

            const response = await fetch(`/api/v2/reconciliation/history/${date}/settle?sbu=${encodeURIComponent(selectedSession?.sbu || selectedSbu)}`, {
                method: 'POST',
                body: formData
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Settlement failed.');
            }

            const updatedSession = await response.json();
            setSelectedSession(updatedSession);

            // Check if the cancel slips uploaded for this resolved discrepancy are valid!
            if (resolutionAction === 'UPLOAD_SLIPS') {
                const isCancelCat = updatedSession.breakdown?.some(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0);
                if (isCancelCat) {
                    const cancelRowCount = (updatedSession.breakdown || []).filter(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0).length;
                    const cancelSlips = updatedSession.uploaded_slips?.filter(s => s.payment_method?.toUpperCase() === 'CANCEL') || [];
                    const formattedSlips = cancelSlips.map(s => ({
                        extractedAmount: s.extracted_amount,
                        vehicleNo: s.vehicle_no,
                        referenceNo: s.reference_no,
                        slipId: s.slip_id,
                        file: { name: s.filename }
                    }));
                    const validation = validateCancelSlips(formattedSlips, cancelRowCount);
                    if (!validation.isValid) {
                        showToast(`Cancellation Warning: ${validation.reason}`, 'error');
                    } else {
                        showToast(`Success: Discrepancy exception settled successfully!`, 'success');
                    }
                } else {
                    showToast(`Success: Discrepancy exception settled successfully!`, 'success');
                }
            } else {
                showToast(`Success: Discrepancy exception settled successfully!`, 'success');
            }

            setSettlementFiles(prev => {
                const updated = { ...prev };
                delete updated[issueId];
                return updated;
            });
            fetchHistory();
        } catch (err) {
            console.error("Discrepancy settlement error:", err);
            showToast(err.message || 'Failed to settle discrepancy issue.', 'error');
        } finally {
            setIsSettlementLoading(false);
        }
    };
    
    const handleSettleIssue = salesAudit.trackIssueSettlement(_handleSettleIssue);

    const handleShareSurplus = async (e) => {
        e.preventDefault();

        const transfers = Object.entries(shareForm.transfers)
            .filter(([_, amt]) => parseFloat(amt) > 0)
            .map(([method, amt]) => ({
                payment_method: method,
                amount: parseFloat(amt)
            }));

        if (transfers.length === 0) {
            showToast("Please enter an amount to transfer for at least one payment method.", "error");
            return;
        }

        setIsSharing(true);
        try {
            const response = await fetch(`/api/v2/reconciliation/history/${selectedSession.date}/share?sbu=${encodeURIComponent(selectedSession?.sbu || selectedSbu)}&username=${encodeURIComponent(user || '')}&auditor_id=${encodeURIComponent(selectedSession.auditor_id || '')}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    receiver_date: shareForm.receiverDate,
                    transfers: transfers
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Transfer failed.');
            }

            const data = await response.json();
            showToast(`Success: Transferred funds to ${shareForm.receiverDate}!`, 'success');
            if (data.receipt_url) {
                window.open(data.receipt_url, '_blank');
            }
            setSelectedSession(data.sender_session);
            setShareForm({ receiverDate: '', transfers: {} });
            fetchHistory();
        } catch (err) {
            console.error("Surplus sharing error:", err);
            showToast(err.message || 'Failed to transfer surplus.', 'error');
        } finally {
            setIsSharing(false);
        }
    };

    const handleDeleteHistorySlip = async (date, slipId) => {
        if (!window.confirm("Are you sure you want to delete this slip? This will recalculate the remaining variance and might revert the discrepancy status back to unresolved.")) {
            return;
        }

        // Find slip in current state to identify category
        const targetSlip = selectedSession?.uploaded_slips?.find(s => s.slip_id === slipId);
        const paymentMethod = targetSlip?.payment_method?.toLowerCase() || '';

        try {
            const response = await fetch(`/api/v2/reconciliation/history/${date}/slips/${slipId}?sbu=${encodeURIComponent(selectedSession?.sbu || selectedSbu)}`, {
                method: 'DELETE'
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Failed to delete slip.');
            }

            const updatedSession = await response.json();

            // Check if deleting the slip resolved the issue or the entire session
            const matchingIssue = updatedSession.issues?.find(i => i.payment_method.toLowerCase() === paymentMethod);
            if (updatedSession.status === 'SETTLED' || updatedSession.status === 'RECONCILED') {
                showToast('Success: Slip deleted. The entire session is now fully SETTLED.', 'success');
            } else if (matchingIssue && matchingIssue.status === 'RESOLVED') {
                showToast(`Success: Slip deleted. ${matchingIssue.payment_method} category is now fully RESOLVED!`, 'success');
            } else {
                showToast(`Success: Slip deleted successfully!`, 'success');
            }

            setSelectedSession(updatedSession);
            fetchHistory();
        } catch (err) {
            console.error("Slip deletion error:", err);
            showToast(err.message || 'Failed to delete slip.', 'error');
        }
    };

    useEffect(() => {
        if (activeTab === 'history') {
            fetchHistory();
        }
    }, [activeTab]);

    useEffect(() => {
        isInitialLoadDone.current = false;
    }, [selectedDate, selectedSbu]);



    useEffect(() => {
        if (isInitialLoadDone.current && selectedDate && selectedSbu && Object.keys(uploadedFiles).length > 0) {
            const serialized = {};
            Object.entries(uploadedFiles).forEach(([methodId, files]) => {
                serialized[methodId] = (files || []).map(f => ({
                    name: f.file?.name || f.name,
                    url: f.url,
                    extractedAmount: f.extractedAmount,
                    slipId: f.slipId,
                    isRejected: f.isRejected,
                    accountNo: f.accountNo,
                    vehicleNo: f.vehicleNo,
                    referenceNo: f.referenceNo,
                    isDelayed: f.isDelayed,
                    delayReason: f.delayReason
                }));
            });
            localStorage.setItem(
                `draft_files_${selectedDate}_${selectedSbu}`,
                JSON.stringify(serialized)
            );
        }
    }, [uploadedFiles, selectedDate, selectedSbu]);

    useEffect(() => {
        if (isInitialLoadDone.current && selectedDate && selectedSbu && Object.keys(ocrTotals).length > 0) {
            localStorage.setItem(
                `draft_ocr_${selectedDate}_${selectedSbu}`,
                JSON.stringify(ocrTotals)
            );
        }
    }, [ocrTotals, selectedDate, selectedSbu]);

    const showToast = (message, type = 'info') => {
        const id = Date.now() + Math.random().toString(36).substr(2, 9);
        setToasts(prev => [...prev, { id, message, type }]);
        setTimeout(() => {
            setToasts(prev => prev.filter(t => t.id !== id));
        }, 3500);
    };

    const closeToast = (id) => {
        setToasts(prev => prev.filter(t => t.id !== id));
    };

    const paymentMethods = [
        { id: 'cash', label: 'Cash' },
        { id: 'card', label: 'Card' },
        { id: 'amex', label: 'AMEX' },
        { id: 'credit', label: 'Credit' },
        { id: 'driver_commission', label: 'Driver Commission' },
        { id: 'cancel', label: 'Cancel' }
    ];

    const sbuOptions = [
        { value: 'harbour', label: 'Harbour' },
        { value: 'central', label: 'Central' },
        { value: 'airport', label: 'Airport' },
        { value: 'spareparts', label: 'Spareparts' }
    ];

    const handleLoadInvoices = async () => {
        setIsSubmitted(false); // Fix for audit/evidence panel remaining open on date/SBU change

        if (!selectedDate) {
            showToast('Operational Policy: Reconciliation date must be selected.', 'error');
            return;
        }

        // Check if there is an already committed reconciliation session for this date/SBU in the history database first!
        try {
            const histCheckRes = await fetch(`/api/v2/reconciliation/history/${selectedDate}?sbu=${encodeURIComponent(selectedSbu)}&username=${encodeURIComponent(user || '')}`);
            if (!histCheckRes.ok) {
                if (histCheckRes.status !== 404) {
                    showToast('Network Error: Failed to verify session history. Please try again.', 'error');
                    return; // Halt if it's a 500 error or network failure
                }
            } else {
                const committedSessionData = await histCheckRes.json();
                
                // If it is a draft, do not redirect. Let it load normally.
                if (committedSessionData.status === 'DRAFT' || committedSessionData.submission_status === 'PENDING') {
                    // Do nothing, let the draft restoration logic handle it below.
                } else {
                    let shouldRedirect = true;
                    if (selectedSbu === 'spareparts' && user) {
                        const userBranch = user.split('@')[0].toLowerCase();
                        const submittedBranches = committedSessionData.submitted_branches || [];
                        // Determine the effective branch for redirect check
                        let effectiveBranch = userBranch;
                        if (hasFullAccess(user)) {
                            // Admin/accountant: only redirect if ALL branches submitted
                            if (submittedBranches.length < 3) {
                                shouldRedirect = false;
                            }
                        } else if (!submittedBranches.includes(effectiveBranch)) {
                            // Any branch user: don't redirect if their branch hasn't committed yet
                            shouldRedirect = false;
                        }
                    }

                    if (shouldRedirect) {
                        showToast(`This session is already completed. If you need to make changes, please use the History tab.`, 'info');
                        setIsLocked(true); // Treat as locked since it's already committed
                        setActiveTab('history');
                        
                        // Fetch the surrounding history to populate the sidebar list
                        try {
                            setLoadingHistory(true);
                            const response = await fetch(`/api/v2/reconciliation/history?sbu=all`);
                            if (response.ok) {
                                const data = await response.json();
                                setHistory(data);
                            }
                        } catch (e) {
                            console.error("Failed fetching history list:", e);
                        } finally {
                            setLoadingHistory(false);
                        }

                        setSelectedSession(committedSessionData);
                        return; // Stop loading in main tab
                    }
                }
            }
        } catch (e) {
            console.error("Failed to check history:", e);
            showToast('Network Error: Failed to connect to history server. Please check your connection.', 'error');
            return; // Halt on hard network failures
        }

        // --- SAFE TO LOAD ---
        // Safely wipe the visual screen so the previous session's state does not bleed into the new session.
        setUploadedFiles({});
        setPayments({});
        setOcrTotals({ cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 });
        setInvoices([]);
        setIsLocked(false);
        // UI redirect logic removed per user request: "any time users can upload slips"
        
        setIsLoading(true);
        setError(null);

        try {
            const response = await fetch(
                `/api/invoices?date=${selectedDate}&sbu=${encodeURIComponent(selectedSbu)}`
            );
            if (!response.ok) {
                if (response.status === 404) {
                    showToast('System Notice: No transaction records found for the selected date.', 'error');
                    throw new Error('No invoices found for this date.');
                }
                showToast('The sales for this day did not load. Please try again.', 'error');
                throw new Error('Failed to fetch data from server.');
            }
            const data = await response.json();

            let fetchedInvoices = data.invoices || [];
            setInvoices(fetchedInvoices);
            currentLoadedDateRef.current = selectedDate;
            showToast(`Success: Loaded ${fetchedInvoices.length} invoices into breakdown.`, 'success');

            // Load draft payments from localStorage if available (used as fallback)
            const savedDraft = localStorage.getItem(`draft_payments_${selectedDate}_${selectedSbu}`);
            let draftParsed = null;
            if (savedDraft) {
                try {
                    draftParsed = JSON.parse(savedDraft);
                } catch (e) {
                    console.error("Failed to parse draft payments:", e);
                }
            }

            const initialPayments = {};
            fetchedInvoices.forEach(inv => {
                if (draftParsed && draftParsed[inv.invoice_id]) {
                    initialPayments[inv.invoice_id] = {
                        cash: draftParsed[inv.invoice_id].cash || 0,
                        card: draftParsed[inv.invoice_id].card || 0,
                        amex: draftParsed[inv.invoice_id].amex || 0,
                        credit: draftParsed[inv.invoice_id].credit || 0,
                        driver_commission: draftParsed[inv.invoice_id].driver_commission || 0,
                        cancel: draftParsed[inv.invoice_id].cancel || 0
                    };
                } else {
                    initialPayments[inv.invoice_id] = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 };
                }
            });

            Object.keys(initialPayments).forEach(invId => {
                if (draftParsed && draftParsed[invId]) {
                    initialPayments[invId] = { ...initialPayments[invId], ...draftParsed[invId] };
                }
            });

            if (draftParsed && Object.keys(draftParsed).length > 0) {
                showToast('Draft values restored from local storage.', 'info');
            }

            // Restore DRAFT evidence from backend
            try {
                const historyRes = await fetch(`/api/v2/reconciliation/history/${selectedDate}?sbu=${encodeURIComponent(selectedSbu)}&username=${encodeURIComponent(user || '')}`);
                if (historyRes.ok) {
                    const historyData = await historyRes.json();
                    const isDraftSession = historyData.status === 'DRAFT' || 
                        (selectedSbu === 'spareparts' && user && 
                         !(historyData.submitted_branches || []).includes(user.split('@')[0].toLowerCase()));
                    if (isDraftSession && historyData.sbu === selectedSbu) {
                        // Restore draft allocations
                        const draftPayments = {};
                        (historyData.breakdown || []).forEach(bInv => {
                            draftPayments[bInv.invoice_id] = {
                                cash: bInv.allocations?.cash || 0,
                                card: bInv.allocations?.card || 0,
                                amex: bInv.allocations?.amex || 0,
                                credit: bInv.allocations?.credit || 0,
                                driver_commission: bInv.allocations?.driver_commission || 0,
                                cancel: bInv.allocations?.cancel || 0
                            };
                        });
                        setPayments(prev => {
                            const merged = { ...prev };
                            Object.entries(draftPayments).forEach(([invId, allocs]) => {
                                if (selectedSbu === 'spareparts' && user) {
                                    const userBranch = user.split('@')[0].toLowerCase();
                                    const inv = fetchedInvoices.find(i => i.invoice_id === invId);
                                    const managerName = inv?.manager_name || '';
                                    let isOwnBranch = false;
                                    const match = managerName.match(/\d+/);
                                    if (match) {
                                        const num = parseInt(match[0], 10);
                                        if (userBranch === 'harbour' && num >= 1 && num <= 10) isOwnBranch = true;
                                        else if (userBranch === 'central' && num >= 11 && num <= 20) isOwnBranch = true;
                                        else if (userBranch === 'spareparts' && num >= 21 && num <= 30) isOwnBranch = true;
                                    }
                                    // For own-branch rows: only restore if local state is all-zero (prefer local edits).
                                    // For other-branch rows: always apply the server-merged value (non-zero takes priority).
                                    const isAllZero = allocs.cash === 0 && allocs.card === 0 && allocs.amex === 0 &&
                                                      allocs.credit === 0 && allocs.cancel === 0 && allocs.driver_commission === 0;
                                    if (isOwnBranch) {
                                        // Only restore own-branch row if nothing is in local state yet
                                        if (!prev[invId] || (prev[invId].cash === 0 && prev[invId].card === 0 && prev[invId].amex === 0 && prev[invId].credit === 0 && prev[invId].cancel === 0 && prev[invId].driver_commission === 0)) {
                                            merged[invId] = allocs;
                                        }
                                    } else {
                                        // For other branches: trust the server-merged value.
                                        // Only skip if the server is sending zeros AND we already have data.
                                        if (!isAllZero) {
                                            merged[invId] = allocs;
                                        } else if (!prev[invId]) {
                                            merged[invId] = allocs;
                                        }
                                    }
                                } else {
                                    if (!prev[invId] || (prev[invId].cash === 0 && prev[invId].card === 0 && prev[invId].amex === 0 && prev[invId].credit === 0 && prev[invId].cancel === 0 && prev[invId].driver_commission === 0)) {
                                        merged[invId] = allocs;
                                    }
                                }
                            });
                            return merged;
                        });

                        const draftFiles = {};
                        const draftTotals = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 };

                        (historyData.uploaded_slips || []).forEach(slip => {
                            if (selectedSbu === 'spareparts' && user) {
                                const userBranch = user.split('@')[0].toLowerCase();
                                const uploader = (slip.uploader_sbu || '').toLowerCase();
                                if (uploader && uploader !== userBranch && !userBranch.includes(uploader) && !uploader.includes(userBranch)) {
                                    return;
                                }
                            }
                            const method = slip.payment_method.toLowerCase();
                            if (!draftFiles[method]) draftFiles[method] = [];
                            draftFiles[method].push({
                                file: { name: slip.filename }, // mock file
                                url: slip.url,
                                extractedAmount: slip.extracted_amount,
                                slipId: slip.slip_id,
                                accountNo: slip.account_no,
                                vehicleNo: slip.vehicle_no,
                                referenceNo: slip.reference_no,
                                isDelayed: !!slip.is_delayed,
                                delayReason: slip.delay_reason || null
                            });

                            if (method === 'cancel') {
                                draftTotals[method] += (slip.extracted_amount / 2.0);
                            } else {
                                draftTotals[method] += slip.extracted_amount;
                            }
                        });
                        setUploadedFiles(draftFiles);
                        setOcrTotals(prev => ({ ...prev, ...draftTotals }));
                        showToast('Draft evidence restored from server.', 'success');
                    }
                }
            } catch (e) {
                // Ignore if no draft exists
            }

            // Merge initialPayments with any server-restored allocations (from history fetch above).
            // Server-fetched values for other branches must NOT be overwritten by the local initialPayments zeros.
            setPayments(prev => {
                const merged = { ...prev };
                Object.entries(initialPayments).forEach(([invId, allocs]) => {
                    if (!merged[invId]) {
                        // No server value exists — use initialPayments (local draft or zero)
                        merged[invId] = allocs;
                    } else {
                        // Server value already exists — only overwrite with initialPayments if it has actual local data
                        const localHasData = allocs.cash !== 0 || allocs.card !== 0 || allocs.amex !== 0 ||
                                            allocs.credit !== 0 || allocs.cancel !== 0 || allocs.driver_commission !== 0;
                        if (localHasData) {
                            merged[invId] = allocs;
                        }
                    }
                });
                return merged;
            });

                // Load draft uploaded files from localStorage if available
                const savedFiles = localStorage.getItem(`draft_files_${selectedDate}_${selectedSbu}`);
                if (savedFiles) {
                    try {
                        const filesParsed = JSON.parse(savedFiles);
                        const initialFiles = {};
                        Object.entries(filesParsed).forEach(([methodId, files]) => {
                            initialFiles[methodId] = (files || []).map(f => ({
                                file: { name: f.name },
                                url: f.url,
                                extractedAmount: f.extractedAmount,
                                slipId: f.slipId,
                                isRejected: f.isRejected,
                                accountNo: f.accountNo,
                                vehicleNo: f.vehicleNo,
                                referenceNo: f.referenceNo,
                                isDelayed: !!f.isDelayed,
                                delayReason: f.delayReason || null
                            }));
                        });
                        // Only overwrite if localStorage actually had files
                        if (Object.keys(initialFiles).length > 0) {
                            setUploadedFiles(initialFiles);
                        }
                    } catch (e) {
                        console.error("Failed to parse draft files:", e);
                    }
                }
                // Load draft OCR totals from localStorage if available
                const savedOcr = localStorage.getItem(`draft_ocr_${selectedDate}_${selectedSbu}`);
                if (savedOcr) {
                    try {
                        const initialOcr = JSON.parse(savedOcr);
                        // Only overwrite if localStorage actually had data
                        const hasData = initialOcr.cash !== 0 || initialOcr.card !== 0 || initialOcr.amex !== 0 ||
                                        initialOcr.credit !== 0 || initialOcr.driver_commission !== 0 || initialOcr.cancel !== 0;
                        if (hasData) {
                            setOcrTotals(initialOcr);
                        }
                    } catch (e) {
                        console.error("Failed to parse draft OCR:", e);
                    }
                }
        } catch (err) {
            setError(err.message);
            setInvoices([]);
        } finally {
            setIsLoading(false);
            isInitialLoadDone.current = true;
        }
    };

    // A branch user sees the practice day straight away, without pressing Load Data
    useEffect(() => {
        if (autoLoadedRef.current || !selectedDate || hasFullAccess(user)) return;
        autoLoadedRef.current = true;
        handleLoadInvoices();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedDate]);

    const practiceAmounts = Object.assign(
        {},
        ...demoSamples
            .filter(s => s.sbu === selectedSbu && s.date === selectedDate)
            .map(s => s.allocations || {})
    );
    const hasPracticeAmounts = invoices.some(inv => practiceAmounts[inv.invoice_id]);

    const fillPracticeAmounts = () => {
        const filled = { ...payments };
        invoices.forEach(inv => {
            if (practiceAmounts[inv.invoice_id] && isRowEditable(inv)) {
                filled[inv.invoice_id] = { ...practiceAmounts[inv.invoice_id] };
            }
        });
        setPayments(filled);
        localStorage.setItem(`draft_payments_${selectedDate}_${selectedSbu}`, JSON.stringify(filled));
        showToast('Amounts filled in. Now press Submit for Audit.', 'success');
    };

    const handlePaymentChange = (invoiceId, method, value) => {
        const inv = invoices.find(i => i.invoice_id === invoiceId);
        if (inv && !isRowEditable(inv)) return;

        const numValue = parseFloat(value) || 0;
        setPayments(prev => {
            const updated = {
                ...prev,
                [invoiceId]: {
                    ...prev[invoiceId],
                    [method]: numValue
                }
            };
            if (selectedDate && selectedSbu) {
                const draftKey = `draft_payments_${selectedDate}_${selectedSbu}`;
                localStorage.setItem(draftKey, JSON.stringify(updated));
            }
            return updated;
        });
    };

    const getRowTotal = (invoiceId) => {
        const p = payments[invoiceId] || {};
        return Object.entries(p).reduce((sum, [method, val]) => {
            return sum + val;
        }, 0);
    };

    const getColumnTotal = (method) => {
        if (method && method.startsWith('cancel_')) {
            const invoiceId = method.replace('cancel_', '');
            const inv = invoices.find(i => i.invoice_id === invoiceId);
            if (selectedSbu === 'spareparts' && inv && !isRowEditable(inv)) return 0;
            return parseFloat(payments[invoiceId]?.cancel) || 0;
        }
        return invoices.reduce((sum, inv) => {
            if (selectedSbu === 'spareparts' && !isRowEditable(inv)) return sum;
            return sum + (payments[inv.invoice_id]?.[method] || 0);
        }, 0);
    };

    const getOcrTotalForMethod = (methodId) => {
        if (methodId === 'cancel') {
            return Object.keys(uploadedFiles)
                .filter(k => k.startsWith('cancel_'))
                .reduce((sum, k) => {
                    const files = uploadedFiles[k] || [];
                    const validation = validateCancelSlips(files, 1);
                    if (validation.isValid && files.length > 0) {
                        return sum + (files.reduce((s, f) => s + (parseFloat(f.extractedAmount) || 0), 0) / 2.0);
                    }
                    return sum;
                }, 0);
        }
        return ocrTotals[methodId] || 0;
    };

    const getUploadedFilesForMethod = (methodId) => {
        if (methodId === 'cancel') {
            return Object.keys(uploadedFiles)
                .filter(k => k.startsWith('cancel_'))
                .reduce((allFiles, k) => [...allFiles, ...(uploadedFiles[k] || [])], []);
        }
        return uploadedFiles[methodId] || [];
    };

    const isPastUploadDeadline = (reconciliationDateStr) => {
        if (!reconciliationDateStr) return false;
        const parts = String(reconciliationDateStr).split('-').map(Number);
        if (parts.length !== 3 || parts.some(isNaN)) return false;
        const [timeH, timeM] = String(cutoffTimeStr || '11:00').split(':').map(Number);
        const deadline = new Date(
            parts[0],
            parts[1] - 1,
            parts[2] + 1,
            isNaN(timeH) ? 11 : timeH,
            isNaN(timeM) ? 0 : timeM,
            0,
            0
        );
        return new Date() > deadline;
    };

    const handleSelectFilesForUpload = (methodId, methodLabel, fileList) => {
        if (!fileList || !fileList.length) return;
        const filesArr = Array.from(fileList);

        if (methodId.startsWith('cancel_')) {
            const currentFilesCount = (uploadedFiles[methodId] || []).length;
            if (currentFilesCount + filesArr.length > 2) {
                showToast(`Cannot upload more than 2 documents for this cancellation. Currently has ${currentFilesCount} file(s).`, 'error');
                return;
            }
        }

        if (isPastUploadDeadline(selectedDate)) {
            setLateUploadModal({
                isOpen: true,
                methodId,
                methodLabel,
                files: filesArr
            });
        } else {
            handleFileUpload(methodId, filesArr, null);
        }
    };

    const handleFileUpload = async (methodId, files, delayReasonsMap = null) => {
        if (!files.length) return;

        if (methodId.startsWith('cancel_')) {
            const currentFilesCount = (uploadedFiles[methodId] || []).length;
            if (currentFilesCount + files.length > 2) {
                showToast(`Cannot upload more than 2 documents for this cancellation. Currently has ${currentFilesCount} file(s).`, 'error');
                return;
            }
        }

        setIsOcrProcessing(prev => ({ ...prev, [methodId]: true }));

        const newFiles = Array.from(files).map(file => ({
            file,
            url: URL.createObjectURL(file)
        }));

        setUploadedFiles(prev => ({
            ...prev,
            [methodId]: [...(prev[methodId] || []), ...newFiles]
        }));

        setBucketWarnings(prev => ({ ...prev, [methodId]: null }));

        try {
            // Compress images & upload one file per request so payloads stay well under Vercel 4.5 MB cap
            const existingHashes = Object.values(uploadedFiles)
                .flat()
                .map(f => f.fileHash)
                .filter(h => h);
            const mergedResults = [];
            let runningOcrTotal = ocrTotals[methodId] || 0;
            let lastResponseData = { results: [], new_ocr_total: runningOcrTotal, is_match: true, validation_message: null };
            for (const rawFile of Array.from(files)) {
                const fileToSend = await compressSlipForUpload(rawFile);
                const formData = new FormData();
                formData.append('files', fileToSend);
                formData.append('existing_hashes', JSON.stringify(existingHashes));
                formData.append('expected_total', getColumnTotal(methodId));
                formData.append('current_ocr_total', runningOcrTotal);
                formData.append('payment_method', methodId);
                formData.append('session_date', selectedDate || '');
                formData.append('sbu', selectedSbu || '');
                if (user) {
                    formData.append('uploader_branch', user.split('@')[0].toLowerCase());
                }
                if (delayReasonsMap && Object.keys(delayReasonsMap).length > 0) {
                    formData.append('delay_reasons', JSON.stringify(delayReasonsMap));
                }
                const response = await fetch('/api/ocr/extract-bulk', {
                    method: 'POST',
                    body: formData,
                });
                if (!response.ok) {
                    throw new Error('Network response was not ok');
                }
                const partData = await response.json();
                lastResponseData = partData;
                for (const r of (partData.results || [])) {
                    mergedResults.push(r);
                    if (r.extracted_data?.file_hash) existingHashes.push(r.extracted_data.file_hash);
                }
                if (typeof partData.new_ocr_total === 'number') runningOcrTotal = partData.new_ocr_total;
            }
            const data = { ...lastResponseData, results: mergedResults, new_ocr_total: runningOcrTotal };

            // Calculate accepted slips total and find which ones should be rejected
            let addedOcrTotal = 0;
            const rejectedFilenames = new Set();

            (data.results || []).forEach(res => {
                if (!res.success) {
                    rejectedFilenames.add(res.filename);
                    showToast(`Rejected: ${res.filename} - ${res.message || 'Duplicate or invalid slip.'}`, 'error');
                } else if (res.extracted_data?.amount != null) {
                    const validation = validateAccount(selectedSbu, methodId, res.extracted_data.account_no, allowedAccounts);
                    if (!validation.isValid) {
                        rejectedFilenames.add(res.filename);
                        // Trigger immediate backend deletion to keep storage clean
                        if (res.extracted_data.slip_id) {
                            fetch('/api/ocr/delete-slip', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ slip_id: res.extracted_data.slip_id })
                            }).catch(err => console.error("Error auto-deleting rejected slip:", err));
                        }
                    } else if (!validation.isFuzzy) {
                        // Only add exact matches to OCR totals automatically
                        const amt = res.extracted_data.amount;
                        const amtNum = typeof amt === 'string' ? parseFloat(amt.replace(/,/g, '')) : parseFloat(amt);
                        if (!isNaN(amtNum)) {
                            addedOcrTotal += amtNum;
                        }
                    }
                }
            });

            // Map the individual extracted amounts back to our uploaded files array so we can subtract later if the user deletes a slip
            setUploadedFiles(prev => {
                const current = prev[methodId] || [];
                const updatedFiles = current.map(f => {
                    if (f.extractedAmount !== undefined) return f;

                    const res = (data.results || []).find(r => r.filename === f.file.name);
                    if (!res || !res.success || rejectedFilenames.has(f.file.name)) {
                        return { ...f, isRejected: true };
                    }

                    const validation = validateAccount(selectedSbu, methodId, res.extracted_data?.account_no, allowedAccounts);
                    const isMismatch = !validation.isValid;
                    const isFuzzyPending = validation.isValid && validation.isFuzzy;

                    const amt = res.extracted_data?.amount;
                    const amtNum = typeof amt === 'string' ? parseFloat(amt.replace(/,/g, '')) : parseFloat(amt);

                    let vehicleNo = res.extracted_data?.vehicle_no;
                    if (!vehicleNo && res.extracted_data?.description) {
                        const desc = res.extracted_data.description;
                        const pattern = /\b([a-zA-Z]{1,3}[-–\s]*[a-zA-Z]{1,3}[-–\s]*\d{4})\b|\b([a-zA-Z]{1,3}[-–\s]*\d{4})\b|\b(\d{2,3}[-–\s]*\d{4})\b/i;
                        const match = desc.match(pattern);
                        if (match) {
                            vehicleNo = match[0].trim();
                        }
                    }

                    return {
                        ...f,
                        extractedAmount: isNaN(amtNum) ? 0 : amtNum,
                        slipId: res.extracted_data?.slip_id,
                        url: res.url || f.url,
                        isRejected: false,
                        isAccountMismatch: isMismatch || isFuzzyPending,
                        isFuzzyPending: isFuzzyPending,
                        fuzzyAccount: validation.account,
                        fuzzySimilarity: validation.similarity,
                        accountNo: res.extracted_data?.account_no,
                        vehicleNo: vehicleNo,
                        referenceNo: res.extracted_data?.reference_no,
                        fileHash: res.extracted_data?.file_hash,
                        date: res.extracted_data?.date,
                        isDelayed: !!(delayReasonsMap && delayReasonsMap[f.file.name]) || !!res.extracted_data?.is_delayed,
                        delayReason: (delayReasonsMap && delayReasonsMap[f.file.name]) || res.extracted_data?.delay_reason || null
                    };
                }).filter(f => !f.isRejected); // Completely filter out any rejected/duplicate/invalid slips

                return {
                    ...prev,
                    [methodId]: updatedFiles
                };
            });

            // Update the React state with the calculated OCR total (previous total + accepted slips total)
            setOcrTotals(prev => ({
                ...prev,
                [methodId]: (prev[methodId] || 0) + addedOcrTotal
            }));

            // Display warnings/notifications for any rejected duplicate or failed slips
            const failedResults = (data.results || []).filter(r => !r.success);
            const successfulResults = (data.results || []).filter(r => r.success);

            if (failedResults.length > 0) {
                failedResults.forEach(r => {
                    if (r.error === "DUPLICATE_SLIP") {
                        showToast(`Rejected: ${r.filename} is a duplicate slip!`, 'error');
                    } else if (r.error === "CREDIT_SEAL_OR_SIGNATURE_MISSING") {
                        showToast(`Rejected (${r.filename}): ${r.message}`, 'error');
                    } else if (r.error === "HANDWRITTEN_DATA_REJECTED") {
                        showToast(`${r.filename} rejected — ${r.message} The slip has been sent to the auditor for review.`, 'error');
                    } else if (r.error === "DIGITALLY_MANIPULATED_REJECTED") {
                        showToast(`${r.filename} FRAUD ALERT — ${r.message}`, 'error');
                    } else {
                        showToast(`Error processing ${r.filename}: ${r.message || r.error || 'Invalid slip.'}`, 'error');
                    }
                });
            }


            // Check for any account number mismatches or fuzzy matches and alert the user
            successfulResults.forEach(r => {
                if (r.success && r.extracted_data) {
                    const validation = validateAccount(selectedSbu, methodId, r.extracted_data.account_no, allowedAccounts);
                    if (!validation.isValid) {
                        showToast(`Rejected: ${r.filename} account mismatch (${validation.similarity}% match).`, 'error');
                    } else if (validation.isFuzzy) {
                        showToast(`Close Match: ${r.filename} needs approval (${validation.similarity}% match).`, 'warning');
                    }
                }
            });

            let finalFilesRef = null;
            if (methodId.startsWith('cancel_')) {
                setUploadedFiles(prev => {
                    const finalFiles = prev[methodId] || [];
                    finalFilesRef = prev;
                    const validation = validateCancelSlips(finalFiles, 1);
                    if (!validation.isValid && finalFiles.length === 2) {
                        showToast(`Cancellation Error: ${validation.reason}`, 'error');
                    }
                    return prev;
                });
            } else {
                setUploadedFiles(prev => {
                    finalFilesRef = prev;
                    return prev;
                });
            }

            if (finalFilesRef) {
                saveSessionToBackend(true, null, finalFilesRef).catch(e => console.error("Auto-save draft failed", e));
            }

            const acceptedSlipsCount = successfulResults.filter(r => !rejectedFilenames.has(r.filename)).length;
            if (acceptedSlipsCount > 0) {
                showToast(`Information extraction complete. Processed ${acceptedSlipsCount} evidence slips.`, 'success');
            }
        } catch (error) {
            console.error("OCR API error:", error);
            showToast('Document analysis failed. Check network connection and API key.', 'error');
        } finally {
            setIsOcrProcessing(prev => ({ ...prev, [methodId]: false }));
            // Reset file input to allow selecting the same file again
            setFileInputKey(prev => prev + 1);
        }
    };

    const handleDeleteFile = async (methodId, index) => {
        if (!window.confirm("Are you sure you want to remove this evidence slip?")) return;

        const closureFiles = uploadedFiles[methodId] || [];
        const fileToDeleteRef = closureFiles[index];
        const hashToDelete = fileToDeleteRef ? fileToDeleteRef.slipId : null;

        // Safely extract the amount prior to modifying the list
        const amountToSubtract = fileToDeleteRef && fileToDeleteRef.extractedAmount ? fileToDeleteRef.extractedAmount : 0;
        const wasMismatched = fileToDeleteRef && fileToDeleteRef.isAccountMismatch;

        // 1. Maintain uploaded files purity
        let finalUploadedFiles = null;
        setUploadedFiles(prev => {
            const currentFiles = prev[methodId] || [];
            const updatedFiles = currentFiles.filter((_, i) => i !== index);
            finalUploadedFiles = { ...prev, [methodId]: updatedFiles };
            return finalUploadedFiles;
        });
        
        if (finalUploadedFiles) {
            saveSessionToBackend(true, null, finalUploadedFiles).catch(e => console.error("Auto-save draft failed", e));
        }

        // 2. Safely decrement the isolated OCR totals state independently
        if (amountToSubtract > 0 && !wasMismatched) {
            setOcrTotals(ocrPrev => ({
                ...ocrPrev,
                [methodId]: Math.max(0, (ocrPrev[methodId] || 0) - amountToSubtract)
            }));
        }

        // 3. Manually adjust the gallery index purely from external state limits
        setGallery(g => {
            const updatedLen = Math.max(0, closureFiles.length - 1);
            if (updatedLen === 0) {
                return { isOpen: false, methodId: null, index: 0 };
            } else if (g.index >= updatedLen) {
                return { ...g, index: updatedLen - 1 };
            }
            return g;
        });
        // Pass the UUID to the backend to physically wipe the specific slip from memory and disk storage!
        if (hashToDelete) {
            try {
                await fetch('/api/ocr/delete-slip', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ slip_id: hashToDelete })
                });
            } catch (e) {
                console.error("Failed to delete slip from backend", e);
            }
        }

        // Contextual User Feedback based on what was deleted
        showToast("Slip removed successfully.", "success");
    };

    const handleApproveSlip = (methodId, slipId) => {
        setUploadedFiles(prev => {
            const current = prev[methodId] || [];
            const updated = current.map(f => {
                if (f.slipId === slipId) {
                    if (f.isAccountMismatch) {
                        const amt = f.extractedAmount || 0;
                        setOcrTotals(ocrPrev => ({
                            ...ocrPrev,
                            [methodId]: (ocrPrev[methodId] || 0) + amt
                        }));
                    }
                    return { ...f, isAccountMismatch: false, isFuzzyPending: false, manuallyApproved: true };
                }
                return f;
            });
            return { ...prev, [methodId]: updated };
        });
        setUploadedFiles(prev => {
            saveSessionToBackend(true, null, prev).catch(e => console.error(e));
            return prev;
        });
        showToast("Slip manually approved.", "success");
    };

    const handleApproveFuzzyMatch = (methodId, slipId) => {
        setUploadedFiles(prev => {
            const current = prev[methodId] || [];
            const updated = current.map(f => {
                if (f.slipId === slipId) {
                    if (f.isAccountMismatch) {
                        const amt = f.extractedAmount || 0;
                        setOcrTotals(ocrPrev => ({
                            ...ocrPrev,
                            [methodId]: (ocrPrev[methodId] || 0) + amt
                        }));
                    }
                    return { ...f, isAccountMismatch: false, isFuzzyPending: false, manuallyApproved: true };
                }
                return f;
            });
            return { ...prev, [methodId]: updated };
        });
        setUploadedFiles(prev => {
            saveSessionToBackend(true, null, prev).catch(e => console.error(e));
            return prev;
        });
        showToast("Fuzzy match accepted.", "success");
    };

    const handleDeleteSlipByObject = async (slip) => {
        if (!slip) return;
        const methodId = slip.payment_method?.toLowerCase() || slip.paymentMethod?.toLowerCase();
        if (!methodId) return;
        const files = uploadedFiles[methodId] || [];
        const index = files.findIndex(f => f.slipId === slip.slipId);
        if (index >= 0) {
            await handleDeleteFile(methodId, index);
        }
    };

    const handleRejectFuzzyMatch = (methodId, slipId) => {
        setUploadedFiles(prev => {
            const current = prev[methodId] || [];
            const updated = current.map(f => {
                if (f.slipId === slipId) {
                    return { ...f, isFuzzyPending: false, isAccountMismatch: true };
                }
                return f;
            });
            return { ...prev, [methodId]: updated };
        });
        setUploadedFiles(prev => {
            saveSessionToBackend(true, null, prev).catch(e => console.error(e));
            return prev;
        });
        showToast("Fuzzy match rejected. Slip marked as mismatched.", "info");
    };

    const handleClearEntries = async () => {
        if (window.confirm('Are you sure you want to clear all manual entries and uploaded files for this date?')) {
            setPayments({});
            setOcrTotals({ cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 });
            setUploadedFiles({});
            setIsSubmitted(false);

            if (selectedDate && selectedSbu) {
                localStorage.removeItem(`draft_payments_${selectedDate}_${selectedSbu}`);
            }

            try {
                await fetch('/api/ocr/reset', { method: 'POST' });
                // We also need to auto-save the empty draft to backend
                await saveSessionToBackend(true, {}, {});
            } catch (e) {
                console.error("Failed to clear backend database", e);
            }
        }
    };

    const saveSessionToBackend = async (isDraft = false, currentPayments = null, currentUploadedFiles = null) => {
        const activePayments = currentPayments || payments;
        const activeFiles = currentUploadedFiles || uploadedFiles;

        // Compile allocations payload
        const breakdownPayload = invoices.map(inv => ({
            invoice_id: inv.invoice_id,
            customer: inv.customer || "CASH CUSTOMER",
            total_amount: inv.total_amount,
            manager_name: inv.manager_name || null,
            allocations: {
                cash: parseFloat(activePayments[inv.invoice_id]?.cash) || 0,
                card: parseFloat(activePayments[inv.invoice_id]?.card) || 0,
                amex: parseFloat(activePayments[inv.invoice_id]?.amex) || 0,
                credit: parseFloat(activePayments[inv.invoice_id]?.credit) || 0,
                driver_commission: parseFloat(activePayments[inv.invoice_id]?.driver_commission) || 0,
                cancel: parseFloat(activePayments[inv.invoice_id]?.cancel) || 0
            }
        }));

        // Compile uploaded slips payload
        const slipsPayload = [];
        Object.entries(activeFiles).forEach(([method, files]) => {
            const normalizedMethod = method.startsWith('credit_') ? 'credit' : (method.startsWith('cancel_') ? 'cancel' : method);
            const invoiceId = method.includes('_') ? method.split('_')[1] : null;
            (files || []).forEach(f => {
                slipsPayload.push({
                    slip_id: f.slipId || f.file.name + "_" + Date.now(),
                    filename: f.file.name,
                    payment_method: normalizedMethod,
                    extracted_amount: parseFloat(f.extractedAmount) || 0,
                    uploaded_at: new Date().toISOString(),
                    url: f.url,
                    account_no: f.accountNo,
                    vehicle_no: f.vehicleNo,
                    reference_no: f.referenceNo || invoiceId,
                    file_hash: f.fileHash,
                    invoice_id: invoiceId,
                    uploader_sbu: f.uploader_sbu || (user ? user.split('@')[0] : null),
                    date: f.date,
                    is_delayed: !!f.isDelayed,
                    delay_reason: f.delayReason || null
                });
            });
        });

        const response = await fetch(`/api/v2/reconciliation/commit`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                date: selectedDate,
                breakdown: breakdownPayload,
                uploaded_slips: slipsPayload,
                sbu: selectedSbu,
                auditor_id: user,
                is_draft: isDraft,
                submission_status: isDraft ? 'PENDING' : 'SUBMITTED',
                is_history_edit: false
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.detail || 'Reconciliation commitment failed.');
        }

        return await response.json();
    };

    // Auto-save effect for table cells (payments)
    useEffect(() => {
        if (autoSaveInitialRender.current) {
            autoSaveInitialRender.current = false;
            return;
        }

        // Only auto-save if we have invoices loaded, a date is selected, we're not currently submitting, and the date matches the loaded data
        if (invoices.length > 0 && !isLocked && !isSubmitted && selectedDate && selectedSbu && selectedDate === currentLoadedDateRef.current) {
            const timer = setTimeout(() => {
                saveSessionToBackend(true).catch(e => console.error("Auto-save draft failed", e));
            }, 1500); // 1.5 second debounce

            return () => clearTimeout(timer);
        }
    }, [payments, invoices, isLocked, isSubmitted, selectedDate, selectedSbu]);

    const handleSubmitForAudit = async () => {
        const editableInvoices = invoices.filter(inv => isRowEditable(inv));
        const totalExpected = editableInvoices.reduce((sum, inv) => sum + inv.total_amount, 0);
        const totalEntered = editableInvoices.reduce((sum, inv) => sum + getRowTotal(inv.invoice_id), 0);

        if (totalEntered === 0) {
            showToast('Operational Error: Cannot commit empty transaction records.', 'error');
            return;
        }

        if (totalEntered !== totalExpected) {
            showToast(`Reconciliation Failure: Total Entered (${totalEntered.toLocaleString()}) does not match Expected Daily Revenue (${totalExpected.toLocaleString()}). Check manual entries.`, 'error');
            return;
        }

        try {
            await saveSessionToBackend(true);
            showToast('Table Draft Saved Permanently. Proceeding to Bank Receipt Audit.', 'success');
        } catch (err) {
            console.error("Draft save error:", err);
            showToast(err.message || 'Failed to save draft table data.', 'error');
            return;
        }

        setIsSubmitted(true);

        // Auto-scroll after a tiny delay to ensure the DOM is rendered
        setTimeout(() => {
            auditPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
    };

    const handleFinalCommit = async (isDraft = false) => {
        try {
            const committedSession = await saveSessionToBackend(isDraft);

            // Clear drafts from localStorage on successful commit
            localStorage.removeItem(`draft_payments_${selectedDate}_${selectedSbu}`);
            localStorage.removeItem(`draft_files_${selectedDate}_${selectedSbu}`);
            localStorage.removeItem(`draft_ocr_${selectedDate}_${selectedSbu}`);

            if (committedSession.status === 'DISCREPANCY') {
                showToast(`System Notice: Discrepancy logged. Resolving actions needed in history tab.`, 'error');
            } else {
                showToast(`Reconciliation complete! Redirecting to History.`, 'success');
            }

            fetchHistory();
            
            // Automatically switch to history tab
            setActiveTab('history');

        } catch (err) {
            console.error("Reconciliation commitment error:", err);
            if (err.message && err.message.includes('LOCKED')) {
                const rejectedFileNames = Object.values(uploadedFiles).flat().map(f => f.file?.name).filter(Boolean);
                alert(`Deadline passed. You cannot upload here anymore.\n\nRejected Files:\n${rejectedFileNames.join('\n')}\n\nPlease move to the History tab to update the table and upload documents.`);
                setActiveTab('history');
                return;
            }
            showToast(err.message || 'Failed to commit reconciliation history.', 'error');
        }
    };


    const generateReport = () => {
        const ledgerTotals = {};
        const ocrTotalsMap = {};
        let totalExpected = 0;
        let totalVerified = 0;
        const discrepancies = [];

        paymentMethods.forEach(m => {
            if (m.id === 'cancel') {
                const cancelInvoices = invoices.filter(inv => (parseFloat(payments[inv.invoice_id]?.cancel) || 0) > 0);
                let ledgerSum = 0;
                let ocrSum = 0;
                cancelInvoices.forEach(inv => {
                    const ledger = parseFloat(payments[inv.invoice_id]?.cancel) || 0;
                    const files = uploadedFiles[`cancel_${inv.invoice_id}`] || [];
                    const validation = validateCancelSlips(files, 1);

                    let docAmt = 0;
                    if (validation.isValid && files.length > 0) {
                        docAmt = files.reduce((sum, f) => sum + (parseFloat(f.extractedAmount) || 0), 0) / 2.0;
                    }

                    ledgerSum += ledger;
                    ocrSum += docAmt;

                    if (ledger > 0 && files.length === 0) {
                        discrepancies.push({
                            title: `Missing Evidence: Cancel (${inv.invoice_id})`,
                            message: `We expected LKR ${ledger.toLocaleString()} for Invoice ${inv.invoice_id} cancellation but no documents were found.`
                        });
                    } else if (ledger > 0 && !validation.isValid) {
                        discrepancies.push({
                            title: `Validation Failure: Cancel (${inv.invoice_id})`,
                            message: `The evidence documents for Invoice ${inv.invoice_id} cancellation are invalid: ${validation.reason}.`
                        });
                    } else if (ledger > 0 && validation.isValid && docAmt !== ledger) {
                        const diff = Math.abs(docAmt - ledger);
                        const type = docAmt > ledger ? 'surplus' : 'shortfall';
                        discrepancies.push({
                            title: `Amount Difference: Cancel (${inv.invoice_id})`,
                            message: `The uploaded slips for Invoice ${inv.invoice_id} cancellation show LKR ${docAmt.toLocaleString()}, while the ledger shows LKR ${ledger.toLocaleString()}. There is a ${type} of LKR ${diff.toLocaleString()}.`
                        });
                    }
                });

                ledgerTotals[m.id] = ledgerSum;
                ocrTotalsMap[m.id] = ocrSum;
                totalExpected += ledgerSum;
                totalVerified += ocrSum;
            } else {
                const ledger = getColumnTotal(m.id);
                const ocr = ocrTotals[m.id] || 0;

                ledgerTotals[m.id] = ledger;
                ocrTotalsMap[m.id] = ocr;

                totalExpected += ledger;
                totalVerified += ocr;

                if (ledger > 0 && ocr === 0) {
                    discrepancies.push({
                        title: `Missing Bank Records: ${m.label}`,
                        message: `We expected LKR ${ledger.toLocaleString()} but no records were found in the bank slips.`
                    });
                } else if (ledger > 0 && ocr > 0 && ocr !== ledger) {
                    const diff = Math.abs(ocr - ledger);
                    const type = ocr > ledger ? 'surplus' : 'shortfall';
                    discrepancies.push({
                        title: `${m.label} Amount Difference`,
                        message: `The bank slips show LKR ${ocr.toLocaleString()}, while the ledger shows LKR ${ledger.toLocaleString()}. There is a ${type} of LKR ${diff.toLocaleString()}.`
                    });
                }
            }
        });

        // Generate Transaction Breakdown
        const transactionBreakdown = invoices.map(inv => {
            const rowTotals = {};
            paymentMethods.forEach(m => {
                rowTotals[m.id] = payments[inv.invoice_id]?.[m.id] || 0;
            });
            return {
                ...inv,
                methodTotals: rowTotals,
                isReconciled: Object.values(rowTotals).some(v => v > 0) // Basic flag for the breakdown table
            };
        });

        return {
            paymentMethods,
            ledgerTotals,
            ocrTotals: ocrTotalsMap,
            totalExpected,
            totalVerified,
            netVariance: totalVerified - totalExpected,
            discrepancies,
            transactionBreakdown,
            auditMetadata: {
                generateDate: new Date().toISOString(),
                selectedDate: selectedDate,
                selectedSbu: selectedSbu,
                user: user, // Added to identify branch jurisdiction
                stationId: 'STATION-082' // Mock station ID
            }
        };
    };

    return (
        <div className="py-6 px-4 md:px-6 lg:px-8 max-w-[1440px] mx-auto relative w-full">
            {/* Header */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between mb-6 gap-4">
                <div>
                    <div className="flex items-center gap-3">
                        <h2 className="text-xl md:text-2xl font-extrabold text-slate-900 tracking-tight leading-none">
                            Sales Summary Report
                        </h2>
                    </div>
                    <p className="text-xs font-medium text-slate-500 mt-1.5">
                        Daily Transaction Audit &amp; Payment Reconciliation
                    </p>
                </div>

                {activeTab === 'reconciliation' && (
                    <div className="flex flex-col sm:flex-row items-center gap-2.5 bg-white p-2 rounded-xl shadow-sm border border-slate-200/90 shrink-0 w-full lg:w-auto">
                        <div className="px-3 py-1 flex items-center justify-between w-full sm:w-auto gap-3 border-b sm:border-b-0 sm:border-r border-slate-100 pb-2 sm:pb-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Audit Date</span>
                            {isAutoDateEnforced ? (
                                <span className="bg-slate-100 px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold text-slate-500 cursor-not-allowed tabular-nums">
                                    {selectedDate || "LOCKED"}
                                </span>
                            ) : (
                                <input
                                    type="date"
                                    value={selectedDate}
                                    onChange={(e) => setSelectedDate(e.target.value)}
                                    className="bg-transparent border-none focus:ring-0 text-xs font-semibold tabular-nums text-slate-800 outline-none cursor-pointer"
                                />
                            )}
                        </div>
                        <div className="px-3 py-1 flex items-center justify-between w-full sm:w-auto gap-3 border-b sm:border-b-0 sm:border-r border-slate-100 pb-2 sm:pb-1">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Branch / SBU</span>
                            <select
                                value={selectedSbu}
                                onChange={(e) => setSelectedSbu(e.target.value)}
                                className="bg-transparent border-none focus:ring-0 text-xs font-semibold text-slate-800 cursor-pointer outline-none"
                            >
                                {sbuOptions.map(option => (
                                    <option key={option.value} value={option.value} disabled={!allowedSbus.includes(option.value)}>
                                        {option.label} {!allowedSbus.includes(option.value) ? '(Restricted)' : ''}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <button
                            onClick={handleLoadInvoices}
                            disabled={isLoading}
                            className={`w-full sm:w-auto px-5 py-2 rounded-lg font-semibold text-xs transition-all duration-150 app-focus-ring ${isLoading
                                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                : 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm active:scale-[0.98]'
                                }`}
                        >
                            {isLoading ? 'Loading...' : 'Load Data'}
                        </button>
                    </div>
                )}
            </div>

            {/* View Toggles — admin@demo only sees Reconciliation History */}
            <div className="flex items-center gap-2 mb-5 border-b border-slate-200/80 pb-3.5">
                {!isAdminRole(user) && (
                    <button
                        onClick={() => setActiveTab('reconciliation')}
                        className={`px-4 py-2 rounded-lg font-semibold text-xs transition-colors app-focus-ring ${activeTab === 'reconciliation'
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                    >
                        Daily Reconciliation
                    </button>
                )}
                <button
                    onClick={() => { setActiveTab('history'); fetchHistory(); }}
                    className={`px-4 py-2 rounded-lg font-semibold text-xs transition-colors app-focus-ring ${activeTab === 'history'
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                >
                    Reconciliation History
                </button>
            </div>

            {activeTab === 'reconciliation' && (
                <>
                    {error && (
                        <div className="mb-6 p-4 bg-rose-50 border border-rose-200 border-l-4 border-l-rose-600 rounded-xl text-rose-800 flex items-center gap-3">
                            <AlertTriangle size={18} className="text-rose-600 shrink-0" aria-hidden="true" />
                            <div>
                                <p className="font-bold text-xs uppercase tracking-wider">Verification Notice</p>
                                <p className="text-xs font-medium mt-0.5 opacity-90">{error}</p>
                            </div>
                        </div>
                    )}

                    {invoices.length > 0 ? (
                        <div className="flex flex-col gap-8">
                            <div className="space-y-4">
                                {hasPracticeAmounts && !isSubmitted && !isLocked && (
                                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
                                        <div>
                                            <h3 className="text-sm font-bold text-slate-900">This is a practice day</h3>
                                            <p className="text-sm text-slate-700 mt-0.5 max-w-2xl leading-relaxed">
                                                Fill in the amounts with one click, press Submit for Audit, then upload the sample slips. The system reads them and compares the totals.
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap gap-2 shrink-0">
                                            <button
                                                type="button"
                                                onClick={fillPracticeAmounts}
                                                className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold app-focus-ring"
                                            >
                                                Fill in the amounts
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => window.dispatchEvent(new CustomEvent('open-demo-toolkit', { detail: { branch: selectedSbu === 'spareparts' ? `sp_${String(user || '').split('@')[0]}` : selectedSbu } }))}
                                                className="px-4 py-2.5 rounded-lg border border-blue-600 bg-white hover:bg-blue-100 text-blue-700 text-sm font-semibold app-focus-ring"
                                            >
                                                Get the sample slips
                                            </button>
                                        </div>
                                    </div>
                                )}
                                <div className="erp-panel overflow-hidden">
                                    <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex justify-between items-center">
                                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">Daily Transaction Breakdown</h3>
                                        <div className="flex items-center gap-2">
                                            <span className="w-2 h-2 bg-emerald-500 rounded-full"></span>
                                            <span className="text-[11px] text-emerald-700 font-semibold">Real-time Calculation</span>
                                        </div>
                                    </div>

                                    <table className="w-full table-fixed text-left border-collapse">
                                        <colgroup>
                                            <col className="w-[10%]" />
                                            <col className="w-[12%]" />
                                            {paymentMethods.map(m => (
                                                <col key={m.id} className="w-[10.5%]" />
                                            ))}
                                            <col className="w-[15%]" />
                                        </colgroup>
                                        <thead>
                                            <tr className="bg-slate-50/70 border-b border-slate-200">
                                                <th scope="col" className="erp-th px-3 py-3">Invoice</th>
                                                <th scope="col" className="erp-th px-3 py-3">Manager</th>
                                                {paymentMethods.map(m => (
                                                    <th key={m.id} scope="col" className="erp-th px-2 py-3 text-right truncate" title={m.label}>
                                                        {m.id === 'driver_commission' ? 'Driver Comm.' : m.label}
                                                    </th>
                                                ))}
                                                <th scope="col" className="erp-th px-3.5 py-3 text-right">Invoice Amount</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {invoices.map((inv) => {
                                                const rowTotal = getRowTotal(inv.invoice_id);
                                                const isMatched = rowTotal === inv.total_amount && rowTotal > 0;

                                                return (
                                                    <tr key={inv.invoice_id} className="hover:bg-slate-50/80 transition-colors group">
                                                        <td className="px-3 py-2.5 font-mono text-slate-900 text-xs font-bold tabular-nums truncate">
                                                            {inv.invoice_id}
                                                        </td>
                                                        <td className="px-3 py-2.5 text-xs font-semibold text-slate-600 uppercase truncate" title={inv.manager_name || 'N/A'}>
                                                            {inv.manager_name || 'N/A'}
                                                        </td>
                                                        {paymentMethods.map(m => (
                                                            <td key={m.id} className="px-1.5 py-2 text-right">
                                                                <input
                                                                    type="number"
                                                                    value={payments[inv.invoice_id]?.[m.id] || ''}
                                                                    onChange={(e) => handlePaymentChange(inv.invoice_id, m.id, e.target.value)}
                                                                    placeholder="0"
                                                                    disabled={!isInvoiceEditable(inv.manager_name) || isLocked || isSubmitted}
                                                                    className={`w-full border focus:ring-2 rounded-lg px-2 py-1.5 text-right outline-none transition-all no-spinner text-xs font-semibold tabular-nums ${(!isInvoiceEditable(inv.manager_name) || isLocked || isSubmitted) ? 'bg-slate-100/70 text-slate-400 border-transparent cursor-not-allowed' : 'bg-white text-slate-800 border-slate-200 hover:border-slate-300 focus:border-blue-600 focus:ring-blue-600/15'}`}
                                                                />
                                                            </td>
                                                        ))}
                                                        <td className={`px-3.5 py-2.5 text-right font-mono text-xs font-bold tabular-nums transition-colors ${isMatched ? 'text-emerald-700 bg-emerald-50/40' : 'text-slate-600'}`}>
                                                            <div className="flex items-center justify-end gap-1.5">
                                                                {isMatched && <CheckCircle2 size={13} className="text-emerald-600 shrink-0" aria-hidden="true" />}
                                                                <span>{(inv.total_amount || 0).toLocaleString()}</span>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                        <tfoot>
                                            <tr className="bg-slate-50 border-t-2 border-slate-200 font-bold">
                                                <td colSpan={2} className="px-3.5 py-4 text-[11px] uppercase font-extrabold tracking-wider text-slate-900">
                                                    Aggregate Totals
                                                </td>
                                                {paymentMethods.map(m => (
                                                    <td key={m.id} className="px-2 py-4 text-right text-blue-700 text-xs font-mono font-extrabold tabular-nums">
                                                        {getColumnTotal(m.id).toLocaleString()}
                                                    </td>
                                                ))}
                                                <td className="px-3.5 py-4 text-right text-slate-900 text-base font-mono font-extrabold tabular-nums border-l border-slate-200">
                                                    <div className="flex flex-col items-end">
                                                        <span className="text-[9px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">Expected Daily Revenue</span>
                                                        {invoices.filter(inv => isRowEditable(inv)).reduce((sum, inv) => sum + inv.total_amount, 0).toLocaleString()}
                                                    </div>
                                                </td>
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>

                                <div className="flex flex-col-reverse sm:flex-row justify-end gap-3">
                                    {isSubmitted ? (
                                        <button
                                            onClick={() => setIsSubmitted(false)}
                                            className="w-full sm:w-auto px-6 py-2.5 font-semibold text-xs rounded-lg transition-colors border border-blue-600 text-blue-700 bg-white hover:bg-blue-50 app-focus-ring"
                                        >
                                            Edit Allocation Table
                                        </button>
                                    ) : (
                                        <button
                                            onClick={handleSubmitForAudit}
                                            className="w-full sm:w-auto px-6 py-2.5 font-semibold text-xs rounded-lg shadow-sm transition-colors bg-blue-600 text-white hover:bg-blue-700 app-focus-ring"
                                        >
                                            Submit for Audit
                                        </button>
                                    )}
                                </div>
                            </div>

                            {isSubmitted && (
                                <div
                                    ref={auditPanelRef}
                                    className="erp-panel p-5 md:p-6 scroll-mt-10 w-full"
                                >
                                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 border-b border-slate-200/80 pb-5">
                                        <div>
                                            <h2 className="text-base md:text-lg font-extrabold text-slate-900 tracking-tight">Audit &amp; Evidence Panel</h2>
                                            <p className="text-xs text-slate-500 font-medium mt-0.5">Stage 2: Upload bank &amp; POS deposit slips for live AI OCR verification</p>
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            <span className="erp-badge bg-emerald-50 text-emerald-700 border-emerald-200 px-3 py-1">BREAKDOWN VERIFIED</span>
                                            <span className="erp-badge bg-blue-50 text-blue-700 border-blue-200 px-3 py-1">AWAITING BANK SLIPS</span>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 mb-6">
                                        {(() => {
                                            const auditBoxes = [];
                                            paymentMethods.filter(m => getColumnTotal(m.id) > 0).forEach(m => {
                                                if (m.id === 'cancel') {
                                                    const cancelInvoices = invoices.filter(inv => (parseFloat(payments[inv.invoice_id]?.cancel) || 0) > 0);
                                                    cancelInvoices.forEach(inv => {
                                                        const enteredVal = parseFloat(payments[inv.invoice_id]?.cancel) || 0;
                                                        auditBoxes.push({
                                                            boxId: `cancel_${inv.invoice_id}`,
                                                            label: `Cancel - ${inv.invoice_id}`,
                                                            entered: enteredVal,
                                                            isCancel: true,
                                                            invoiceId: inv.invoice_id
                                                        });
                                                    });
                                                } else {
                                                    auditBoxes.push({
                                                        boxId: m.id,
                                                        label: m.label,
                                                        entered: getColumnTotal(m.id),
                                                        isCredit: false,
                                                        isCancel: false
                                                    });
                                                }
                                            });

                                            return auditBoxes.map(box => {
                                                const files = uploadedFiles[box.boxId] || [];
                                                const hasInvalidSlips = files.some(f => f.extractedAmount === 0);

                                                const entered = box.entered;
                                                let ocr = 0;
                                                let isMatched = false;
                                                let cancelWarning = null;

                                                if (box.isCancel) {
                                                    const cancelRowCount = 1;
                                                    const validation = validateCancelSlips(files, cancelRowCount);

                                                    let docAmt = 0;
                                                    if (validation.isValid && files.length > 0) {
                                                        docAmt = files.reduce((sum, f) => sum + (parseFloat(f.extractedAmount) || 0), 0) / 2.0;
                                                    }
                                                    ocr = docAmt;

                                                    const isLedgerMatched = ocr > 0 && (entered - ocr) === 0;
                                                    isMatched = validation.isValid && entered > 0 && isLedgerMatched;

                                                    if (isOcrProcessing[box.boxId]) {
                                                        cancelWarning = null;
                                                    } else {
                                                        cancelWarning = !validation.isValid && files.length > 0
                                                            ? validation.reason
                                                            : (files.length === (2 * cancelRowCount) && !isLedgerMatched
                                                                ? `Amount mismatch: Slips show LKR ${ocr.toLocaleString()} but ledger expects LKR ${entered.toLocaleString()}`
                                                                : null);
                                                    }
                                                } else {
                                                    ocr = ocrTotals[box.boxId] || 0;
                                                    isMatched = entered > 0 && ocr > 0 && (entered - ocr) === 0;
                                                }
                                                const diff = entered - ocr;

                                                return (
                                                    <div key={box.boxId} className={`p-5 md:p-6 rounded-xl border transition-colors flex flex-col ${isMatched ? 'bg-emerald-50/70 border-emerald-200' : 'bg-white border-neutral-200 hover:border-neutral-300'}`}>
                                                        <div className="flex justify-between items-start mb-4 md:mb-8">
                                                            <div>
                                                                <span className="text-[10px] font-black uppercase tracking-widest text-neutral-500 block mb-1">{box.label}</span>
                                                                {isMatched ? (
                                                                    <span className="text-[10px] font-bold text-white bg-emerald-600 px-2.5 py-0.5 rounded-full uppercase tracking-wider">Verified ✓</span>
                                                                ) : (
                                                                    <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-full uppercase tracking-wider">Awaiting Evidence</span>
                                                                )}
                                                            </div>
                                                            {files.length > 0 && (
                                                                <button
                                                                    onClick={() => setGallery({ isOpen: true, methodId: box.boxId, index: 0 })}
                                                                    className="p-2.5 bg-white shadow-sm border border-slate-200 rounded-xl text-slate-500 hover:text-blue-600 hover:border-blue-200 transition-colors"
                                                                    title="Preview Evidence Slips"
                                                                >
                                                                    <Eye size={18} />
                                                                </button>
                                                            )}
                                                        </div>

                                                        <div className="flex items-center gap-4 mb-5">
                                                            <div className="relative group">
                                                                <input
                                                                    key={fileInputKey}
                                                                    type="file"
                                                                    multiple
                                                                    onChange={(e) => {
                                                                        handleSelectFilesForUpload(box.boxId, box.label, e.target.files);
                                                                        e.target.value = '';
                                                                    }}
                                                                    className="absolute inset-0 opacity-0 cursor-pointer z-10"
                                                                />
                                                                <div className={`w-14 h-14 border-2 border-dashed rounded-2xl flex items-center justify-center transition-all duration-200 ${isOcrProcessing[box.boxId] ? 'bg-slate-50 border-slate-200' : 'bg-slate-50 border-slate-300 group-hover:border-blue-600 group-hover:bg-blue-50'}`}>
                                                                    {isOcrProcessing[box.boxId] ? (
                                                                        <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                                                                    ) : (
                                                                        <div className="flex flex-col items-center">
                                                                            <Upload size={18} className={`${isMatched ? 'text-emerald-500' : 'text-slate-400 group-hover:text-blue-600'}`} />
                                                                            {files.length > 0 && <span className="text-[8px] font-bold uppercase mt-0.5 text-slate-500">{files.length} Slips</span>}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div className="flex-1 text-right">
                                                                <p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5 tracking-wider">OCR Totals</p>
                                                                {isOcrProcessing[box.boxId] ? (
                                                                    <div className="flex items-center justify-end gap-2">
                                                                        <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                                                                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Processing...</p>
                                                                    </div>
                                                                ) : (
                                                                    <p className={`text-xl font-mono font-extrabold tracking-tight tabular-nums transition-colors ${ocr > 0 ? (isMatched ? 'text-emerald-600' : 'text-rose-600') : 'text-slate-300'}`}>
                                                                        {ocr.toLocaleString()}
                                                                    </p>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {bucketWarnings[box.boxId] && (
                                                            <div className="mb-4 px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between text-rose-700 text-[10px] font-semibold">
                                                                <span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} className="shrink-0" aria-hidden="true" /> {bucketWarnings[box.boxId]}</span>
                                                                <button type="button" aria-label="Dismiss warning" onClick={() => setBucketWarnings(prev => ({ ...prev, [box.boxId]: null }))} className="hover:text-rose-900 transition-colors ml-3 text-base leading-none">×</button>
                                                            </div>
                                                        )}

                                                        {cancelWarning && (
                                                            <div className="mb-4 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg flex items-center text-amber-800 text-[10px] font-semibold">
                                                                <span className="inline-flex items-center gap-1.5"><AlertTriangle size={13} className="shrink-0" aria-hidden="true" /> {cancelWarning}</span>
                                                            </div>
                                                        )}


                                                        <div className="mt-auto pt-4 border-t border-slate-100 flex justify-between items-center text-[10px] font-bold uppercase tracking-tight">
                                                            <div className="flex flex-col">
                                                                <span className="text-[10px] font-bold text-slate-400 tracking-wider">Ledger Total</span>
                                                                <span className="text-slate-900 font-mono tabular-nums text-xs">{entered.toLocaleString()}</span>
                                                            </div>
                                                            {ocr > 0 && (!isMatched) && (
                                                                <div className="flex flex-col items-end">
                                                                    <span className="text-[10px] font-bold text-rose-500 tracking-wider">{diff === 0 ? 'Action Required' : 'Delta'}</span>
                                                                    <span className="text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md font-mono tabular-nums">
                                                                        {diff === 0 ? 'Clear Rejected Evidence' : `Δ ${diff.toLocaleString()}`}
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            });
                                        })()}
                                    </div>

                                    <div className="flex flex-col lg:flex-row items-center justify-between p-5 md:p-6 bg-slate-900 rounded-xl text-white gap-5">
                                        <div className="max-w-xl">
                                            <h4 className="text-sm font-bold uppercase tracking-wider text-slate-200 mb-1">Finalization Protocol</h4>
                                            <p className="text-xs text-slate-400 leading-relaxed">
                                                Authorized personnel must review all reconciling bank deposits through the formal audit summary before commitment.
                                            </p>
                                        </div>
                                        <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto">
                                            <button
                                                onClick={() => setIsReportOpen(true)}
                                                className="w-full lg:w-auto px-7 py-3 font-semibold text-xs uppercase tracking-wider rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2.5 bg-blue-600 text-white hover:bg-blue-700 app-focus-ring"
                                            >
                                                <FileBarChart2 size={16} />
                                                Complete Reconciliation
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        !isLoading && (
                            <div className="h-[360px] flex items-center justify-center erp-panel border-dashed border-neutral-300 bg-white text-neutral-500 max-w-5xl mx-auto">
                                <div className="text-center flex flex-col items-center px-6">
                                    <div className="w-14 h-14 rounded-xl bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-500 mb-4">
                                        <FileText size={24} aria-hidden="true" />
                                    </div>
                                    <h2 className="text-sm font-black text-neutral-900 uppercase tracking-widest mb-2">Choose a day to check</h2>
                                    <p className="text-xs font-medium text-neutral-500 max-w-sm mx-auto leading-relaxed">Pick a date and a branch above, then press Load Data.</p>
                                </div>
                            </div>
                        )
                    )}
                </>
            )}

            {/* Reconciliation History Dashboard View */}
            {activeTab === 'history' && (
                <HistorySession user={user} showToast={showToast} activeTab={activeTab} />
            )}


            {/* Reconciliation Summary Modal */}
            <ReconciliationSummaryModal
                isOpen={isReportOpen}
                onClose={() => setIsReportOpen(false)}
                data={generateReport()}
                onFinalCommit={handleFinalCommit}
            />

            {/* Document Carousel Modal */}
            <DocumentGalleryModal
                isOpen={gallery.isOpen}
                onClose={() => setGallery({ ...gallery, isOpen: false })}
                onDelete={(index) => handleDeleteFile(gallery.methodId, index)}
                onApprove={handleApproveSlip}
                onApproveFuzzy={handleApproveFuzzyMatch}
                onRejectFuzzy={handleRejectFuzzyMatch}
                files={uploadedFiles[gallery.methodId] || []}
                currentIndex={gallery.index}
                setCurrentIndex={(idx) => setGallery({ ...gallery, index: idx })}
                methodId={gallery.methodId}
                selectedSbu={selectedSbu}
                allowedAccounts={allowedAccounts}
            />

            <SlipPreviewModal
                isOpen={!!previewSlip}
                onClose={() => setPreviewSlip(null)}
                slip={previewSlip}
                selectedSbu={activeTab === 'history' && selectedSession ? selectedSession.sbu : selectedSbu}
                onApprove={handleApproveSlip}
                onApproveFuzzy={handleApproveFuzzyMatch}
                onRejectFuzzy={handleRejectFuzzyMatch}
                onDelete={() => handleDeleteSlipByObject(previewSlip)}
                allowedAccounts={allowedAccounts}
            />

            <LateUploadReasonModal
                isOpen={lateUploadModal.isOpen}
                files={lateUploadModal.files}
                methodLabel={lateUploadModal.methodLabel}
                sessionDate={selectedDate}
                onCancel={() => setLateUploadModal({ isOpen: false, methodId: null, methodLabel: '', files: [] })}
                onConfirm={(reasonsMap) => {
                    const { methodId, files } = lateUploadModal;
                    setLateUploadModal({ isOpen: false, methodId: null, methodLabel: '', files: [] });
                    handleFileUpload(methodId, files, reasonsMap);
                }}
            />

            {/* Formated Toasts */}
            <div className="fixed top-4 left-4 right-4 md:top-8 md:right-8 md:left-auto md:max-w-md z-[300] flex flex-col gap-3 md:gap-4 pointer-events-none">
                <AnimatePresence>
                    {toasts.map(toast => (
                        <motion.div
                            key={toast.id}
                            initial={{ opacity: 0, y: -20, scale: 0.95 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            transition={{ duration: 0.2 }}
                            className={`pointer-events-auto relative flex items-start gap-4 p-4 bg-white border rounded-xl shadow-lg ${
                                toast.type === 'error' ? 'border-red-200' : 'border-emerald-200'
                            }`}
                        >
                            <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                                toast.type === 'error' ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
                            }`}>
                                {toast.type === 'error' ? <AlertCircle className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
                            </div>
                            <div className="flex-1 min-w-0 pr-6">
                                <p className="text-sm font-semibold text-neutral-900 mb-0.5">
                                    {toast.type === 'error' ? 'Error' : 'Success'}
                                </p>
                                <p className="text-sm text-neutral-600 leading-snug">
                                    {toast.message}
                                </p>
                            </div>
                            <button
                                onClick={() => closeToast(toast.id)}
                                className="absolute top-4 right-4 text-neutral-400 hover:text-neutral-600 transition-colors"
                                aria-label="Close notification"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </motion.div>
                    ))}
                </AnimatePresence>
            </div>
        </div>
    );
};

export default SalesSummaryReport;
