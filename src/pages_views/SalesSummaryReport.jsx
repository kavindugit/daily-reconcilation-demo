'use client';

import React, { useState, useRef, useEffect, useContext } from 'react';
import { hasFullAccess, isAdminRole } from '../utils/permissions';
import { AuthContext } from '../context/AuthContext';
import { useAsk } from '../components/ConfirmActionModal';
import EvidencePanel from '../components/EvidencePanel';
import HistorySession from '../components/HistorySession';
import InvoiceTable from '../components/InvoiceTable';
import LateUploadReasonModal from '../components/LateUploadReasonModal';
import ReconciliationSummaryModal from '../components/ReconciliationSummaryModal';
import { DocumentGalleryModal, SlipPreviewModal } from '../components/SlipWindows';
import { Field, Problem, Tick, Working } from '../components/ui';
import { useSalesAudit } from '../hooks/useSalesAudit';
import { formatDay, methodLabel } from '../utils/format';
import { compressSlipForUpload } from '../utils/imageCompress';
import { validateAccount, validateCancelSlips } from '../utils/slipChecks';

// ALLOWED_ACCOUNTS is loaded dynamically from the backend API on component mount.
// To add or edit account numbers, update: src/lib/accounts.js (fictional numbers only)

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
    const { ask, askWindow } = useAsk();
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
                        showToast(`Cancelled invoice: ${validation.reason}`, 'error');
                    } else {
                        showToast('The difference is settled.', 'success');
                    }
                } else {
                    showToast('The difference is settled.', 'success');
                }
            } else {
                showToast('The difference is settled.', 'success');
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
            showToast(`Funds moved to ${formatDay(shareForm.receiverDate)}.`, 'success');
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
                showToast('Slip deleted. The whole day is now settled.', 'success');
            } else if (matchingIssue && matchingIssue.status === 'RESOLVED') {
                showToast(`Slip deleted. ${methodLabel(matchingIssue.payment_method)} is now settled.`, 'success');
            } else {
                showToast('Slip deleted.', 'success');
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
            showToast('Choose a date first.', 'error');
            return;
        }

        // Check if there is an already committed reconciliation session for this date/SBU in the history database first!
        try {
            const histCheckRes = await fetch(`/api/v2/reconciliation/history/${selectedDate}?sbu=${encodeURIComponent(selectedSbu)}&username=${encodeURIComponent(user || '')}`);
            if (!histCheckRes.ok) {
                if (histCheckRes.status !== 404) {
                    showToast('The history could not be checked. Please try again.', 'error');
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
                        showToast('This day is already finished. To change it, open the reconciliation history.', 'info');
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
            showToast('The history did not load. Please check your connection.', 'error');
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
                    showToast('There are no sales for this date.', 'error');
                    throw new Error('No invoices found for this date.');
                }
                showToast('The sales for this day did not load. Please try again.', 'error');
                throw new Error('Failed to fetch data from server.');
            }
            const data = await response.json();

            let fetchedInvoices = data.invoices || [];
            setInvoices(fetchedInvoices);
            currentLoadedDateRef.current = selectedDate;
            showToast(`${fetchedInvoices.length} invoices loaded.`, 'success');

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
                showToast('The amounts you entered before are back.', 'info');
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
                        showToast('The slips you uploaded before are back.', 'success');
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
        showToast('Amounts filled in. Now press Submit for audit.', 'success');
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
                    showToast(`${res.filename} rejected: ${res.message || 'duplicate or invalid slip.'}`, 'error');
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
                        showToast(`${r.filename} rejected: this slip was uploaded before.`, 'error');
                    } else if (r.error === "CREDIT_SEAL_OR_SIGNATURE_MISSING") {
                        showToast(`${r.filename} rejected: ${r.message}`, 'error');
                    } else if (r.error === "HANDWRITTEN_DATA_REJECTED") {
                        showToast(`${r.filename} rejected: ${r.message} The slip was sent to the auditor for review.`, 'error');
                    } else if (r.error === "DIGITALLY_MANIPULATED_REJECTED") {
                        showToast(`${r.filename}, possible fraud: ${r.message}`, 'error');
                    } else {
                        showToast(`${r.filename} could not be read: ${r.message || r.error || 'invalid slip.'}`, 'error');
                    }
                });
            }


            // Check for any account number mismatches or fuzzy matches and alert the user
            successfulResults.forEach(r => {
                if (r.success && r.extracted_data) {
                    const validation = validateAccount(selectedSbu, methodId, r.extracted_data.account_no, allowedAccounts);
                    if (!validation.isValid) {
                        showToast(`${r.filename} rejected: the account number does not match (${validation.similarity}% alike).`, 'error');
                    } else if (validation.isFuzzy) {
                        showToast(`${r.filename} needs your approval: the account number is a close match (${validation.similarity}% alike).`, 'warning');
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
                        showToast(`Cancelled invoice: ${validation.reason}`, 'error');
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
                showToast(`${acceptedSlipsCount} ${acceptedSlipsCount === 1 ? 'slip' : 'slips'} read.`, 'success');
            }
        } catch (error) {
            console.error("OCR API error:", error);
            showToast('The slips could not be read. Please try again.', 'error');
        } finally {
            setIsOcrProcessing(prev => ({ ...prev, [methodId]: false }));
            // Reset file input to allow selecting the same file again
            setFileInputKey(prev => prev + 1);
        }
    };

    const handleDeleteFile = async (methodId, index) => {
        const agreed = await ask({
            title: 'Remove this slip?',
            message: 'Its amount is taken off the total read from the slips.',
            confirmText: 'Remove the slip'
        });
        if (!agreed) return;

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
        showToast('Slip removed.', "success");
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
        showToast('Slip approved.', "success");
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
        showToast('Close match accepted.', "success");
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
            showToast('There is nothing to save yet.', 'error');
            return;
        }

        if (totalEntered !== totalExpected) {
            showToast(`The amounts entered (${totalEntered.toLocaleString()}) do not add up to the invoices (${totalExpected.toLocaleString()}). Please check them.`, 'error');
            return;
        }

        try {
            await saveSessionToBackend(true);
            showToast('Amounts saved. Now upload the bank slips.', 'success');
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
                showToast('The day is saved with a difference. Settle it in the reconciliation history.', 'error');
            } else {
                showToast('The day is finished. Opening the history.', 'success');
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

    const canEditTable = !isLocked && !isSubmitted;

    const openSampleSlips = () => {
        const branch = selectedSbu === 'spareparts' ? `sp_${String(user || '').split('@')[0]}` : selectedSbu;
        window.dispatchEvent(new CustomEvent('open-demo-toolkit', { detail: { branch } }));
    };

    const views = [
        { id: 'reconciliation', label: 'Daily reconciliation', open: () => setActiveTab('reconciliation') },
        { id: 'history', label: 'Reconciliation history', open: () => { setActiveTab('history'); fetchHistory(); } }
    ];

    return (
        <div className="wrap pb-16 pt-7 md:pt-10">
            <header className="flex flex-col gap-x-10 gap-y-5 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h1 className="t-2">Sales summary report</h1>
                    <p className="mt-2 text-soft">Each day&apos;s sales, compared with the bank slips.</p>
                </div>

                {/* An administrator only sees the history, so there is nothing to switch */}
                {!isAdminRole(user) && (
                    <div role="group" aria-label="Views" className="pair">
                        {views.map((view, i) => (
                            <button
                                key={view.id}
                                type="button"
                                aria-pressed={activeTab === view.id}
                                onClick={view.open}
                                className={`btn max-sm:flex-auto max-sm:px-2 ${i === 0 ? 'cut-r' : 'cut-l'} ${activeTab === view.id ? 'btn-solid' : 'btn-pale'}`}
                            >
                                {view.label}
                            </button>
                        ))}
                    </div>
                )}
            </header>

            {activeTab === 'reconciliation' && (
                <>
                    <div className="mt-7 grid grid-cols-2 items-end gap-x-3 gap-y-4 sm:flex md:mt-9">
                        <Field label="Date" htmlFor="auditDate" className="sm:w-52">
                            {isAutoDateEnforced ? (
                                <p id="auditDate" className="field bg-mist">{selectedDate ? formatDay(selectedDate) : 'Locked'}</p>
                            ) : (
                                <input
                                    id="auditDate"
                                    type="date"
                                    value={selectedDate}
                                    onChange={(e) => setSelectedDate(e.target.value)}
                                    className="field"
                                />
                            )}
                        </Field>
                        <Field label="Branch" htmlFor="auditBranch" className="sm:w-52">
                            <select id="auditBranch" value={selectedSbu} onChange={(e) => setSelectedSbu(e.target.value)} className="field">
                                {sbuOptions.map(option => (
                                    <option key={option.value} value={option.value} disabled={!allowedSbus.includes(option.value)}>
                                        {option.label} {!allowedSbus.includes(option.value) ? '(restricted)' : ''}
                                    </option>
                                ))}
                            </select>
                        </Field>
                        <button type="button" onClick={handleLoadInvoices} disabled={isLoading} className="btn btn-solid max-sm:col-span-2">
                            {isLoading ? 'Loading' : 'Load data'}
                        </button>
                    </div>

                    <Problem className="mt-6">{error}</Problem>

                    {invoices.length > 0 ? (
                        <>
                            {hasPracticeAmounts && canEditTable && (
                                <section className="mt-7 flex flex-col gap-4 bg-wash p-5 sm:p-7 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
                                    <div>
                                        <h2 className="t-3">This is a practice day</h2>
                                        <p className="mt-1.5 max-w-[42rem]">
                                            Fill in the amounts with one click, press Submit for audit, then upload the sample slips. The system reads them and compares the totals.
                                        </p>
                                    </div>
                                    <div className="pair shrink-0">
                                        <button type="button" onClick={fillPracticeAmounts} className="btn btn-solid cut-r max-sm:flex-auto max-sm:px-2">
                                            Fill in the amounts
                                        </button>
                                        <button type="button" onClick={openSampleSlips} className="btn btn-white cut-l max-sm:flex-auto max-sm:px-2">
                                            Get the sample slips
                                        </button>
                                    </div>
                                </section>
                            )}

                            <section className="mt-9">
                                <h2 className="t-3 mb-2 max-lg:border-b-2 max-lg:border-ink max-lg:pb-2.5">Daily transaction breakdown</h2>
                                <InvoiceTable
                                    invoices={invoices}
                                    methods={paymentMethods}
                                    payments={payments}
                                    canEdit={(inv) => canEditTable && isInvoiceEditable(inv.manager_name)}
                                    isMatched={(inv) => getRowTotal(inv.invoice_id) > 0 && getRowTotal(inv.invoice_id) === inv.total_amount}
                                    onChange={handlePaymentChange}
                                    totals={{
                                        ...Object.fromEntries(paymentMethods.map(m => [m.id, getColumnTotal(m.id)])),
                                        invoices: invoices.filter(isRowEditable).reduce((sum, inv) => sum + inv.total_amount, 0)
                                    }}
                                />
                                {isSubmitted ? (
                                    <div className="mt-5 text-right">
                                        <button type="button" onClick={() => setIsSubmitted(false)} className="btn btn-pale max-sm:w-full">
                                            Edit allocation table
                                        </button>
                                    </div>
                                ) : (
                                    <div className="sticky bottom-0 -mx-4 border-t bg-white px-4 py-3 text-right sm:static sm:mx-0 sm:border-0 sm:px-0 sm:pt-5">
                                        <button type="button" onClick={handleSubmitForAudit} className="btn btn-lg btn-solid max-sm:w-full">
                                            Submit for audit
                                        </button>
                                    </div>
                                )}
                            </section>

                            {isSubmitted && (
                                <div className="mt-12">
                                    <EvidencePanel
                                        panelRef={auditPanelRef}
                                        invoices={invoices}
                                        methods={paymentMethods}
                                        payments={payments}
                                        getColumnTotal={getColumnTotal}
                                        uploadedFiles={uploadedFiles}
                                        ocrTotals={ocrTotals}
                                        isReading={isOcrProcessing}
                                        warnings={bucketWarnings}
                                        onDismissWarning={(boxId) => setBucketWarnings(prev => ({ ...prev, [boxId]: null }))}
                                        fileInputKey={fileInputKey}
                                        onSelectFiles={handleSelectFilesForUpload}
                                        onOpenSlips={(boxId) => setGallery({ isOpen: true, methodId: boxId, index: 0 })}
                                        onFinish={() => setIsReportOpen(true)}
                                    />
                                </div>
                            )}
                        </>
                    ) : isLoading ? (
                        <div className="py-14">
                            <Working>Loading the day</Working>
                        </div>
                    ) : (
                        <div className="mt-9 border-t-2 border-ink py-10">
                            <h2 className="t-3">Choose a day to check</h2>
                            <p className="mt-1.5 text-soft">Pick a date and a branch above, then press Load data.</p>
                        </div>
                    )}
                </>
            )}

            {activeTab === 'history' && (
                <div className="mt-7 md:mt-9">
                    <HistorySession user={user} showToast={showToast} activeTab={activeTab} />
                </div>
            )}

            <ReconciliationSummaryModal
                isOpen={isReportOpen}
                onClose={() => setIsReportOpen(false)}
                data={generateReport()}
                onFinalCommit={handleFinalCommit}
            />

            <DocumentGalleryModal
                isOpen={gallery.isOpen}
                onClose={() => setGallery({ ...gallery, isOpen: false })}
                onDelete={(index) => handleDeleteFile(gallery.methodId, index)}
                onApprove={handleApproveSlip}
                onApproveFuzzy={handleApproveFuzzyMatch}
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
                onDelete={() => handleDeleteSlipByObject(previewSlip)}
                allowedAccounts={allowedAccounts}
            />

            {askWindow}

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

            <div className="pointer-events-none fixed inset-x-4 top-4 z-[300] flex flex-col gap-2 sm:left-auto sm:right-8 sm:top-8 sm:w-[26rem]">
                {toasts.map(toast => (
                    <div
                        key={toast.id}
                        role={toast.type === 'error' ? 'alert' : 'status'}
                        className={`pointer-events-auto flex items-baseline gap-3 border-2 bg-white px-4 py-3 ${toast.type === 'error' ? 'border-pen' : 'border-ink'}`}
                    >
                        {toast.type === 'success' && <Tick className="h-[1.05rem] w-[1.25rem] text-cobalt" />}
                        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                            {toast.message}
                        </p>
                        <button type="button" aria-label="Close notification" onClick={() => closeToast(toast.id)} className="link">
                            Close
                        </button>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default SalesSummaryReport;
