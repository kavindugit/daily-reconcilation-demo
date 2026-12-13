'use client';

import React, { useState, useRef, useEffect, useContext } from 'react';
import { hasFullAccess, canTransferSurplus } from '../utils/permissions';
import { motion, AnimatePresence } from 'framer-motion';
import { AuthContext } from '../context/AuthContext';
import { MoreHorizontal, ChevronLeft, ChevronRight, X, FileText, CheckCircle2, AlertCircle, Upload, Eye, Trash2, FileBarChart2, Share2, Lock, LayoutList, FileImage, AlertTriangle, Flag, MessageSquare } from 'lucide-react';
import ReconciliationSummaryModal from '../components/ReconciliationSummaryModal';
import SparepartsTable from './SparepartsTable';
import HistoryFilterBar from './HistoryFilterBar';
import { compressSlipForUpload } from '../utils/imageCompress';

// ALLOWED_ACCOUNTS is loaded dynamically from the backend API on component mount.
// To add or edit account numbers, update: backend/app/config/allowed_accounts.py


const getSbuLabel = (session) => {
    const sbu = session.sbu || 'borella';
    if (sbu === 'spareparts') {
        const auditor = String(session.auditor_id || '').toLowerCase();
        if (auditor.includes('borella')) return 'Borella Spareparts';
        if (auditor.includes('maradana')) return 'Maradana Spareparts';
        return 'Spareparts';
    }
    if (sbu === 'panchikawaththa') return 'Panchikawaththa';
    return sbu.charAt(0).toUpperCase() + sbu.slice(1);
};

const getSbuBadgeStyle = (session) => {
    const sbu = session.sbu || 'borella';
    const auditor = String(session.auditor_id || '').toLowerCase();

    let effectiveSbu = sbu;
    if (sbu === 'spareparts') {
        if (auditor.includes('borella')) effectiveSbu = 'borella';
        else if (auditor.includes('maradana')) effectiveSbu = 'maradana';
    }

    if (effectiveSbu === 'borella') {
        return 'bg-blue-50 text-blue-600 border-blue-100';
    } else if (effectiveSbu === 'maradana') {
        return 'bg-amber-50 text-amber-700 border-amber-100';
    } else if (effectiveSbu === 'panchikawaththa' || effectiveSbu === 'panchikawatta') {
        return 'bg-neutral-100 text-neutral-700 border-neutral-200';
    }
    return 'bg-rose-50 text-rose-600 border-rose-100';
};

