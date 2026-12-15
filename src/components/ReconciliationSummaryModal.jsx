'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, AlertTriangle, CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import BrandLogoMark from './BrandLogo';
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';

// Auto-register jspdf-autotable plugin on jsPDF prototype
applyPlugin(jsPDF);

const ReconciliationSummaryModal = ({ isOpen, onClose, data, onFinalCommit }) => {
    const [acknowledged, setAcknowledged] = useState(false);
    const [auditId, setAuditId] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    useEffect(() => {
        if (isOpen) {
            const now = new Date();
            const dateStr = now.toISOString().split('T')[0].replace(/-/g, '');
            const randomId = Math.random().toString(36).substring(2, 6).toUpperCase();
            setAuditId(`AUD-REF-${dateStr}-${randomId}`);
            setAcknowledged(false);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const {
        paymentMethods,
        ledgerTotals,
        ocrTotals,
        totalExpected,
        totalVerified,
        netVariance,
        transactionBreakdown,
        auditMetadata,
        discrepancies
    } = data;

    const isPerfectMatch = netVariance === 0 && (discrepancies?.length || 0) === 0;

    const activeMethods = (paymentMethods || []).filter(m => {
        const ledgerVal = Math.abs(ledgerTotals?.[m.id] || 0);
        const ocrVal = Math.abs(ocrTotals?.[m.id] || 0);
        return ledgerVal > 0.01 || ocrVal > 0.01;
    });

    const handleDownloadPDF = () => {
        try {
            const doc = new jsPDF('p', 'mm', 'a4');
            const fileName = `Audit_Report_${auditMetadata?.selectedDate || 'Statement'}.pdf`;

            const formatAccounting = (val) => {
                if (!val || val === 0) return '-';
                return val < 0 ? `(${(Math.abs(val)).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})})` : val.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2});
            };

            // --- 1. CORPORATE HEADER ---
            doc.setFillColor(30, 58, 138);
            doc.roundedRect(14, 15, 10, 10, 1.5, 1.5, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.text('A', 16.5, 22.2);

            doc.setTextColor(15, 23, 42);
            doc.setFontSize(16);
            doc.text('AUTOLEDGER', 27, 21.5);

            doc.setTextColor(100, 100, 100);
            doc.setFontSize(8);
            doc.text('CORPORATE AUDIT DIVISION', 14, 32);
            doc.setTextColor(0, 0, 0);
            doc.setFontSize(12);
            doc.text('Financial Reconciliation Statement', 14, 38);

            // Spaced Header Grid
            doc.setFontSize(7);
            doc.setTextColor(120, 120, 120);
            doc.text('REFERENCE NUMBER', 105, 18);
            doc.text('FISCAL DATE', 165, 18);
            doc.text('SBU / LOCATION', 105, 28);
            doc.text('AUDIT STATUS', 165, 28);

            doc.setTextColor(0, 0, 0);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8); 
            doc.text(auditId || 'N/A', 105, 22);
            doc.text(auditMetadata?.selectedDate || 'N/A', 165, 22);
            doc.text(auditMetadata?.selectedSbu?.toUpperCase() || 'N/A', 105, 32);
            doc.text(isPerfectMatch ? 'FULLY RECONCILED' : 'UNRECONCILED VARIANCE', 165, 32);

            // --- 2. EXECUTIVE KPI RIBBON ---
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.3);
            doc.line(14, 45, 196, 45);

            const kpiWidth = 55;
            const startX = 14;
            const kpiY = 55;

            const kpis = [
                { label: 'GROSS LEDGER EXPECTED', value: formatAccounting(totalExpected || 0) },
                { label: 'TOTAL EVIDENCE VERIFIED', value: formatAccounting(totalVerified || 0) },
                { label: 'NET SYSTEM VARIANCE', value: formatAccounting(netVariance || 0) }
            ];

            kpis.forEach((kpi, i) => {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(7);
                doc.setTextColor(100, 100, 100);
                doc.text(kpi.label, startX + (i * kpiWidth), kpiY);
                doc.setFontSize(12);
                doc.setTextColor(0, 0, 0);
                doc.text(kpi.value, startX + (i * kpiWidth), kpiY + 7);
            });

            // --- 3. TRANSACTION AUDIT LEDGER ---
            doc.setFontSize(9);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text('INDIVIDUAL TRANSACTION AUDIT AGGREGATE', 14, 75);

            // Prepare headers for ALL payment methods
            const allMethods = paymentMethods || [];
            const methodHeaders = allMethods.map(m => (m.label || '').toUpperCase());

            const transactionData = (transactionBreakdown || []).map(tx => {
                const methodValues = allMethods.map(m => formatAccounting(tx.methodTotals?.[m.id] || 0));
                
                // Determine Branch Scope
                let isScope = true;
                if (auditMetadata?.selectedSbu === 'spareparts' && auditMetadata?.user) {
                     const usr = auditMetadata.user.toLowerCase();
                     const mgr = (tx.manager_name || '').toLowerCase();
                     
                     let branch = 'all';
                     if (usr.includes('borella')) branch = 'borella';
                     else if (usr.includes('maradana')) branch = 'maradana';
                     else if (usr.includes('spareparts')) branch = 'spareparts';
                     else if (usr.includes('panchikawatta') || usr.includes('panchikawaththa')) branch = 'panchikawaththa';
                     
                     if (branch !== 'all') {
                         const match = mgr.match(/\d+/);
                         if (match) {
                             const num = parseInt(match[0], 10);
                             if (branch === 'borella' && (num < 1 || num > 10)) isScope = false;
                             else if (branch === 'maradana' && (num < 11 || num > 20)) isScope = false;
                             else if (branch === 'spareparts' && (num < 21 || num > 30)) isScope = false;
                             // Panchikawatta currently has no distinct numbered manager range in the fallback logic.
                         }
                     }
                }

                const row = [
                    tx.invoice_id || '---',
                    (tx.manager_name || 'UNRECOGNIZED').toUpperCase(),
                    ...methodValues,
                    formatAccounting(tx.total_amount || 0),
                    tx.isReconciled ? 'RECONCILED' : 'UNRECONCILED'
                ];
                row._isScope = isScope;
                return row;
            });

            doc.autoTable({
                startY: 78,
                head: [['INVOICE REF', 'AUTHORIZED MANAGER', ...methodHeaders, 'GROSS TOTAL', 'STATUS']],
                body: transactionData,
                theme: 'plain', // Removing grid theme for strict corporate look
                headStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0], fontSize: 6, fontStyle: 'bold', lineWidth: 0.1, lineColor: [0,0,0] },
                bodyStyles: { fontSize: 6, textColor: [0, 0, 0] },
                columnStyles: {
                    0: { fontStyle: 'bold' },
                    [allMethods.length + 2]: { fontStyle: 'bold', halign: 'right' }, // Gross Total
                },
                didParseCell: (data) => {
                    // Option 1 Dimming Logic
                    if (data.section === 'body') {
                        const isScope = data.row.raw._isScope !== false;
                        if (!isScope) {
                            data.cell.styles.textColor = [150, 150, 150];
                            data.cell.styles.fontStyle = 'italic';
                        } else {
                            data.cell.styles.textColor = [0, 0, 0];
                            data.cell.styles.fontStyle = 'bold';
                        }
                    }

                    // Right align all numeric columns
                    if (data.section === 'body' && data.column.index >= 2 && data.column.index <= allMethods.length + 2) {
                        data.cell.styles.halign = 'right';
                    }
                    if (data.section === 'head' && data.column.index >= 2 && data.column.index <= allMethods.length + 2) {
                        data.cell.styles.halign = 'right';
                    }
                    if (data.section === 'body') {
                        data.cell.styles.lineColor = [200, 200, 200];
                        data.cell.styles.lineWidth = { bottom: 0.1 };
                    }
                },
                margin: { left: 14, right: 14, bottom: 40 },
            });

            // --- 4. ASSET CLASS RECONCILIATION SUMMARY & WIDOW/ORPHAN CONTROL ---
            // A4 page height is 297mm. We need ~90mm for the summary table + signature block.
            let matrixStartY = doc.lastAutoTable.finalY + 15;
            if (297 - matrixStartY < 90) {
                doc.addPage();
                matrixStartY = 25;
            }

            doc.setTextColor(0, 0, 0);
            doc.setFontSize(9);
            doc.setFont('helvetica', 'bold');
            doc.text('ASSET CLASS RECONCILIATION SUMMARY', 14, matrixStartY);

            const matrixData = allMethods.map(m => {
                const ledgerVal = ledgerTotals?.[m.id] || 0;
                const ocrVal = ocrTotals?.[m.id] || 0;
                const diff = ocrVal - ledgerVal;
                let status = 'FULLY RECONCILED';
                if (ledgerVal === 0 && ocrVal === 0) {
                    status = '-';
                } else if (diff !== 0) {
                    if (ledgerVal > 0 && ocrVal === 0) status = 'MISSING EVIDENCE';
                    else if (diff > 0) status = 'SURPLUS DETECTED';
                    else status = 'SHORTFALL DETECTED';
                }
                
                return [
                    (m.label || 'CHANNEL').toUpperCase(),
                    formatAccounting(ledgerVal),
                    formatAccounting(ocrVal),
                    formatAccounting(diff),
                    status
                ];
            });

            // Add total row
            matrixData.push([
                'TOTAL ASSETS',
                formatAccounting(totalExpected || 0),
                formatAccounting(totalVerified || 0),
                formatAccounting(netVariance || 0),
                ''
            ]);

            doc.autoTable({
                startY: matrixStartY + 4,
                head: [['ASSET CLASS / CHANNEL', 'LEDGER POSITION', 'VERIFIED EVIDENCE', 'NET VARIANCE', 'AUDIT STATUS']],
                body: matrixData,
                theme: 'plain',
                headStyles: { textColor: [0, 0, 0], fontSize: 6, fontStyle: 'bold', lineWidth: { top: 0.3, bottom: 0.3 }, lineColor: [0, 0, 0] },
                bodyStyles: { fontSize: 7, textColor: [0, 0, 0] },
                columnStyles: {
                    1: { halign: 'right' },
                    2: { halign: 'right' },
                    3: { halign: 'right' },
                    4: { halign: 'center', fontStyle: 'bold' }
                },
                didParseCell: (data) => {
                    if (data.row.index === matrixData.length - 1) {
                        data.cell.styles.fontStyle = 'bold';
                        // Double underline for totals (simulated with thick border)
                        data.cell.styles.lineWidth = { top: 0.1, bottom: 0.5 }; 
                        data.cell.styles.lineColor = [0, 0, 0];
                    } else if (data.section === 'body') {
                        data.cell.styles.lineWidth = { bottom: 0.1 };
                        data.cell.styles.lineColor = [220, 220, 220];
                    }
                },
                margin: { left: 14, right: 14, bottom: 50 }
            });

            // --- 5. SIGNATURE BLOCK & FOOTER ---
            let finalY = doc.lastAutoTable.finalY + 25;

            // Strict compliance marker
            doc.setFontSize(6);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(150, 150, 150);
            doc.text('--- END OF REPORT ---', 105, finalY - 12, { align: 'center' });

            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.1);
            doc.line(14, finalY - 5, 196, finalY - 5);

            // Prepared By
            doc.line(14, finalY + 15, 64, finalY + 15);
            doc.setFontSize(6);
            doc.setFont('helvetica', 'bold');
            doc.text('PREPARED BY', 39, finalY + 19, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(100, 100, 100);
            doc.text('Cashier / Entry Officer', 39, finalY + 22, { align: 'center' });

            // Reviewed By
            doc.setDrawColor(0, 0, 0);
            doc.line(80, finalY + 15, 130, finalY + 15);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text('REVIEWED BY', 105, finalY + 19, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(100, 100, 100);
            doc.text('Audit Officer', 105, finalY + 22, { align: 'center' });

            // Approved By
            doc.setDrawColor(0, 0, 0);
            doc.line(146, finalY + 15, 196, finalY + 15);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(0, 0, 0);
            doc.text('APPROVED BY', 171, finalY + 19, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setTextColor(100, 100, 100);
            doc.text('Financial Controller', 171, finalY + 22, { align: 'center' });

            // Page Footers (Apply to all pages)
            const pageCount = doc.internal.getNumberOfPages();
            const now = new Date();
            const timestamp = now.toLocaleString();
            
            for (let i = 1; i <= pageCount; i++) {
                doc.setPage(i);
                doc.setDrawColor(200, 200, 200);
                doc.line(14, 282, 196, 282);
                doc.setFontSize(5);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(120, 120, 120);
                doc.text('STRICTLY CONFIDENTIAL · FOR INTERNAL AUDIT PURPOSES ONLY', 14, 286);
                doc.text(`GENERATED: ${timestamp}`, 105, 286, { align: 'center' });
                doc.text(`PAGE ${i} OF ${pageCount}`, 196, 286, { align: 'right' });
            }

            doc.save(fileName);
        } catch (error) {
            console.error('PDF Generation Error:', error);
            alert(`An error occurred while generating the PDF: ${error.message}. Please check if the data is complete.`);
        }
    };

    const handleCommit = async () => {
        if (!isPerfectMatch && !acknowledged) return;
        
        setIsSubmitting(true);
        try {
            await onFinalCommit();
            onClose();
        } catch (error) {
            console.error('Finalization Error:', error);
            alert(`Audit Finalization Failed: ${error.message}`);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <AnimatePresence>
            <div className="fixed inset-0 bg-neutral-900/60 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
                <motion.div
                    initial={{ opacity: 0, scale: 0.99, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.99, y: 20 }}
                    className="bg-white w-full max-w-4xl h-auto max-h-[95vh] rounded-[1.5rem] shadow-2xl overflow-hidden flex flex-col border border-neutral-200"
                >
                    {/* Compact Header */}
                    <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-white shrink-0">
                        <div className="flex items-center gap-3">
                            <BrandLogoMark size={34} />
                            <div>
                                <h1 className="text-base font-extrabold text-slate-900 tracking-tight leading-none">
                                    AutoLedger <span className="text-slate-400 font-semibold">Reconciliation</span>
                                </h1>
                                <h2 className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mt-0.5">
                                    {auditMetadata.selectedSbu} &bull; {auditMetadata.selectedDate} &bull; {auditId}
                                </h2>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close summary modal"
                            className="p-2 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors app-focus-ring"
                        >
                            <X size={18} />
                        </button>
                    </div>

                    {/* Scrollable Content */}
                    <div className="flex-1 overflow-y-auto bg-slate-50/70 p-4 md:p-6 space-y-5 custom-scrollbar">

                        {/* Compact KPI Dashboard Grid */}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-center">
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Total Ledger</p>
                                <p className="text-xl font-extrabold text-slate-900 tracking-tight font-mono tabular-nums">
                                    {(totalExpected || 0).toLocaleString()}
                                </p>
                            </div>
                            <div className={`bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-center border-b-4 ${isPerfectMatch ? 'border-b-emerald-500' : 'border-b-rose-500'}`}>
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Evidence Total</p>
                                <p className={`text-xl font-extrabold tracking-tight font-mono tabular-nums ${isPerfectMatch ? 'text-emerald-600' : 'text-rose-600'}`}>
                                    {(totalVerified || 0).toLocaleString()}
                                </p>
                            </div>
                            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col justify-center">
                                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">System Variance</p>
                                <p className={`text-xl font-extrabold tracking-tight font-mono tabular-nums ${netVariance === 0 ? 'text-slate-400' : 'text-rose-600'}`}>
                                    {netVariance === 0 ? '0' : ((netVariance > 0 ? '+' : '') + netVariance.toLocaleString())}
                                </p>
                            </div>
                            <div className={`${isPerfectMatch ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'} border rounded-xl p-4 shadow-sm flex flex-col justify-center items-center text-center`}>
                                <p className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${isPerfectMatch ? 'text-emerald-700' : 'text-rose-700'}`}>Audit Status</p>
                                <p className={`text-sm md:text-base font-extrabold tracking-tight flex items-center gap-1.5 ${isPerfectMatch ? 'text-emerald-700' : 'text-rose-700'}`}>
                                    {isPerfectMatch ? <ShieldCheck size={18} /> : <AlertTriangle size={18} />}
                                    {isPerfectMatch ? 'CERTIFIED' : 'VARIANCE DETECTED'}
                                </p>
                            </div>
                        </div>

                        {/* Single Full-Width Table Layout */}
                        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col">
                            <div className="px-4 py-3 bg-slate-900 text-white flex justify-between items-center shrink-0">
                                <h3 className="text-[10px] font-bold uppercase tracking-wider">Channel Reconciliation Analysis</h3>
                            </div>
                            <table className="w-full table-fixed text-left border-collapse">
                                <colgroup>
                                    <col className="w-[24%]" />
                                    <col className="w-[20%]" />
                                    <col className="w-[20%]" />
                                    <col className="w-[18%]" />
                                    <col className="w-[18%]" />
                                </colgroup>
                                <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                                    <tr>
                                        <th scope="col" className="py-3 px-4">Payment Channel</th>
                                        <th scope="col" className="py-3 px-4 text-right">Ledger Expected</th>
                                        <th scope="col" className="py-3 px-4 text-right">Evidence Uploaded</th>
                                        <th scope="col" className="py-3 px-4 text-right bg-slate-100/60">Variance</th>
                                        <th scope="col" className="py-3 px-4 text-center">Audit Status</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-xs font-medium text-slate-700">
                                    {activeMethods.map(m => {
                                        const ledgerVal = ledgerTotals[m.id] || 0;
                                        const ocrVal = ocrTotals[m.id] || 0;
                                        const diff = ocrVal - ledgerVal;
                                        const isBalanced = diff === 0;
                                        const isMissing = ledgerVal > 0 && ocrVal === 0;

                                        return (
                                            <tr key={m.id} className="hover:bg-slate-50/80">
                                                <td className="py-3 px-4 font-bold uppercase text-slate-900 truncate">{m.label}</td>
                                                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">{ledgerVal.toLocaleString()}</td>
                                                <td className={`py-3 px-4 text-right font-bold font-mono tabular-nums ${isBalanced ? 'text-emerald-600' : 'text-rose-600'}`}>
                                                    {ocrVal.toLocaleString()}
                                                </td>
                                                <td className={`py-3 px-4 text-right font-bold font-mono tabular-nums ${isBalanced ? 'text-slate-400 bg-slate-50/60' : (diff > 0 ? 'text-emerald-600 bg-emerald-50/40' : 'text-rose-600 bg-rose-50/40')}`}>
                                                    {isBalanced ? '0.00' : (diff > 0 ? '+' : '') + diff.toLocaleString()}
                                                </td>
                                                <td className="py-3 px-4 text-center">
                                                    <span className={`erp-badge ${
                                                        isBalanced ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : isMissing ? 'bg-rose-50 text-rose-700 border-rose-200' : (diff > 0 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-rose-50 text-rose-700 border-rose-200')
                                                    }`}>
                                                        {isBalanced ? 'Balanced' : isMissing ? 'Missing' : (diff > 0 ? 'Surplus' : 'Shortfall')}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Sleek Acknowledgment Banner (If Variance) */}
                        {!isPerfectMatch && (
                            <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 bg-red-100 rounded-full flex items-center justify-center text-[#ee1c24] shrink-0">
                                        <AlertTriangle size={20} />
                                    </div>
                                    <div>
                                        <h4 className="text-xs font-black text-red-900 uppercase tracking-widest">Acknowledge Discrepancies</h4>
                                        <p className="text-[10px] text-red-700 font-bold mt-0.5 leading-snug">
                                            Certify review of variances to authorize conditional ledger posting.
                                        </p>
                                    </div>
                                </div>
                                <label className="flex items-center gap-3 cursor-pointer bg-white px-4 py-2 border border-red-200 rounded-lg shadow-sm hover:bg-red-50 transition-colors shrink-0">
                                    <input 
                                        type="checkbox" 
                                        checked={acknowledged}
                                        onChange={(e) => setAcknowledged(e.target.checked)}
                                        className="w-4 h-4 rounded text-[#ee1c24] focus:ring-[#ee1c24]" 
                                    />
                                    <span className="text-[10px] font-black text-red-900 uppercase tracking-widest">Authorize</span>
                                </label>
                            </div>
                        )}

                    </div>

                    {/* Footer */}
                    <div className="shrink-0 px-4 md:px-6 py-4 bg-neutral-900 flex flex-col sm:flex-row justify-between items-center gap-4">
                        <button 
                            onClick={handleDownloadPDF}
                            className="text-[10px] font-bold uppercase tracking-widest text-neutral-400 hover:text-white transition-colors flex items-center gap-2"
                        >
                            <Download size={16} />
                            Generate PDF
                        </button>
                        <div className="flex items-center gap-4">
                            <button 
                                onClick={onClose}
                                className="text-[10px] font-bold uppercase tracking-widest text-neutral-400 hover:text-white transition-colors px-4"
                            >
                                Discard
                            </button>
                            <button 
                                onClick={handleCommit}
                                disabled={(!isPerfectMatch && !acknowledged) || isSubmitting}
                                className={`text-[10px] font-black uppercase tracking-widest px-8 py-3 rounded-xl shadow-lg flex items-center gap-2 transition-colors ${
                                    isSubmitting
                                    ? 'bg-neutral-800 text-neutral-400 cursor-wait'
                                    : (!isPerfectMatch && !acknowledged)
                                        ? 'bg-neutral-800 text-neutral-600 cursor-not-allowed opacity-50'
                                        : 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm active:scale-95'
                                }`}
                            >
                                {isSubmitting ? (
                                    <>
                                        <div className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                                        Transmitting...
                                    </>
                                ) : (
                                    <>
                                        <CheckCircle2 size={16} />
                                        Finalize Audit
                                    </>
                                )}
                            </button>
                        </div>
                    </div>

                </motion.div>
            </div>
        </AnimatePresence>
    );
};

export default ReconciliationSummaryModal;
