'use client';

import React, { useState, useEffect } from 'react';
import { jsPDF } from 'jspdf';
import { applyPlugin } from 'jspdf-autotable';
import { formatDay, money } from '../utils/format';
import { getSbuLabel } from '../utils/slipChecks';
import { Cell, Difference, Differs, Good, HeadCell, Problem, Row, SoldAndSlip, Table, Window } from './ui';

// Auto-register jspdf-autotable plugin on jsPDF prototype
applyPlugin(jsPDF);

const ReconciliationSummaryModal = ({ isOpen, onClose, data, onFinalCommit }) => {
    const [acknowledged, setAcknowledged] = useState(false);
    const [auditId, setAuditId] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [problem, setProblem] = useState('');

    useEffect(() => {
        if (isOpen) {
            const now = new Date();
            const dateStr = now.toISOString().split('T')[0].replace(/-/g, '');
            const randomId = Math.random().toString(36).substring(2, 6).toUpperCase();
            setAuditId(`AUD-REF-${dateStr}-${randomId}`);
            setAcknowledged(false);
            setProblem('');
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
            doc.setFillColor(0, 43, 217);
            doc.rect(14, 15, 10, 10, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.text('A', 16.5, 22.2);

            doc.setTextColor(9, 17, 40);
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
                     if (usr.includes('harbour')) branch = 'harbour';
                     else if (usr.includes('central')) branch = 'central';
                     else if (usr.includes('spareparts')) branch = 'spareparts';
                     else if (usr.includes('airport')) branch = 'airport';
                     
                     if (branch !== 'all') {
                         const match = mgr.match(/\d+/);
                         if (match) {
                             const num = parseInt(match[0], 10);
                             if (branch === 'harbour' && (num < 1 || num > 10)) isScope = false;
                             else if (branch === 'central' && (num < 11 || num > 20)) isScope = false;
                             else if (branch === 'spareparts' && (num < 21 || num > 30)) isScope = false;
                             // Airport currently has no distinct numbered manager range in the fallback logic.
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
            setProblem(`The PDF was not made: ${error.message}`);
        }
    };

    const handleCommit = async () => {
        if (!isPerfectMatch && !acknowledged) return;
        
        setIsSubmitting(true);
        setProblem('');
        try {
            await onFinalCommit();
            onClose();
        } catch (error) {
            console.error('Finalization Error:', error);
            setProblem(`The day was not saved: ${error.message}`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const branch = auditMetadata.selectedSbu
        ? getSbuLabel({ sbu: auditMetadata.selectedSbu, auditor_id: auditMetadata.user })
        : null;

    return (
        <Window
            label="Reconciliation summary"
            title={[branch, formatDay(auditMetadata.selectedDate)].filter(Boolean).join(', ')}
            note={auditId}
            onClose={onClose}
            width="sm:max-w-[54rem]"
            layer="z-[300]"
            footer={
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                    {problem && <Problem className="w-full">{problem}</Problem>}
                    <div className="pair max-sm:w-full">
                        <button
                            type="button"
                            onClick={handleCommit}
                            disabled={(!isPerfectMatch && !acknowledged) || isSubmitting}
                            className="btn btn-solid cut-r max-sm:flex-1"
                        >
                            {isSubmitting ? 'Saving' : 'Finalize audit'}
                        </button>
                        <button type="button" onClick={onClose} className="btn btn-pale cut-l max-sm:flex-1">
                            Discard
                        </button>
                    </div>
                    <button type="button" onClick={handleDownloadPDF} className="link min-h-11">
                        Generate PDF
                    </button>
                </div>
            }
        >
            <SoldAndSlip sold={totalExpected} slip={totalVerified || 0} />
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
                {isPerfectMatch ? <Good>Everything agrees</Good> : <Differs>Difference found</Differs>}
                <Difference value={netVariance} className="text-lg" />
            </div>

            <h3 className="t-3 mb-2 mt-8 max-md:border-b-2 max-md:border-ink max-md:pb-2.5">Payment methods</h3>
            <Table>
                <thead>
                    <Row>
                        <HeadCell>Payment method</HeadCell>
                        <HeadCell className="text-right">Sold</HeadCell>
                        <HeadCell className="text-right">On the slips</HeadCell>
                        <HeadCell className="text-right">Difference</HeadCell>
                    </Row>
                </thead>
                <tbody>
                    {activeMethods.map(m => {
                        const ledgerVal = ledgerTotals[m.id] || 0;
                        const ocrVal = ocrTotals[m.id] || 0;
                        const diff = ocrVal - ledgerVal;

                        return (
                            <Row key={m.id} className="grid-cols-2 gap-x-5 gap-y-2 py-4">
                                <Cell className="font-semibold">{m.label}</Cell>
                                <Cell label="Sold" className="md:text-right">{money(ledgerVal)}</Cell>
                                <Cell label="On the slips" className="text-right">{money(ocrVal)}</Cell>
                                <Cell className="col-start-2 row-start-1 text-right">
                                    {diff === 0 ? <Good>Balanced</Good> : <Difference value={diff} />}
                                    {ledgerVal > 0 && ocrVal === 0 && <span className="block text-sm text-soft">No slips yet</span>}
                                </Cell>
                            </Row>
                        );
                    })}
                </tbody>
            </Table>

            {!isPerfectMatch && (
                <label className="mt-6 flex cursor-pointer items-start gap-3 bg-wash p-4 sm:p-5">
                    <input
                        type="checkbox"
                        checked={acknowledged}
                        onChange={(e) => setAcknowledged(e.target.checked)}
                        className="check mt-0.5"
                    />
                    <span>
                        <span className="font-semibold">Authorize the day with these differences.</span>{' '}
                        They stay open in the history until somebody settles them.
                    </span>
                </label>
            )}
        </Window>
    );
};

export default ReconciliationSummaryModal;