const validateAccount = (sbu, methodId, extractedAcc, allowedAccounts) => {
    const normalizedMethod = methodId.startsWith('cancel_') ? 'cancel' : methodId;
    const branchAccounts = (allowedAccounts || {})[sbu?.toLowerCase() || 'borella'];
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

                {methodId && currentItem && (allowedAccounts[selectedSbu || 'borella']?.[methodId.startsWith('cancel_') ? 'cancel' : methodId] !== undefined) && (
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
                                        <span>{currentItem.manuallyApproved ? "Manually Approved âœ“" : `Verified Account: ${validation.account || currentItem.accountNo || "Match"}`}</span>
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
                                                Accept Slip âœ“
                                            </button>
                                            <button
                                                onClick={() => onDelete(currentIndex)}
                                                className="px-4 py-2 bg-[#ee1c24] hover:bg-red-700 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                            >
                                                Reject & Delete âœ—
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
                                className={`h-1.5 rounded-full transition-all duration-500 ${idx === currentIndex ? 'w-12 bg-[#ee1c24]' : 'w-2 bg-white/20'}`}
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
                    <p className="text-white/40 text-[9px] font-black uppercase tracking-wider mt-1">Category: {slip.payment_method} Â· Amount: LKR {slip.extracted_amount?.toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
                    {slip.payment_method?.toLowerCase() === 'cancel' && (
                        <div className="mt-2 px-4 py-1.5 rounded-xl bg-white/5 border border-white/10 flex items-center gap-4 text-[10px] font-mono font-bold text-amber-400">
                            <span>Vehicle: {slip.vehicle_no || 'Missing'}</span>
                            <span>Invoice: {slip.reference_no || 'Missing'}</span>
                        </div>
                    )}
                    {slip.account_no && slip.payment_method && (() => {
                        const normMethod = slip.payment_method.toLowerCase();
                        return (allowedAccounts[selectedSbu || 'borella']?.[normMethod.startsWith('cancel_') ? 'cancel' : normMethod]) !== undefined;
                    })() && (
                            <div className="mt-2 px-4 py-1.5 rounded-xl bg-white/5 border border-white/10 flex flex-col items-center gap-2.5 text-center text-xs">
                                {(() => {
                                    const isTransfer = (slip.account_no.startsWith('To ') || slip.account_no.startsWith('From ')) || (slip.filename && slip.filename.includes('transfer_'));
                                    if (isTransfer) {
                                        return (
                                            <span className="text-emerald-400 font-mono text-[10px] font-bold">
                                                Internal Transfer: {slip.account_no} âœ“
                                            </span>
                                        );
                                    }
                                    const validation = validateAccount(selectedSbu, slip.payment_method.toLowerCase(), slip.account_no, allowedAccounts);
                                    if ((validation.isValid && !validation.isFuzzy) || slip.manuallyApproved) {
                                        return (
                                            <span className="text-emerald-400 font-mono text-[10px] font-bold">
                                                {slip.manuallyApproved ? 'Manually Approved âœ“' : `Verified Account: ${validation.account || slip.account_no} âœ“`}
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
                                                        Accept Slip âœ“
                                                    </button>
                                                    <button
                                                        onClick={() => {
                                                            onDelete();
                                                            onClose();
                                                        }}
                                                        className="px-4 py-2 bg-[#ee1c24] hover:bg-red-700 active:scale-95 text-white text-[10px] font-black uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-md pointer-events-auto"
                                                    >
                                                        Reject & Delete âœ—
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

const HistorySession = ({ user, token, showToast, activeTab }) => {
    const getFilteredIssues = (session) => {
        if (!session) return [];
        return (session.issues || []).filter(issue => {
            if (session.sbu !== 'spareparts') return true;
            if (!user || hasFullAccess(user)) return true;
            const userBranch = user.split('@')[0].toLowerCase();
            const pm = (issue.payment_method || '').toLowerCase();
            const hasAnyBranchSignature = pm.includes('borella') || pm.includes('maradana') || pm.includes('panchikawatta') || pm.includes('panchikawaththa');
            if (!hasAnyBranchSignature) return true;
            if (userBranch === 'borella') return pm.includes('borella');
            if (userBranch === 'maradana') return pm.includes('maradana');
            if (userBranch === 'panchikawatta' || userBranch === 'panchikawaththa') return pm.includes('panchikawatta') || pm.includes('panchikawaththa');
            return true;
        });
    };

    // Determine allowed SBUs based on user
    const getAllowedSbus = () => {
        if (!user || hasFullAccess(user)) return ['borella', 'maradana', 'panchikawaththa', 'spareparts'];
        if (user === 'spareparts@kth') return ['spareparts'];
        if (user === 'borella@kth') return ['borella', 'spareparts'];
        if (user === 'maradana@kth') return ['maradana', 'spareparts'];
        if (user === 'panchikawaththa@kth' || user === 'panchikawatta@kth') return ['panchikawaththa'];
        return ['borella', 'maradana', 'panchikawaththa', 'spareparts'];
    };

    const isInvoiceEditable = (managerName) => {
        const activeSbu = selectedSession?.sbu || selectedSbu;
        if (activeSbu !== 'spareparts') return true;
        if (!user || hasFullAccess(user)) return true;

        if (!managerName) return true;
        const match = managerName.match(/\d+/);
        if (!match) return true;
        const num = parseInt(match[0], 10);

        if (user === 'borella@kth' && num >= 1 && num <= 10) return true;
        if (user === 'maradana@kth' && num >= 11 && num <= 20) return true;
        if (user === 'spareparts@kth' && num >= 21 && num <= 30) return true; // update range once fully-spareparts range confirmed

        return false;
    };

    const filterSlipsByBranch = (slips) => {
        if (!slips) return [];
        const activeSbu = selectedSession?.sbu || selectedSbu;
        if (activeSbu !== 'spareparts') return slips;
        if (!user || hasFullAccess(user)) return slips;

        const userBranch = user.split('@')[0].toLowerCase();
        return slips.filter(slip => {
            const uploader = (slip.uploader_sbu || '').toLowerCase();
            if (uploader) {
                return uploader === userBranch || userBranch.includes(uploader) || uploader.includes(userBranch);
            }
            // fallback: check invoice manager
            const invId = slip.invoice_id || slip.reference_no;
            if (invId) {
                const breakdown = selectedSession?.breakdown || [];
                const matchingInv = breakdown.find(i => i.invoice_id === invId);
                if (matchingInv) {
                    return isInvoiceEditable(matchingInv.manager_name);
                }
            }
            return false;
        });
    };

    const allowedSbus = getAllowedSbus();
    const defaultSbu = allowedSbus.length > 0 ? allowedSbus[0] : 'borella';

    const getYesterdayDateString = () => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };

    const [selectedDate, setSelectedDate] = useState('');
    const [isAutoDateEnforced, setIsAutoDateEnforced] = useState(false);
    const [selectedSbu, setSelectedSbu] = useState(defaultSbu);
    const [isLoading, setIsLoading] = useState(false);
    const [invoices, setInvoices] = useState([]);
    const [payments, setPayments] = useState({}); // { invoice_id: { cash: 0, card: 0, ... } }
    const [ocrTotals, setOcrTotals] = useState({ cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 });
    const [isOcrProcessing, setIsOcrProcessing] = useState({}); // { methodId: boolean }
    const [uploadedFiles, setUploadedFiles] = useState({}); // { methodId: [{ file, url }] }
    const [fileInputKey, setFileInputKey] = useState(0); // Key to force file input re-render
    const [error, setError] = useState(null);
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [isLocked, setIsLocked] = useState(false);

    // Gallery State
    const [gallery, setGallery] = useState({ isOpen: false, methodId: null, index: 0 });
    const [bucketWarnings, setBucketWarnings] = useState({});
    const [isReportOpen, setIsReportOpen] = useState(false);

    // Ref for scrolling
    const auditPanelRef = useRef(null);
    const isInitialLoadDone = useRef(false);

    // Helper to check if a spareparts row is editable based on the user's role/login
    const isRowEditable = (inv) => {
        if (selectedSbu !== 'spareparts') return true;
        if (!user) return true;

        // admin and accountant can edit everything
        if (hasFullAccess(user)) return true;

        const managerMatch = inv?.manager_name?.match(/\d+/);
        if (!managerMatch) return false;
        const num = parseInt(managerMatch[0], 10);

        if (user === 'borella@kth') {
            return num >= 1 && num <= 10;
        }
        if (user === 'maradana@kth') {
            return num >= 11 && num <= 20;
        }
        if (user === 'panchikawaththa@kth' || user === 'panchikawatta@kth') {
            return false;
        }
        if (user === 'spareparts@kth') {
            return num >= 21 && num <= 30; // update range once fully-spareparts range confirmed
        }
        return false;
    };

    // Reconciliation History State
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

    const initialHistoryStart = new Date();
    initialHistoryStart.setDate(initialHistoryStart.getDate() - 15);
    const initialHistoryEnd = new Date();
    initialHistoryEnd.setDate(initialHistoryEnd.getDate() + 15);

    const [historyStartDate, setHistoryStartDate] = useState('');
    const [historyEndDate, setHistoryEndDate] = useState('');
    // New filter state
    const [historySbuFilter, setHistorySbuFilter] = useState('all');    // all | borella | maradana | panchikawaththa | spareparts
    const [historyBranchFilter, setHistoryBranchFilter] = useState('all'); // all | borella | maradana | spareparts
    const [historyStatusFilter, setHistoryStatusFilter] = useState('all'); // all | RECONCILED | DISCREPANCY | SETTLED

    const [historyCurrentPage, setHistoryCurrentPage] = useState(1);
    const [historyPayments, setHistoryPayments] = useState({});
    const [isHistorySaving, setIsHistorySaving] = useState(false);
    const historyPerPage = 10;

    const [selectedSession, setSelectedSession] = useState(null);
    const [shareForm, setShareForm] = useState({ receiverDate: '', transfers: {} });
    const [isSharing, setIsSharing] = useState(false);
    const [previewSlip, setPreviewSlip] = useState(null);
    const [activeDelayReasonSlip, setActiveDelayReasonSlip] = useState(null);
    const [isSettlementLoading, setIsSettlementLoading] = useState(false);
    const [settlementFiles, setSettlementFiles] = useState({});
    const [activeModalTab, setActiveModalTab] = useState('breakdown'); // 'breakdown', 'slips', 'exceptions'
    const [allowedAccounts, setAllowedAccounts] = useState({});

    // Fetch the authorized account numbers from the backend central config on mount
    useEffect(() => {
        fetch('/api/config/accounts')
            .then(r => r.json())
            .then(data => setAllowedAccounts(data))
            .catch(() => console.error('Failed to load allowed accounts config'));
    }, []);

    useEffect(() => {
        if (selectedSession) {
            const initial = {};
            (selectedSession.breakdown || []).forEach(inv => {
                initial[inv.invoice_id] = { ...(inv.allocations || {}) };
            });
            (selectedSession.spareparts_breakdown || []).forEach(inv => {
                initial[inv.invoice_id] = { ...(inv.allocations || {}) };
            });
            setHistoryPayments(initial);
        }
    }, [selectedSession]);

    // Auto-Set Audited Date on Mount
    useEffect(() => {
        const fetchDateSetting = async () => {
            try {
                const settingsRes = await fetch('/api/system-settings');
                if (settingsRes.ok) {
                    const settingsData = await settingsRes.json();
                    if (settingsData.auto_set_yesterday_date !== false) {
                        setSelectedDate(getYesterdayDateString());
                        setIsAutoDateEnforced(true);
                    } else {
                        setIsAutoDateEnforced(false);
                    }
                } else {
                    // Fallback to true if API fails
                    setSelectedDate(getYesterdayDateString());
                    setIsAutoDateEnforced(true);
                }
            } catch (error) {
                console.error("Error fetching date setting:", error);
                // Fallback to true if API fails
                setSelectedDate(getYesterdayDateString());
                setIsAutoDateEnforced(true);
            }
        };
        fetchDateSetting();
    }, []);
    const [totalHistoryRecords, setTotalHistoryRecords] = useState(0);
    const [totalHistoryPages, setTotalHistoryPages] = useState(1);

    const fetchHistory = async (page = 1) => {
        setLoadingHistory(true);
        try {
            const params = new URLSearchParams({
                page: page.toString(),
                limit: historyPerPage.toString()
            });

            if (user) params.append('user', user);
            if (historySbuFilter && historySbuFilter !== 'all') params.append('sbu', historySbuFilter);
            if (historyBranchFilter && historyBranchFilter !== 'all') params.append('branch', historyBranchFilter);
            if (historyStatusFilter && historyStatusFilter !== 'all') params.append('status', historyStatusFilter);
            if (historyStartDate) params.append('start_date', historyStartDate);
            if (historyEndDate) params.append('end_date', historyEndDate);

            const response = await fetch(`/api/v2/reconciliation/history?${params.toString()}`);
            if (response.ok) {
                const result = await response.json();
                // The new endpoint returns { data, total, page, total_pages }
                setHistory(result.data || []);
                setTotalHistoryRecords(result.total || 0);
                setTotalHistoryPages(result.total_pages || 1);
                setHistoryCurrentPage(result.page || 1);
            }
        } catch (e) {
            console.error("Failed to fetch history:", e);
        } finally {
            setLoadingHistory(false);
        }
    };

    // Initial fetch
    useEffect(() => {
        fetchHistory(1);
    }, []);

    const currentHistories = history;

    const handleSettleIssue = async (date, issueId, resolutionAction, resolutionNote, files = []) => {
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
                showToast(`Success: Slip deleted. The entire session is now fully SETTLED! ðŸ†`, 'success');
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
                    referenceNo: f.referenceNo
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

    const paymentMethods = [
        { id: 'cash', label: 'Cash' },
        { id: 'card', label: 'Card' },
        { id: 'amex', label: 'AMEX' },
        { id: 'credit', label: 'Credit' },
        { id: 'driver_commission', label: 'Driver Commission' },
        { id: 'cancel', label: 'Cancel' }
    ];

    const sbuOptions = [
        { value: 'borella', label: 'Borella' },
        { value: 'maradana', label: 'Maradana' },
        { value: 'panchikawaththa', label: 'Panchikawaththa' },
        { value: 'spareparts', label: 'Spareparts' }
    ];

    const handleLoadInvoices = async () => {
        setIsSubmitted(false); // Fix for audit/evidence panel remaining open on date/SBU change
        if (!selectedDate) {
            showToast('Operational Policy: Reconciliation date must be selected.', 'error');
            return;
        }

        // Fetch settings to check if lock date is paused and get lock time
        let lockDatePaused = false;
        let emailTriggerTime = "11:00";
        try {
            const settingsRes = await fetch('/api/system-settings');
            if (settingsRes.ok) {
                const settingsData = await settingsRes.json();
                lockDatePaused = !!settingsData.lock_date_paused;
                if (settingsData.email_trigger_time) {
                    emailTriggerTime = settingsData.email_trigger_time;
                }
            }
        } catch (e) {
            console.error("Failed to fetch system settings:", e);
        }

        // Time lock check
        const [sYear, sMonth, sDay] = selectedDate.split('-');
        const selectedDateObj = new Date(sYear, sMonth - 1, sDay);
        const todayObj = new Date();
        const yesterdayObj = new Date(todayObj);
        yesterdayObj.setDate(todayObj.getDate() - 1);
        yesterdayObj.setHours(0, 0, 0, 0);
        selectedDateObj.setHours(0, 0, 0, 0);

        let locked = false;
        if (!lockDatePaused) {
            if (selectedDateObj < yesterdayObj) {
                locked = true;
            } else if (selectedDateObj.getTime() === yesterdayObj.getTime()) {
                const [lockHour, lockMinute] = emailTriggerTime.split(':');
                const lockTimeMinutes = (parseInt(lockHour, 10) * 60 + parseInt(lockMinute, 10)) - 5;
                const currentMinutes = todayObj.getHours() * 60 + todayObj.getMinutes();
                if (currentMinutes >= lockTimeMinutes) {
                    locked = true;
                }
            }
        }
        setIsLocked(locked);
        if (locked) {
            showToast('This date is locked for reconciliation edits. Redirecting to History.', 'info');

            setHistoryStartDate('');
            setHistoryEndDate('');

            try {
                setLoadingHistory(true);
                const response = await fetch(`/api/v2/reconciliation/history?sbu=all`);
                if (response.ok) {
                    const data = await response.json();
                    setHistory(data);
                    const matchingSession = data.find(s => s.date === selectedDate && s.sbu === selectedSbu);
                    if (matchingSession) {
                        setSelectedSession(matchingSession);
                    } else {
                        const dateSession = data.find(s => s.date === selectedDate);
                        if (dateSession) {
                            setSelectedSession(dateSession);
                        } else {
                            showToast(`No historical reconciliation found for ${selectedDate}.`, 'warning');
                        }
                    }
                }
            } catch (e) {
                console.error("Failed fetching history:", e);
            } finally {
                setLoadingHistory(false);
            }
            return;
        }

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
                showToast('Network Failure: Unable to establish connection with ERP backend.', 'error');
                throw new Error('Failed to fetch data from server.');
            }
            const data = await response.json();

            let fetchedInvoices = data.invoices || [];
            setInvoices(fetchedInvoices);
            showToast(`Success: Loaded ${fetchedInvoices.length} invoices into breakdown.`, 'success');

            // Check if there is an already committed reconciliation session for this date/SBU in the history database
            let committedSession = null;
            try {
                const histRes = await fetch(`/api/v2/reconciliation/history/${selectedDate}?sbu=${encodeURIComponent(selectedSbu)}&username=${encodeURIComponent(user || '')}`);
                if (histRes.ok) {
                    committedSession = await histRes.json();
                }
            } catch (e) {
                console.error("Failed to fetch committed session history:", e);
            }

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
                const committedInv = committedSession?.breakdown?.find(b => b.invoice_id === inv.invoice_id);
                if (committedInv) {
                    initialPayments[inv.invoice_id] = {
                        cash: committedInv.allocations?.cash || 0,
                        card: committedInv.allocations?.card || 0,
                        amex: committedInv.allocations?.amex || 0,
                        credit: committedInv.allocations?.credit || 0,
                        driver_commission: committedInv.allocations?.driver_commission || 0,
                        cancel: committedInv.allocations?.cancel || 0
                    };
                } else if (draftParsed && draftParsed[inv.invoice_id]) {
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

            setPayments(initialPayments);

            // â”€â”€ UNIFIED slip restore â”€â”€
            // Always restore uploaded slips from the backend session whenever they exist.
            // Session status (DRAFT / PENDING / SUBMITTED) is intentionally ignored here:
            // data must persist and be visible every time the user comes back, until they
            // explicitly click "Finalize Audit" to lock the session.
            // The redundant second fetch has been removed â€” committedSession was already
            // fetched above (line ~1132) and is reused here directly.
            const restoredSession = committedSession;

            if (restoredSession && (restoredSession.uploaded_slips || []).length > 0) {
                const userBranch = user ? user.split('@')[0].toLowerCase() : null;

                // For spareparts SBU: each sub-branch user must only see their own slips.
                // Filter by uploader_sbu so borella/maradana/spareparts users don't see each other's slips.
                const slipsToRestore = (restoredSession.uploaded_slips || []).filter(slip => {
                    if (selectedSbu !== 'spareparts') return true; // non-spareparts: always include
                    if (!userBranch || hasFullAccess(user)) return true;
                    const uploader = (slip.uploader_sbu || '').toLowerCase();
                    if (uploader) {
                        return uploader === userBranch
                            || userBranch.includes(uploader)
                            || uploader.includes(userBranch);
                    }
                    return true; // no uploader_sbu tag â€” include it (legacy slip)
                });

                const restoredFiles = {};
                const restoredOcr = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 };

                slipsToRestore.forEach(slip => {
                    const method = slip.payment_method?.toLowerCase() || 'unknown';
                    if (!restoredFiles[method]) restoredFiles[method] = [];
                    restoredFiles[method].push({
                        file: { name: slip.filename },
                        url: slip.url,
                        extractedAmount: slip.extracted_amount,
                        slipId: slip.slip_id,
                        accountNo: slip.account_no,
                        vehicleNo: slip.vehicle_no,
                        referenceNo: slip.reference_no,
                        fileHash: slip.file_hash  // restored so existingHashes guard works on next upload
                    });
                    if (method === 'cancel') {
                        restoredOcr[method] = (restoredOcr[method] || 0) + (slip.extracted_amount / 2.0);
                    } else if (method in restoredOcr) {
                        restoredOcr[method] = (restoredOcr[method] || 0) + slip.extracted_amount;
                    }
                });

                setUploadedFiles(restoredFiles); // called exactly once
                setOcrTotals(restoredOcr);
                if (slipsToRestore.length > 0) {
                    showToast('Evidence slips restored from server.', 'success');
                }

            } else {
                // No backend session or session has no slips yet â€” fall back to localStorage draft.
                const savedFiles = localStorage.getItem(`draft_files_${selectedDate}_${selectedSbu}`);
                let initialFiles = {};
                if (savedFiles) {
                    try {
                        const filesParsed = JSON.parse(savedFiles);
                        Object.entries(filesParsed).forEach(([methodId, files]) => {
                            initialFiles[methodId] = (files || []).map(f => ({
                                file: { name: f.name },
                                url: f.url,
                                extractedAmount: f.extractedAmount,
                                slipId: f.slipId,
                                isRejected: f.isRejected,
                                accountNo: f.accountNo,
                                vehicleNo: f.vehicleNo,
                                referenceNo: f.referenceNo
                            }));
                        });
                    } catch (e) {
                        console.error("Failed to parse draft files:", e);
                    }
                }
                setUploadedFiles(initialFiles);

                // Load draft OCR totals from localStorage if available
                const savedOcr = localStorage.getItem(`draft_ocr_${selectedDate}_${selectedSbu}`);
                let initialOcr = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0, cancel: 0 };
                if (savedOcr) {
                    try {
                        initialOcr = JSON.parse(savedOcr);
                    } catch (e) {
                        console.error("Failed to parse draft OCR:", e);
                    }
                }
                setOcrTotals(initialOcr);
            }
        } catch (err) {
            setError(err.message);
            setInvoices([]);
        } finally {
            setIsLoading(false);
            isInitialLoadDone.current = true;
        }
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

    const handleFileUpload = async (methodId, files) => {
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
                        const pattern = /\b([a-zA-Z]{1,3}[-â€“\s]*[a-zA-Z]{1,3}[-â€“\s]*\d{4})\b|\b([a-zA-Z]{1,3}[-â€“\s]*\d{4})\b|\b(\d{2,3}[-â€“\s]*\d{4})\b/i;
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
                        fileHash: res.extracted_data?.file_hash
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
                        showToast(`${r.filename} rejected â€” ${r.message} The slip has been sent to the auditor for review.`, 'error');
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

            if (methodId.startsWith('cancel_')) {
                setUploadedFiles(prev => {
                    const finalFiles = prev[methodId] || [];
                    const validation = validateCancelSlips(finalFiles, 1);
                    if (!validation.isValid && finalFiles.length === 2) {
                        showToast(`Cancellation Error: ${validation.reason}`, 'error');
                    }
                    return prev;
                });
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
        setUploadedFiles(prev => {
            const currentFiles = prev[methodId] || [];
            const updatedFiles = currentFiles.filter((_, i) => i !== index);
            return { ...prev, [methodId]: updatedFiles };
        });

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
            } catch (e) {
                console.error("Failed to clear backend database", e);
            }
        }
    };

    const handleSubmitForAudit = () => {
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

        setIsSubmitted(true);
        showToast('Stage 1 Verified: Ledger Breakdown matches Invoices. Proceeding to Bank Receipt Audit.', 'success');

        // Auto-scroll after a tiny delay to ensure the DOM is rendered
        setTimeout(() => {
            auditPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
    };

    const handleFinalCommit = async (isDraft = false) => {
        // Compile allocations payload
        const breakdownPayload = invoices.map(inv => ({
            invoice_id: inv.invoice_id,
            customer: inv.customer || "CASH CUSTOMER",
            total_amount: inv.total_amount,
            manager_name: inv.manager_name || null,
            allocations: {
                cash: parseFloat(payments[inv.invoice_id]?.cash) || 0,
                card: parseFloat(payments[inv.invoice_id]?.card) || 0,
                amex: parseFloat(payments[inv.invoice_id]?.amex) || 0,
                credit: parseFloat(payments[inv.invoice_id]?.credit) || 0,
                driver_commission: parseFloat(payments[inv.invoice_id]?.driver_commission) || 0,
                cancel: parseFloat(payments[inv.invoice_id]?.cancel) || 0
            }
        }));

        // Compile uploaded slips payload
        const slipsPayload = [];
        let hasBlobUrls = false;
        Object.entries(uploadedFiles).forEach(([method, files]) => {
            const normalizedMethod = method.startsWith('cancel_') ? 'cancel' : method;
            const invoiceId = method.includes('_') ? method.split('_')[1] : null;
            (files || []).forEach(f => {
                const safeUrl = (f.url && !f.url.startsWith('blob:')) ? f.url : null;
                if (!safeUrl && f.url) hasBlobUrls = true;
                slipsPayload.push({
                    slip_id: f.slipId || f.file.name + "_" + Date.now(),
                    filename: f.file.name,
                    payment_method: normalizedMethod,
                    extracted_amount: parseFloat(f.extractedAmount) || 0,
                    uploaded_at: new Date().toISOString(),
                    url: safeUrl,
                    account_no: f.accountNo,
                    vehicle_no: f.vehicleNo,
                    reference_no: f.referenceNo || invoiceId,
                    file_hash: f.fileHash,
                    invoice_id: invoiceId,
                    uploader_sbu: f.uploader_sbu || (user ? user.split('@')[0] : null),
                    is_delayed: !!f.isDelayed,
                    delay_reason: f.delayReason || null
                });
            });
        });
        if (hasBlobUrls) {
            showToast('Warning: Some slip preview links could not be verified. Images may require re-upload to view in history.', 'warning');
        }

        try {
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
                    is_history_edit: true
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Reconciliation commitment failed.');
            }

            const committedSession = await response.json();

            // Clear drafts from localStorage on successful commit
            localStorage.removeItem(`draft_payments_${selectedDate}_${selectedSbu}`);
            localStorage.removeItem(`draft_files_${selectedDate}_${selectedSbu}`);
            localStorage.removeItem(`draft_ocr_${selectedDate}_${selectedSbu}`);

            if (committedSession.status === 'DISCREPANCY') {
                showToast(`System Notice: Discrepancy logged. Resolving actions needed in history tab.`, 'error');
            }

            fetchHistory();
        } catch (err) {
            console.error("Reconciliation commitment error:", err);
            if (err.message && err.message.includes('LOCKED')) {
                const rejectedFileNames = Object.values(uploadedFiles).flat().map(f => f.file?.name).filter(Boolean);
                alert(`Deadline passed. You cannot upload here anymore.\n\nRejected Files:\n${rejectedFileNames.join('\n')}\n\nPlease move to the History tab to update the table and upload documents.`);
                return;
            }
            showToast(err.message || 'Failed to commit reconciliation history.', 'error');
        }
    };


    const handleHistoryEditSubmit = async () => {
        setIsHistorySaving(true);
        const breakdownPayload = (selectedSession.breakdown || []).map(inv => ({
            invoice_id: inv.invoice_id,
            customer: inv.customer || "CASH CUSTOMER",
            total_amount: inv.total_amount,
            manager_name: inv.manager_name || null,
            allocations: {
                cash: parseFloat(historyPayments[inv.invoice_id]?.cash) || 0,
                card: parseFloat(historyPayments[inv.invoice_id]?.card) || 0,
                amex: parseFloat(historyPayments[inv.invoice_id]?.amex) || 0,
                credit: parseFloat(historyPayments[inv.invoice_id]?.credit) || 0,
                driver_commission: parseFloat(historyPayments[inv.invoice_id]?.driver_commission) || 0,
                cancel: parseFloat(historyPayments[inv.invoice_id]?.cancel) || 0
            }
        }));

        // Compile NEW uploaded slips payload from uploadedFiles
        // Start with existing persisted slips from this session
        const slipsPayload = [...(selectedSession.uploaded_slips || [])];
        // Build a Set of already-saved slip IDs so we don't double-append pre-loaded slips (Bug 3 fix)
        const existingSlipIds = new Set((selectedSession.uploaded_slips || []).map(s => s.slip_id));
        let hasBlobUrls = false;
        Object.entries(uploadedFiles).forEach(([method, files]) => {
            const normalizedMethod = method.startsWith('cancel_') ? 'cancel' : method;
            const invoiceId = method.includes('_') ? method.split('_')[1] : null;
            (files || []).forEach(f => {
                // Skip slips already persisted in this session (pre-loaded from backend on open)
                if (f.slipId && existingSlipIds.has(f.slipId)) return;
                // Guard against temporary blob:// URLs being saved permanently (Bug 2 fix)
                const safeUrl = (f.url && !f.url.startsWith('blob:')) ? f.url : null;
                if (!safeUrl && f.url) hasBlobUrls = true;
                slipsPayload.push({
                    slip_id: f.slipId || f.file.name + "_" + Date.now(),
                    filename: f.file.name,
                    payment_method: normalizedMethod,
                    extracted_amount: parseFloat(f.extractedAmount) || 0,
                    uploaded_at: new Date().toISOString(),
                    url: safeUrl,
                    account_no: f.accountNo,
                    vehicle_no: f.vehicleNo,
                    reference_no: f.referenceNo || invoiceId,
                    file_hash: f.fileHash,
                    invoice_id: invoiceId,
                    uploader_sbu: f.uploader_sbu || (user ? user.split('@')[0] : null),
                    is_delayed: !!f.isDelayed,
                    delay_reason: f.delayReason || null
                });
            });
        });
        if (hasBlobUrls) {
            showToast('Warning: Some slip preview links could not be verified. Images may require re-upload to view in history.', 'warning');
        }

        try {
            const response = await fetch(`/api/v2/reconciliation/commit`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    date: selectedSession.date,
                    breakdown: breakdownPayload,
                    uploaded_slips: slipsPayload,
                    sbu: selectedSession.sbu,
                    auditor_id: user,
                    is_draft: false,
                    is_history_edit: true,
                    submission_status: 'SUBMITTED'
                })
            });

            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.detail || 'Failed to save history edits.');
            }

            const updatedSession = await response.json();
            setSelectedSession(updatedSession);
            setUploadedFiles({}); // Clear local uploaded files after successful commit
            showToast('History table edits saved successfully.', 'success');
            fetchHistory();
        } catch (err) {
            console.error("History edit error:", err);
            showToast(err.message, 'error');
        } finally {
            setIsHistorySaving(false);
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
                stationId: 'STATION-082' // Mock station ID
            }
        };
    };

    return (
        <>
            <div className="space-y-8 animate-in fade-in duration-500">

                <HistoryFilterBar
                    user={user}
                    historyStartDate={historyStartDate}
                    setHistoryStartDate={setHistoryStartDate}
                    historyEndDate={historyEndDate}
                    setHistoryEndDate={setHistoryEndDate}
                    historySbuFilter={historySbuFilter}
                    setHistorySbuFilter={setHistorySbuFilter}
                    historyBranchFilter={historyBranchFilter}
                    setHistoryBranchFilter={setHistoryBranchFilter}
                    historyStatusFilter={historyStatusFilter}
                    setHistoryStatusFilter={setHistoryStatusFilter}
                    onApplyFilters={() => {
                        setHistoryCurrentPage(1);
                        fetchHistory(1);
                    }}
                    totalRecords={totalHistoryRecords}
                    loading={loadingHistory}
                />


                {/* Audit History Sessions Table */}
                <div className="erp-panel overflow-hidden">
                    {loadingHistory ? (
                        <div className="p-20 flex flex-col items-center gap-4">
                            <div className="w-10 h-10 border-4 border-[#ee1c24] border-t-transparent rounded-full animate-spin" />
                            <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">Loading history...</p>
                        </div>
                    ) : history.length === 0 ? (
                        <div className="p-20 text-center flex flex-col items-center gap-5">
                            <div className="w-14 h-14 bg-neutral-100 border border-neutral-200 rounded-xl flex items-center justify-center text-neutral-400">
                                <FileText size={24} aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-neutral-900 font-black uppercase tracking-tight text-lg">No History Records Yet</p>
                                <p className="text-[10px] text-neutral-400 font-black uppercase tracking-widest mt-2 max-w-xs leading-relaxed">
                                    Complete a daily audit and verify deposit slips to log the results here.
                                </p>
                            </div>
                        </div>
                    ) : history.length === 0 ? (
                        <div className="p-20 text-center flex flex-col items-center gap-5">
                            <div className="w-14 h-14 bg-neutral-100 border border-neutral-200 rounded-xl flex items-center justify-center text-neutral-400">
                                <Eye size={24} aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-neutral-900 font-black uppercase tracking-tight text-lg">No Matching Records</p>
                                <p className="text-[10px] text-neutral-400 font-black uppercase tracking-widest mt-2 max-w-xs leading-relaxed">
                                    No history records matched your selected date range.
                                </p>
                            </div>
                        </div>
                    ) : (
                        <div className="overflow-x-auto w-full">
                            <table className="w-full text-left min-w-[600px]">
                                <thead className="bg-neutral-50 border-b border-neutral-100">
                                    <tr>
                                        {['Audited Date', 'SBU', 'Expected Total', 'Verified OCR', 'Variance', 'Status', 'Actions'].map((label, i) => (
                                            <th key={label} className={`px-7 py-5 font-black text-neutral-400 uppercase tracking-wider text-[10px] ${i === 6 ? 'text-right' : ''}`}>
                                                {label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-neutral-50">
                                    {/* Removed Admin/Accountant placeholder rows per user request */}
                                    {currentHistories.map((session, i) => {
                                        const varVal = session.totals.variance;
                                        const isNegative = varVal < 0;
                                        const isPositive = varVal > 0;
                                        const hasDelayedSlips = (session.uploaded_slips || []).some(s => s.is_delayed);

                                        return (
                                            <tr key={`${session.date}_${session.sbu}_${i}`} className="hover:bg-neutral-50/50 transition-colors">
                                                <td className="px-7 py-5">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <p className="font-black text-neutral-900 text-sm tracking-tight">{session.date}</p>
                                                        {hasDelayedSlips && (
                                                            <span
                                                                className="inline-flex items-center gap-1 px-2 py-0.5 bg-red-50 text-[#ee1c24] border border-red-200 rounded-md text-[9px] font-black uppercase tracking-wider shadow-sm"
                                                                title="This session contains late-uploaded slips"
                                                            >
                                                                <Flag size={10} className="fill-current text-[#ee1c24]" />
                                                                Late Slips
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="text-[9px] text-neutral-400 font-black uppercase tracking-wider mt-0.5">Auditor: {session.auditor_id}</p>
                                                </td>
                                                <td className="px-7 py-5">
                                                    <span className={`inline-flex items-center px-2.5 py-1 text-[10px] font-black uppercase tracking-wider rounded-lg border ${getSbuBadgeStyle(session)}`}>
                                                        {getSbuLabel(session)}
                                                    </span>
                                                </td>
                                                <td className="px-7 py-5 text-sm font-black text-neutral-900 font-mono">
                                                    LKR {(session.totals?.declared_ledger ?? session.totals?.expected_revenue ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-7 py-5 text-sm font-bold text-neutral-600 font-mono">
                                                    LKR {(session.totals?.verified_ocr || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className={`px-7 py-5 text-sm font-black font-mono ${isNegative ? 'text-[#ee1c24]' : isPositive ? 'text-emerald-600' : 'text-neutral-400'}`}>
                                                    {isPositive && "+"}LKR {(varVal || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="px-7 py-5">
                                                    {session.status === 'RECONCILED' && (
                                                        <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-600 border border-emerald-100 text-[10px] font-black uppercase tracking-wider rounded-lg">
                                                            <CheckCircle2 size={11} aria-hidden="true" /> Verified
                                                        </span>
                                                    )}
                                                    {session.status === 'DISCREPANCY' && (
                                                        <span className="erp-badge bg-red-50 text-[#ee1c24] border-red-200">
                                                            <AlertTriangle size={11} aria-hidden="true" /> Discrepancy
                                                        </span>
                                                    )}
                                                    {session.status === 'SETTLED' && (
                                                        <span className="erp-badge bg-neutral-100 text-neutral-800 border-neutral-300">
                                                            <CheckCircle2 size={11} aria-hidden="true" /> Settled
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-7 py-5 text-right">
                                                    <button
                                                        onClick={() => {
                                                            const initialPayments = {};
                                                            (session.breakdown || []).forEach(inv => {
                                                                initialPayments[inv.invoice_id] = inv.allocations || {};
                                                            });
                                                            setHistoryPayments(initialPayments);
                                                            setSelectedSession(session);
                                                        }}
                                                        className="px-4 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl font-black text-[10px] uppercase tracking-widest transition-colors shadow-sm"
                                                    >
                                                        Review Session
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {totalHistoryPages > 1 && (
                        <div className="flex items-center justify-center gap-2 mt-8">
                            <button
                                onClick={() => { setHistoryCurrentPage(prev => Math.max(prev - 1, 1)); fetchHistory(Math.max(historyCurrentPage - 1, 1)); }}
                                disabled={historyCurrentPage === 1}
                                className="w-8 h-8 rounded-full border border-neutral-200 flex items-center justify-center text-neutral-600 hover:bg-neutral-50 disabled:opacity-50 transition-colors"
                            >
                                <ChevronLeft className="w-4 h-4" />
                            </button>

                            <span className="text-[10px] font-black text-neutral-500 uppercase tracking-widest px-4">
                                Page {historyCurrentPage} of {totalHistoryPages}
                            </span>

                            <button
                                onClick={() => { setHistoryCurrentPage(prev => Math.min(prev + 1, totalHistoryPages)); fetchHistory(Math.min(historyCurrentPage + 1, totalHistoryPages)); }}
                                disabled={historyCurrentPage === totalHistoryPages}
                                className="w-8 h-8 rounded-full border border-neutral-200 flex items-center justify-center text-neutral-600 hover:bg-neutral-50 disabled:opacity-50 transition-colors"
                            >
                                <ChevronRight className="w-4 h-4" />
                            </button>
                        </div>
                    )}
                </div>
            </div>


            {/* Reconciliation Session Review Modal */}
            <AnimatePresence>
                {selectedSession && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                        {/* Backdrop */}
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            onClick={() => setSelectedSession(null)}
                            className="absolute inset-0 bg-neutral-900/40 backdrop-blur-sm"
                        />

                        {/* Modal Container */}
                        <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 10 }}
                            className="relative w-[95vw] md:w-full max-w-7xl bg-neutral-50 rounded-xl shadow-xl border border-neutral-200 overflow-hidden flex flex-col max-h-[92vh]"
                        >
                            {/* Sticky Header Simulation */}
                            <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between shrink-0 sticky top-0 z-20">
                                <div>
                                    <h1 className="text-lg font-semibold text-slate-900">Reviewing Session</h1>
                                    <p className="text-sm text-slate-500">{selectedSession.date} &bull; {getSbuLabel(selectedSession)}</p>
                                </div>
                                <div className="flex items-center gap-4">
                                    {(() => {
                                        const varVal = selectedSession.totals?.variance ?? 0;
                                        const isNegative = varVal < 0;
                                        const isPositive = varVal > 0;
                                        return (
                                            <div className="hidden md:flex flex-col items-end mr-4">
                                                <span className="text-[10px] uppercase font-semibold text-slate-400 tracking-wider">Total Variance</span>
                                                <span className={`text-sm font-bold ${isNegative ? 'text-rose-600' : isPositive ? 'text-emerald-600' : 'text-slate-600'}`}>
                                                    {isPositive && '+'}{varVal === 0 ? '0.00' : `LKR ${varVal.toLocaleString(undefined, { minimumFractionDigits: 2 })}`}
                                                </span>
                                            </div>
                                        );
                                    })()}

                                    {selectedSession.status === 'RECONCILED' && (
                                        <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-full flex items-center gap-2">
                                            <span className="w-2 h-2 bg-emerald-500 rounded-full shadow-[0_0_8px_rgba(16,185,129,0.5)]"></span>
                                            <span className="text-emerald-700 font-semibold text-xs tracking-wide">Verified</span>
                                        </div>
                                    )}
                                    {selectedSession.status === 'DISCREPANCY' && (
                                        <div className="px-3 py-1.5 bg-rose-50 border border-rose-200 rounded-full flex items-center gap-2">
                                            <span className="w-2 h-2 bg-rose-500 rounded-full animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.5)]"></span>
                                            <span className="text-rose-700 font-semibold text-xs tracking-wide">Discrepancy</span>
                                        </div>
                                    )}
                                    {selectedSession.status === 'SETTLED' && (
                                        <div className="px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-full flex items-center gap-2">
                                            <span className="w-2 h-2 bg-blue-500 rounded-full shadow-[0_0_8px_rgba(59,130,246,0.5)]"></span>
                                            <span className="text-blue-700 font-semibold text-xs tracking-wide">Settled</span>
                                        </div>
                                    )}
                                    <button
                                        onClick={() => setSelectedSession(null)}
                                        className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-700 rounded-xl transition-colors ml-2"
                                    >
                                        <X size={20} />
                                    </button>
                                </div>
                            </div>

                            {/* Tab Navigation */}
                            <div className="bg-white border-b border-slate-200 px-6 pt-2 flex overflow-x-auto custom-scrollbar shrink-0 gap-2">
                                <button
                                    onClick={() => setActiveModalTab('breakdown')}
                                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeModalTab === 'breakdown' ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}`}
                                >
                                    <LayoutList size={16} />
                                    Daily Breakdown
                                </button>
                                <button
                                    onClick={() => setActiveModalTab('slips')}
                                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeModalTab === 'slips' ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}`}
                                >
                                    <FileImage size={16} />
                                    Evidence Slips
                                    <span className="ml-1 bg-slate-100 text-slate-600 py-0.5 px-2 rounded-full text-[10px] font-bold">{filterSlipsByBranch(selectedSession.uploaded_slips || []).length}</span>
                                </button>
                                <button
                                    onClick={() => setActiveModalTab('exceptions')}
                                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${activeModalTab === 'exceptions' ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}`}
                                >
                                    <AlertTriangle size={16} />
                                    Exceptions & Surplus
                                    {getFilteredIssues(selectedSession).filter(i => i.status !== 'RESOLVED').length > 0 && (
                                        <span className="ml-1 bg-rose-100 text-rose-600 py-0.5 px-2 rounded-full text-[10px] font-bold">
                                            {getFilteredIssues(selectedSession).filter(i => i.status !== 'RESOLVED').length}
                                        </span>
                                    )}
                                </button>
                            </div>

                            {/* Content Area */}
                            <div className="flex-1 min-h-0 overflow-y-auto p-4 md:p-8 bg-slate-50">

                                {/* TAB 1: Daily Breakdown */}
                                {activeModalTab === 'breakdown' && (
                                    <div className="space-y-6 max-w-7xl mx-auto w-full">
                                        {/* Allocations Card */}
                                        <div className="space-y-4">
                                            <h2 className="text-sm font-semibold text-slate-600 uppercase tracking-wider flex items-center justify-between">
                                                Daily Breakdown
                                                {isHistorySaving && <span className="text-xs text-blue-600 animate-pulse normal-case">Saving...</span>}
                                            </h2>
                                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                                                <div className="overflow-x-auto custom-scrollbar">
                                                    <table className="w-full text-left text-sm whitespace-nowrap">
                                                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                                                            <tr>
                                                                <th className="px-4 py-3 font-semibold">Invoice No</th>
                                                                <th className="px-4 py-3 font-semibold">Manager</th>
                                                                <th className="px-4 py-3 font-semibold text-right">Cash</th>
                                                                <th className="px-4 py-3 font-semibold text-right">Card</th>
                                                                <th className="px-4 py-3 font-semibold text-right">AMEX</th>
                                                                <th className="px-4 py-3 font-semibold text-right">Credit</th>
                                                                <th className="px-4 py-3 font-semibold text-right flex-shrink-0 min-w-[90px]">Driver Comm.</th>
                                                                <th className="px-4 py-3 font-semibold text-right">Cancel</th>
                                                                <th className="px-4 py-3 font-semibold text-right text-slate-900">Total</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100">
                                                            {(selectedSession.breakdown || [])
                                                                .filter(inv => {
                                                                    if (selectedSession.sbu === 'spareparts' && !hasFullAccess(user) && user !== 'spareparts@kth') {
                                                                        return isInvoiceEditable(inv.manager_name);
                                                                    }
                                                                    return true;
                                                                })
                                                                .map(inv => {
                                                                    const isEditable = (selectedSession.status === 'DISCREPANCY' || selectedSession.status === 'DRAFT' || selectedSession.status === 'LOCKED') && isInvoiceEditable(inv.manager_name);
                                                                    const handleInputChange = (method, val) => {
                                                                        setHistoryPayments(prev => ({
                                                                            ...prev,
                                                                            [inv.invoice_id]: {
                                                                                ...(prev[inv.invoice_id] || {}),
                                                                                [method]: val
                                                                            }
                                                                        }));
                                                                    };
                                                                    const renderCell = (method) => {
                                                                        if (!isEditable) {
                                                                            return (historyPayments[inv.invoice_id]?.[method] || 0).toLocaleString(undefined, { minimumFractionDigits: 2 });
                                                                        }
                                                                        return (
                                                                            <input
                                                                                type="number"
                                                                                min="0"
                                                                                step="0.01"
                                                                                className="w-16 sm:w-[72px] text-right bg-transparent border border-transparent hover:border-neutral-200 focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/10 rounded-lg px-2 py-1.5 outline-none transition-all no-spinner font-bold shadow-sm"
                                                                                value={historyPayments[inv.invoice_id]?.[method] || ''}
                                                                                onChange={(e) => handleInputChange(method, e.target.value)}
                                                                                placeholder="0.00"
                                                                            />
                                                                        );
                                                                    };

                                                                    return (
                                                                        <tr key={inv.invoice_id} className="hover:bg-neutral-50/80 transition-colors group">
                                                                            <td className="px-3 py-3.5 font-mono">{inv.invoice_id}</td>
                                                                            <td className="px-3 py-3.5 font-bold text-neutral-500 uppercase">{inv.manager_name || 'N/A'}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('cash')}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('card')}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('amex')}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('credit')}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('driver_commission')}</td>
                                                                            <td className="px-3 py-3.5 text-right font-mono">{renderCell('cancel')}</td>
                                                                            <td className={`px-3 py-3.5 text-right font-mono text-xs font-black transition-colors ${(() => {
                                                                                const p = historyPayments[inv.invoice_id] || {};
                                                                                const rowTotal = (
                                                                                    (parseFloat(p.cash) || 0) +
                                                                                    (parseFloat(p.card) || 0) +
                                                                                    (parseFloat(p.amex) || 0) +
                                                                                    (parseFloat(p.credit) || 0) +
                                                                                    (parseFloat(p.driver_commission) || 0) +
                                                                                    (parseFloat(p.cancel) || 0)
                                                                                );
                                                                                return Math.abs(rowTotal - inv.total_amount) <= 0.01;
                                                                            })() ? 'text-emerald-600 bg-emerald-50/30' : 'text-neutral-400'}`}>
                                                                                <div className="flex items-center justify-end gap-2">
                                                                                    {(() => {
                                                                                        const p = historyPayments[inv.invoice_id] || {};
                                                                                        const rowTotal = (
                                                                                            (parseFloat(p.cash) || 0) +
                                                                                            (parseFloat(p.card) || 0) +
                                                                                            (parseFloat(p.amex) || 0) +
                                                                                            (parseFloat(p.credit) || 0) +
                                                                                            (parseFloat(p.driver_commission) || 0) +
                                                                                            (parseFloat(p.cancel) || 0)
                                                                                        );
                                                                                        return Math.abs(rowTotal - inv.total_amount) <= 0.01;
                                                                                    })() && <span className="text-emerald-500 animate-in zoom-in duration-300">âœ“</span>}
                                                                                    {(inv.total_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                                                </div>
                                                                            </td>
                                                                        </tr>
                                                                    );
                                                                })}
                                                        </tbody>
                                                    </table>
                                                </div>
                                                <SparepartsTable breakdown={selectedSession.spareparts_breakdown} getSbuLabel={getSbuLabel} session={selectedSession} />
                                                {(selectedSession.status === 'DISCREPANCY' || selectedSession.status === 'DRAFT' || selectedSession.status === 'LOCKED') && (() => {
                                                    const hasHistoryTableMismatch = (selectedSession.breakdown || [])
                                                        .filter(inv => {
                                                            if (selectedSession.sbu === 'spareparts' && !hasFullAccess(user) && user !== 'spareparts@kth') {
                                                                return isInvoiceEditable(inv.manager_name);
                                                            }
                                                            return true;
                                                        })
                                                        .some(inv => {
                                                            const p = historyPayments[inv.invoice_id] || {};
                                                            const rowTotal = (
                                                                (parseFloat(p.cash) || 0) +
                                                                (parseFloat(p.card) || 0) +
                                                                (parseFloat(p.amex) || 0) +
                                                                (parseFloat(p.credit) || 0) +
                                                                (parseFloat(p.driver_commission) || 0) +
                                                                (parseFloat(p.cancel) || 0)
                                                            );
                                                            return Math.abs(rowTotal - inv.total_amount) > 0.01;
                                                        });
                                                    const isSaveDisabled = isHistorySaving || hasHistoryTableMismatch;

                                                    return (
                                                        <div className="px-5 py-4 bg-neutral-50 border-t border-neutral-100 flex justify-end">
                                                            <button
                                                                onClick={handleHistoryEditSubmit}
                                                                disabled={isSaveDisabled}
                                                                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-black text-[10px] uppercase tracking-widest rounded-xl transition-all shadow-md hover:shadow-lg disabled:opacity-50 flex items-center gap-2"
                                                            >
                                                                {isHistorySaving ? 'Saving...' : 'Save Table Updates'}
                                                            </button>
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {/* TAB 2: Evidence Slips */}
                                {activeModalTab === 'slips' && (
                                    <div className="space-y-6 max-w-7xl mx-auto w-full">
                                        {/* Evidence Slips Card */}
                                        <div className="space-y-4">
                                            <h2 className="text-sm font-semibold text-slate-600 uppercase tracking-wider">Deposited Evidence Slips</h2>
                                            {filterSlipsByBranch(selectedSession.uploaded_slips || []).length === 0 ? (
                                                <p className="text-xs font-bold text-neutral-400 italic">No physical slips were uploaded for this date.</p>
                                            ) : (
                                                <div className="space-y-6">
                                                    {Object.entries(
                                                        filterSlipsByBranch(selectedSession.uploaded_slips || []).reduce((acc, slip) => {
                                                            const pm = slip.payment_method ? slip.payment_method.toUpperCase() : "UNKNOWN";
                                                            let category = pm;
                                                            const invId = slip.invoice_id || slip.reference_no;
                                                            if (pm === "CANCEL" && invId) {
                                                                category = `Cancel - ${invId}`;
                                                            }
                                                            if (!acc[category]) acc[category] = [];
                                                            acc[category].push(slip);
                                                            return acc;
                                                        }, {})
                                                    ).map(([category, slips]) => {
                                                        const isCancelCat = category.startsWith('CANCEL') || category.startsWith('Cancel');
                                                        const isCardOrAmex = category === 'CARD' || category === 'AMEX';
                                                        let categoryWarning = null;

                                                        if (isCancelCat) {
                                                            const targetInvoiceId = category.includes('-') ? category.split('-')[1].trim() : null;
                                                            const cancelRowCount = targetInvoiceId ? 1 : (selectedSession.breakdown || []).filter(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0).length;
                                                            const formattedSlips = slips.map(s => ({
                                                                extractedAmount: s.extracted_amount,
                                                                vehicleNo: s.vehicle_no,
                                                                referenceNo: s.reference_no,
                                                                slipId: s.slip_id,
                                                                file: { name: s.filename },
                                                                fileHash: s.file_hash,
                                                                date: s.date
                                                            }));
                                                            const validation = validateCancelSlips(formattedSlips, cancelRowCount);

                                                            const entered = targetInvoiceId
                                                                ? (parseFloat((selectedSession.breakdown || []).find(inv => inv.invoice_id === targetInvoiceId)?.allocations?.cancel) || 0)
                                                                : (selectedSession.breakdown || []).reduce((sum, inv) => sum + (parseFloat(inv.allocations?.cancel) || 0), 0);
                                                            const ocr = formattedSlips.reduce((sum, f) => sum + (parseFloat(f.extractedAmount) || 0), 0) / 2.0;
                                                            const isLedgerMatched = ocr > 0 && Math.abs(entered - ocr) < 0.01;

                                                            if (isSettlementLoading) {
                                                                categoryWarning = null;
                                                            } else {
                                                                categoryWarning = !validation.isValid && slips.length > 0
                                                                    ? validation.reason
                                                                    : (slips.length === (2 * cancelRowCount) && !isLedgerMatched
                                                                        ? `Amount mismatch: Slips show LKR ${ocr.toLocaleString(undefined, { minimumFractionDigits: 2 })} but ledger expects LKR ${entered.toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                                                                        : null);
                                                            }
                                                        } else if (isCardOrAmex) {
                                                            if (isSettlementLoading) {
                                                                categoryWarning = null;
                                                            } else {
                                                                for (const slip of slips) {
                                                                    if (slip.account_no) {
                                                                        const isTransfer = (slip.account_no.startsWith('To ') || slip.account_no.startsWith('From ')) || (slip.filename && slip.filename.includes('transfer_'));
                                                                        if (!isTransfer) {
                                                                            const validation = validateAccount(selectedSession.sbu || 'borella', category.toLowerCase(), slip.account_no, allowedAccounts);
                                                                            if (!validation.isValid) {
                                                                                categoryWarning = `Account Mismatch: Slip "${slip.filename}" is for ${validation.reason.toLowerCase()}`;
                                                                                break;
                                                                            }
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }

                                                        return (
                                                            <div key={category} className="space-y-3">
                                                                <div className="flex items-center gap-2 border-b border-neutral-100 pb-2">
                                                                    <span className="text-[9px] font-black text-blue-600 tracking-widest bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-full">
                                                                        {(category.startsWith('Cancel'))
                                                                            ? category
                                                                            : category.replace('_', ' ').toUpperCase()}
                                                                    </span>
                                                                    <span className="text-[8px] font-black text-neutral-400 uppercase tracking-widest">
                                                                        ({slips.length} {slips.length === 1 ? 'Slip' : 'Slips'})
                                                                    </span>
                                                                </div>

                                                                {categoryWarning && (
                                                                    <div className="px-4 py-2.5 bg-amber-50 border-2 border-amber-200 rounded-xl text-amber-700 text-[10px] font-black uppercase tracking-widest shadow-sm flex items-start gap-1.5">
                                                                        <AlertCircle size={14} className="shrink-0 mt-0.5" />
                                                                        <span className="leading-snug">{categoryWarning}</span>
                                                                    </div>
                                                                )}
                                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                                    {slips.map(slip => (
                                                                        <div
                                                                            key={slip.slip_id}
                                                                            onClick={() => {
                                                                                if (slip.url) {
                                                                                    setPreviewSlip(slip);
                                                                                }
                                                                            }}
                                                                            className={`p-4 border rounded-2xl flex flex-col justify-between hover:border-neutral-300 transition-all cursor-pointer hover:shadow-md active:scale-[0.98] ${
                                                                                slip.is_delayed
                                                                                    ? 'border-red-200 bg-red-50/15 shadow-sm shadow-red-500/5'
                                                                                    : slip.is_settlement
                                                                                    ? 'border-blue-200 bg-blue-50/20 shadow-sm shadow-blue-500/5'
                                                                                    : 'border-neutral-100 bg-neutral-50/50'
                                                                            }`}
                                                                        >
                                                                            <div>
                                                                                <div className="flex justify-between items-start gap-2">
                                                                                    <p className="text-xs font-black text-neutral-800 truncate flex-1 hover:text-[#ee1c24] transition-colors" title="Preview Slip">
                                                                                        {slip.filename}
                                                                                    </p>
                                                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                                                        {slip.is_delayed && (
                                                                                            <>
                                                                                                <span
                                                                                                    className="inline-flex items-center gap-1 text-[9px] font-black text-white bg-[#ee1c24] px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0"
                                                                                                    title="Delayed Upload (Past 11:00 AM Cutoff)"
                                                                                                >
                                                                                                    <Flag size={9} className="fill-current" />
                                                                                                    Delayed
                                                                                                </span>
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={(e) => {
                                                                                                        e.stopPropagation();
                                                                                                        setActiveDelayReasonSlip(slip);
                                                                                                    }}
                                                                                                    className="p-1.5 rounded-lg bg-red-50 text-[#ee1c24] hover:bg-red-100 border border-red-200 transition-all"
                                                                                                    title="View Delay Reason"
                                                                                                >
                                                                                                    <MessageSquare size={12} />
                                                                                                </button>
                                                                                            </>
                                                                                        )}
                                                                                        {slip.is_settlement && (
                                                                                            <span className="text-[10px] font-black text-white bg-blue-600 px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0">Settlement</span>
                                                                                        )}
                                                                                        <button
                                                                                            type="button"
                                                                                            onClick={(e) => {
                                                                                                e.stopPropagation();
                                                                                                handleDeleteHistorySlip(selectedSession.date, slip.slip_id);
                                                                                            }}
                                                                                            className="text-neutral-400 hover:text-red-600 hover:bg-red-50 p-1 rounded-lg transition-all"
                                                                                            title="Delete Slip"
                                                                                        >
                                                                                            <Trash2 size={12} />
                                                                                        </button>
                                                                                    </div>
                                                                                </div>
                                                                                <p className="text-[9px] font-black text-blue-500 uppercase tracking-widest mt-1">Category: {slip.payment_method}</p>
                                                                                {(slip.performed_by_name || slip.uploaded_by_name) ? (
                                                                                    <p className="text-[9px] font-black text-neutral-500 uppercase tracking-widest mt-1">
                                                                                        {slip.performed_by_name ? 'Transferred by' : 'Uploaded by'} {slip.performed_by_name || slip.uploaded_by_name}
                                                                                        {slip.performed_at ? ` on ${new Date(slip.performed_at).toLocaleString()}` : ''}
                                                                                    </p>
                                                                                ) : ((slip.is_settlement || String(slip.slip_id || '').startsWith('transfer-')) && (
                                                                                    <p className="text-[9px] font-bold text-neutral-400 italic mt-1">Not recorded (before tracking)</p>
                                                                                ))}
                                                                                {(category.startsWith('CREDIT') || category.startsWith('CANCEL') || category.startsWith('Credit') || category.startsWith('Cancel')) && (
                                                                                    <p className="text-[9px] font-black text-amber-600 uppercase tracking-widest mt-1">Invoice No: {slip.invoice_id || slip.reference_no || 'N/A'}</p>
                                                                                )}
                                                                            </div>
                                                                            <div className="mt-4 flex items-center justify-between">
                                                                                <span className="text-[9px] text-neutral-400 font-bold">{new Date(slip.uploaded_at).toLocaleDateString()}</span>
                                                                                <span className="text-sm font-black text-neutral-900 font-mono">LKR {(slip.extracted_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* TAB 3: Exceptions & Surplus */}
                                {activeModalTab === 'exceptions' && (
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start max-w-7xl mx-auto w-full">

                                        {/* Exceptions registry */}
                                        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
                                            <h2 className="text-sm font-semibold text-slate-600 uppercase tracking-wider mb-2">Exceptions Registry</h2>
                                            {getFilteredIssues(selectedSession).length === 0 ? (
                                                <div className="flex items-center gap-2 text-emerald-600">
                                                    <span>âœ“</span>
                                                    <p className="text-xs font-black uppercase tracking-wide">No discrepancy issues found.</p>
                                                </div>
                                            ) : (
                                                <div className="space-y-6 max-h-[58vh] overflow-y-auto pr-2 custom-scrollbar">
                                                    {getFilteredIssues(selectedSession).map(issue => {
                                                        const isNegative = issue.variance < 0;
                                                        return (
                                                            <div key={issue.issue_id} className="p-5 rounded-2xl border-2 border-neutral-200 bg-neutral-100/50 space-y-4 shadow-sm">
                                                                <div className="flex justify-between items-start">
                                                                    <div>
                                                                        <span className="text-[10px] font-black text-neutral-800 uppercase tracking-wide">{issue.payment_method} Exception</span>
                                                                        <p className="text-[8px] font-mono text-neutral-400 mt-0.5">ID: {issue.issue_id}</p>
                                                                    </div>
                                                                    <span className={`text-[8px] font-black uppercase px-2 py-0.5 rounded-full ${issue.status === 'RESOLVED' ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-[#ee1c24]'
                                                                        }`}>
                                                                        {issue.status}
                                                                    </span>
                                                                </div>

                                                                <div className="grid grid-cols-2 gap-2 text-[9px] text-neutral-600 font-bold">
                                                                    <p>Expected: <span className="font-black text-neutral-800 font-mono">{(issue.expected_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span></p>
                                                                    <p>Verified: <span className="font-black text-neutral-800 font-mono">
                                                                        {issue.status === 'RESOLVED' && issue.original_verified_amount !== undefined ? (
                                                                            <span>
                                                                                <span className="line-through text-neutral-400 mr-1.5">{(issue.original_verified_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                                                                <span className="text-emerald-600">{(issue.verified_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                                                                            </span>
                                                                        ) : (
                                                                            (issue.verified_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })
                                                                        )}
                                                                    </span></p>
                                                                </div>

                                                                <div className={`mt-2 p-2.5 rounded-lg flex items-center justify-between border ${issue.status === 'RESOLVED' ? 'bg-emerald-50/50 border-emerald-100 text-emerald-700' : (isNegative ? 'bg-red-50/50 border-red-100 text-[#ee1c24]' : 'bg-emerald-50/50 border-emerald-100 text-emerald-700')}`}>
                                                                    <span className="text-[10px] font-black uppercase tracking-widest">Variance</span>
                                                                    <span className="text-sm font-black font-mono">
                                                                        {issue.status === 'RESOLVED' ? (
                                                                            <span className="flex items-center gap-1.5">0.00 <span className="text-[9px] font-bold text-emerald-600/70 uppercase tracking-widest">(Settled)</span></span>
                                                                        ) : (
                                                                            `${isNegative ? "" : "+"}${(issue.variance || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`
                                                                        )}
                                                                    </span>
                                                                </div>

                                                                {/* Settle Form if Unresolved */}
                                                                {issue.status === 'UNRESOLVED' && (!isNegative === false || issue.payment_method.toLowerCase().includes('cancel')) && (
                                                                    <form onSubmit={(e) => {
                                                                        e.preventDefault();
                                                                        const note = e.target.elements.note.value;
                                                                        const files = e.target.elements.files.files;
                                                                        if (issue.payment_method.toLowerCase().includes('cancel')) {
                                                                            const cancelRowCount = (selectedSession.breakdown || []).filter(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0).length;
                                                                            const expectedCount = 2 * cancelRowCount;
                                                                            const currentFilesCount = (selectedSession.uploaded_slips || []).filter(s => s.payment_method?.toLowerCase() === 'cancel').length;

                                                                            if (files.length === 0) {
                                                                                showToast("Cancellation settlement requires attaching document evidence.", 'error');
                                                                                return;
                                                                            }
                                                                            if (currentFilesCount + files.length > expectedCount) {
                                                                                showToast(`Cannot upload more than ${expectedCount} documents for cancellation. Currently has ${currentFilesCount} file(s).`, 'error');
                                                                                return;
                                                                            }
                                                                        }
                                                                        handleSettleIssue(selectedSession.date, issue.issue_id, "SETTLED", note, files);
                                                                    }} className="border-t border-neutral-100 pt-4 mt-4 space-y-4">
                                                                        <div className="space-y-1.5">
                                                                            <span className="text-[9px] font-black text-neutral-400 uppercase tracking-wider block">Settle Exception</span>
                                                                            <textarea name="note" required placeholder="Enter resolution explanation..." className="w-full border border-neutral-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 rounded-xl px-3 py-2.5 text-xs font-bold outline-none transition-all shadow-sm h-20 resize-none" />
                                                                        </div>

                                                                        <div className="space-y-1">
                                                                            <span className="text-[9px] font-black text-neutral-400 uppercase tracking-wider block">Evidence Documents / Images</span>
                                                                            <div className="border border-dashed border-neutral-200 hover:border-blue-500 rounded-xl p-3.5 bg-neutral-50/50 hover:bg-blue-50/5 transition-all flex flex-col items-center justify-center cursor-pointer relative group">
                                                                                <Upload className="text-neutral-400 group-hover:text-blue-500 mb-1 transition-colors" size={16} />
                                                                                <span className="text-[8px] font-black text-neutral-400 group-hover:text-blue-500 uppercase tracking-wider">
                                                                                    {settlementFiles[issue.issue_id]?.length > 0
                                                                                        ? `${settlementFiles[issue.issue_id].length} files selected`
                                                                                        : "Click or drag files to attach"}
                                                                                </span>
                                                                                {settlementFiles[issue.issue_id]?.length > 0 && (
                                                                                    <span className="text-[8px] font-black uppercase mt-1 text-blue-500 bg-blue-50 px-2 py-0.5 rounded-full animate-pulse">
                                                                                        {settlementFiles[issue.issue_id].length} Slips
                                                                                    </span>
                                                                                )}
                                                                                <input
                                                                                    type="file"
                                                                                    multiple
                                                                                    name="files"
                                                                                    accept="image/*,application/pdf"
                                                                                    onChange={(e) => {
                                                                                        const files = Array.from(e.target.files);
                                                                                        if (issue.payment_method.toLowerCase().includes('cancel')) {
                                                                                            const cancelRowCount = (selectedSession.breakdown || []).filter(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0).length;
                                                                                            const expectedCount = 2 * cancelRowCount;
                                                                                            const currentFilesCount = (selectedSession.uploaded_slips || []).filter(s => s.payment_method?.toLowerCase().includes('cancel')).length;
                                                                                            if (currentFilesCount + files.length > expectedCount) {
                                                                                                showToast(`Cannot upload more than ${expectedCount} documents for cancellation. Currently has ${currentFilesCount} file(s).`, 'error');
                                                                                                e.target.value = '';
                                                                                                return;
                                                                                            }
                                                                                        }
                                                                                        setSettlementFiles(prev => ({
                                                                                            ...prev,
                                                                                            [issue.issue_id]: files
                                                                                        }));
                                                                                    }}
                                                                                    className="absolute inset-0 opacity-0 cursor-pointer"
                                                                                />
                                                                            </div>
                                                                        </div>
                                                                        <button
                                                                            type="submit"
                                                                            disabled={isSettlementLoading || !settlementFiles[issue.issue_id] || settlementFiles[issue.issue_id].length === 0}
                                                                            className={`w-full py-2 text-white rounded-lg font-black text-[9px] uppercase tracking-widest transition-colors shadow-md active:scale-95 flex items-center justify-center gap-2 ${isSettlementLoading || !settlementFiles[issue.issue_id] || settlementFiles[issue.issue_id].length === 0 ? 'bg-neutral-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700'}`}
                                                                        >
                                                                            {isSettlementLoading ? (
                                                                                <>
                                                                                    <svg className="animate-spin h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                                                    </svg>
                                                                                    <span>Analyzing Evidence...</span>
                                                                                </>
                                                                            ) : (
                                                                                "Submit Settlement Action"
                                                                            )}
                                                                        </button>
                                                                    </form>
                                                                )}

                                                                {/* Resolution Log if Resolved */}
                                                                {issue.status === 'RESOLVED' && (
                                                                    <div className="border-t border-neutral-100 pt-3 mt-3 space-y-2 text-[9px] font-bold text-neutral-500 bg-neutral-50 p-2.5 rounded-lg border border-neutral-100">
                                                                        <span className="text-[8px] font-black text-neutral-400 uppercase block tracking-widest mb-1">RESOLUTION JOURNAL</span>
                                                                        <p className="italic leading-normal font-medium text-neutral-600 bg-white p-1.5 rounded border border-neutral-100">"{issue.resolution_note}"</p>

                                                                        {issue.resolution_documents && issue.resolution_documents.length > 0 && (
                                                                            <div className="mt-2.5 pt-2 border-t border-neutral-200/50">
                                                                                <span className="text-[8px] font-black text-neutral-400 uppercase tracking-widest block mb-1">Resolution Documents ({issue.resolution_documents.length})</span>
                                                                                <div className="space-y-1">
                                                                                    {issue.resolution_documents.map((doc, idx) => {
                                                                                        const isImg = doc.filename.toLowerCase().match(/\.(png|jpe?g|gif|webp|svg)$/);
                                                                                        return (
                                                                                            <div
                                                                                                key={idx}
                                                                                                onClick={() => setPreviewSlip({ filename: doc.filename, url: doc.url, payment_method: issue.payment_method.toUpperCase(), extracted_amount: Math.abs(issue.original_variance || issue.variance) })}
                                                                                                className="flex items-center gap-2 p-1.5 bg-white border border-neutral-100 rounded-lg hover:border-blue-500 hover:text-blue-600 transition-all cursor-pointer group"
                                                                                            >
                                                                                                {isImg ? (
                                                                                                    <img src={doc.url} alt={doc.filename} className="w-5 h-5 object-cover rounded border border-neutral-100" />
                                                                                                ) : (
                                                                                                    <div className="w-5 h-5 bg-red-50 text-red-500 rounded flex items-center justify-center font-black text-[7px]">PDF</div>
                                                                                                )}
                                                                                                <div className="flex flex-col min-w-0">
                                                                                                    <span className="text-[9px] font-black uppercase tracking-tight truncate max-w-[130px]">{doc.filename}</span>
                                                                                                    {(doc.uploaded_by_name || doc.uploaded_by) && (
                                                                                                        <span className="text-[7px] font-bold text-neutral-400 uppercase tracking-tight">
                                                                                                            by {doc.uploaded_by_name || doc.uploaded_by}
                                                                                                        </span>
                                                                                                    )}
                                                                                                </div>
                                                                                            </div>
                                                                                        );
                                                                                    })}
                                                                                </div>
                                                                            </div>
                                                                        )}

                                                                        <p className="text-[8px] mt-2 font-mono text-neutral-400 font-medium">Resolved: {new Date(issue.resolved_at).toLocaleString()}</p>
                                                                        <p className="text-[8px] mt-1 font-mono text-neutral-500 font-bold uppercase">
                                                                            Settled by: {issue.resolved_by_name || 'Not recorded (before tracking)'}
                                                                        </p>
                                                                        {Array.isArray(issue.settlement_log) && issue.settlement_log.length > 0 && (
                                                                            <div className="mt-2 space-y-0.5">
                                                                                {issue.settlement_log.map((log, li) => (
                                                                                    <p key={li} className="text-[8px] font-mono text-neutral-400">
                                                                                        {new Date(log.at).toLocaleString()} â€¢ {log.by_name || log.by} â€¢ {log.action}{log.amount_added ? ` â€¢ +LKR ${Number(log.amount_added).toLocaleString()}` : ''}
                                                                                    </p>
                                                                                ))}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>

                                        {/* Fund Transfers (who transferred) */}
                                        {Array.isArray(selectedSession.transfers) && selectedSession.transfers.length > 0 && (
                                            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-3 mt-6">
                                                <h2 className="text-sm font-semibold text-slate-600 uppercase tracking-wider flex items-center gap-2">
                                                    <Share2 size={16} /> Fund Transfers
                                                </h2>
                                                <div className="space-y-2">
                                                    {selectedSession.transfers.map((t, ti) => (
                                                        <div key={`${t.transaction_id}-${ti}`} className="text-[10px] font-bold text-neutral-600 bg-neutral-50 border border-neutral-100 rounded-lg px-3 py-2">
                                                            <span className={`font-black uppercase mr-2 ${t.direction === 'OUT' ? 'text-rose-600' : 'text-emerald-600'}`}>{t.direction === 'OUT' ? 'Sent to' : 'Received from'} {t.direction === 'OUT' ? t.to_date : t.from_date}</span>
                                                            {(t.items || []).map(it => `${String(it.method).toUpperCase()} LKR ${Number(it.amount).toLocaleString()}`).join(', ')}
                                                            <span className="block text-[9px] text-neutral-400 mt-0.5">By {t.performed_by_name || t.performed_by} â€¢ {t.performed_at ? new Date(t.performed_at).toLocaleString() : ''}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* Surplus Sharing */}
                                        {(() => {
                                            const surplusIssues = getFilteredIssues(selectedSession).filter(i => i.variance > 0 && i.status !== 'RESOLVED');
                                            if (surplusIssues.length === 0) return null;
                                            const isAccountant = canTransferSurplus(user);
                                            return (
                                                <div className="bg-white border border-rose-200/50 rounded-xl shadow-sm p-6 space-y-4 mt-6">
                                                    <h2 className="text-sm font-semibold text-rose-600 uppercase tracking-wider flex items-center gap-2">
                                                        <Share2 size={16} /> Surplus Transfer Tracker
                                                    </h2>
                                                    <div className="flex flex-wrap gap-2 mb-4">
                                                        {surplusIssues.map(issue => (
                                                            <span key={issue.issue_id} className="text-xs font-black bg-[#ee1c24]/10 text-[#ee1c24] px-3 py-1.5 rounded-lg border border-[#ee1c24]/20">
                                                                {issue.payment_method.toUpperCase()}: LKR {(issue.variance || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                            </span>
                                                        ))}
                                                    </div>
                                                    <div className="relative">
                                                        {!isAccountant && (
                                                            <div className="absolute inset-0 z-10 rounded-xl backdrop-blur-[3px] bg-white/70 flex flex-col items-center justify-center border border-white/50 shadow-[inset_0_0_20px_rgba(0,0,0,0.02)]">
                                                                <div className="bg-white p-3 rounded-full shadow-sm mb-2 border border-rose-100">
                                                                    <Lock size={20} className="text-rose-500" />
                                                                </div>
                                                                <p className="text-[10px] font-black text-neutral-800 uppercase tracking-widest px-6 text-center">Surplus Transfer Restricted</p>
                                                                <p className="text-[9px] font-bold text-neutral-500 mt-1 px-6 text-center max-w-[250px]">Only Accountants are authorized to transfer surplus funds.</p>
                                                            </div>
                                                        )}
                                                        <form onSubmit={handleShareSurplus} className={`bg-neutral-50 p-4 rounded-xl border border-neutral-100 space-y-4 ${!isAccountant ? 'opacity-40 pointer-events-none select-none' : ''}`}>
                                                            <div className="space-y-1">
                                                                <label className="text-[9px] font-black text-neutral-400 uppercase tracking-widest">Target Date</label>
                                                                <input type="date" required value={shareForm.receiverDate} onChange={e => setShareForm({ ...shareForm, receiverDate: e.target.value })} className="w-full border border-neutral-200 focus:border-[#ee1c24] rounded-lg px-2.5 py-1.5 text-xs font-bold outline-none max-w-[200px]" disabled={!isAccountant} />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <label className="text-[9px] font-black text-neutral-400 uppercase tracking-widest border-b border-neutral-200 pb-1 block">Amounts to Transfer</label>
                                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                                                                    {surplusIssues.map(issue => (
                                                                        <div key={issue.issue_id} className="space-y-1 bg-white p-2.5 border border-neutral-200 rounded-lg">
                                                                            <div className="flex justify-between items-center mb-1">
                                                                                <label className="text-[10px] font-black text-neutral-700">{issue.payment_method.toUpperCase()}</label>
                                                                                <span className="text-[9px] font-bold text-neutral-400">Max: {issue.variance}</span>
                                                                            </div>
                                                                            <input
                                                                                type="number"
                                                                                step="0.01"
                                                                                min="0"
                                                                                max={issue.variance}
                                                                                value={shareForm.transfers[issue.payment_method.toLowerCase()] || ''}
                                                                                onChange={e => setShareForm({
                                                                                    ...shareForm,
                                                                                    transfers: { ...shareForm.transfers, [issue.payment_method.toLowerCase()]: e.target.value }
                                                                                })}
                                                                                className="w-full border border-neutral-200 focus:border-[#ee1c24] rounded-lg px-2.5 py-1.5 text-xs font-bold outline-none"
                                                                                placeholder="0.00"
                                                                                disabled={!isAccountant}
                                                                            />
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                            <button type="submit" disabled={isSharing || !isAccountant} className={`w-full py-2.5 text-white rounded-lg font-black text-[10px] uppercase tracking-widest transition-colors shadow-md active:scale-95 flex items-center justify-center gap-2 ${isSharing ? 'bg-neutral-400 cursor-not-allowed' : 'bg-[#ee1c24] hover:bg-red-700'}`}>
                                                                {isSharing ? 'Transferring...' : 'Transfer Funds'}
                                                            </button>
                                                        </form>
                                                    </div>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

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

            {/* Delay Reason Viewer Modal */}
            {activeDelayReasonSlip && (
                <div
                    className="fixed inset-0 z-[260] bg-neutral-900/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
                    onClick={() => setActiveDelayReasonSlip(null)}
                >
                    <div
                        className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-neutral-200 overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="px-5 py-4 bg-red-50/70 border-b border-red-100 flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-red-100 text-[#ee1c24] rounded-xl">
                                    <Flag size={16} className="fill-current" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-black text-neutral-900">Late Upload Reason</h3>
                                    <p className="text-[11px] font-semibold text-neutral-500 truncate max-w-[260px]">
                                        {activeDelayReasonSlip.filename}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setActiveDelayReasonSlip(null)}
                                className="p-1.5 rounded-xl text-neutral-400 hover:text-neutral-700 hover:bg-white/80 transition-colors"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="p-5 space-y-3">
                            <div className="flex items-center justify-between text-xs text-neutral-500">
                                <span>Category: <strong className="text-neutral-800 uppercase">{activeDelayReasonSlip.payment_method}</strong></span>
                                {activeDelayReasonSlip.uploaded_at && (
                                    <span>Uploaded: <strong className="text-neutral-800">{new Date(activeDelayReasonSlip.uploaded_at).toLocaleString()}</strong></span>
                                )}
                            </div>
                            <div className="p-3.5 rounded-xl bg-neutral-50 border border-neutral-200">
                                <span className="text-[10px] font-black uppercase tracking-wider text-neutral-400 block mb-1">
                                    User Comment / Delay Explanation
                                </span>
                                <p className="text-xs font-semibold text-neutral-800 whitespace-pre-wrap leading-relaxed">
                                    {activeDelayReasonSlip.delay_reason || 'No delay reason recorded.'}
                                </p>
                            </div>
                        </div>
                        <div className="px-5 py-3 bg-neutral-50 border-t border-neutral-100 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setActiveDelayReasonSlip(null)}
                                className="px-4 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-colors"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

        </>
    );
};

export default HistorySession;
