'use client';

import React, { useState, useRef, useEffect, useContext } from 'react';
import { hasFullAccess, canTransferSurplus } from '../utils/permissions';
import { AuthContext } from '../context/AuthContext';
import ReconciliationSummaryModal from '../components/ReconciliationSummaryModal';
import { useAsk } from './ConfirmActionModal';
import EvidenceSlips from './EvidenceSlips';
import HistoryFilterBar from './HistoryFilterBar';
import HistoryList, { SessionStatus } from './HistoryList';
import InvoiceTable from './InvoiceTable';
import { DocumentGalleryModal, SlipPreviewModal } from './SlipWindows';
import SparepartsTable from './SparepartsTable';
import { Difference, Field, Good, Line, Pager, SoldAndSlip, Tabs, Window, Working } from './ui';
import { formatDay, formatTime, methodLabel, money } from '../utils/format';
import { compressSlipForUpload } from '../utils/imageCompress';
import { getSbuLabel, validateAccount, validateCancelSlips } from '../utils/slipChecks';

// ALLOWED_ACCOUNTS is loaded dynamically from the backend API on component mount.
// To add or edit account numbers, update: backend/app/config/allowed_accounts.py

const HistorySession = ({ user, token, showToast, activeTab }) => {
    const getFilteredIssues = (session) => {
        if (!session) return [];
        return (session.issues || []).filter(issue => {
            if (session.sbu !== 'spareparts') return true;
            if (!user || hasFullAccess(user)) return true;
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
    const defaultSbu = allowedSbus.length > 0 ? allowedSbus[0] : 'harbour';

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
    const { ask, askWindow } = useAsk();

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
    const [historySbuFilter, setHistorySbuFilter] = useState('all');    // all | harbour | central | airport | spareparts
    const [historyBranchFilter, setHistoryBranchFilter] = useState('all'); // all | harbour | central | spareparts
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
        const agreed = await ask({
            title: 'Delete this slip?',
            message: 'The difference is counted again without it, so a settled day can open again.',
            confirmText: 'Delete the slip'
        });
        if (!agreed) return;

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
            showToast('This day is locked. Opening the history.', 'info');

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
                    showToast('There are no sales for this date.', 'error');
                    throw new Error('No invoices found for this date.');
                }
                showToast('The sales did not load. Please check your connection.', 'error');
                throw new Error('Failed to fetch data from server.');
            }
            const data = await response.json();

            let fetchedInvoices = data.invoices || [];
            setInvoices(fetchedInvoices);
            showToast(`${fetchedInvoices.length} invoices loaded.`, 'success');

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
                showToast('The amounts you entered before are back.', 'info');
            }

            setPayments(initialPayments);

            // â”€â”€ UNIFIED slip restore â”€â”€
            // Always restore uploaded slips from the backend session whenever they exist.
            // Session status (DRAFT / PENDING / SUBMITTED) is intentionally ignored here:
            // data must persist and be visible every time the user comes back, until they
            // explicitly click "Finalize Audit" to lock the session.
            // The redundant second fetch has been removed — committedSession was already
            // fetched above (line ~1132) and is reused here directly.
            const restoredSession = committedSession;

            if (restoredSession && (restoredSession.uploaded_slips || []).length > 0) {
                const userBranch = user ? user.split('@')[0].toLowerCase() : null;

                // For spareparts SBU: each sub-branch user must only see their own slips.
                // Filter by uploader_sbu so harbour/central/spareparts users don't see each other's slips.
                const slipsToRestore = (restoredSession.uploaded_slips || []).filter(slip => {
                    if (selectedSbu !== 'spareparts') return true; // non-spareparts: always include
                    if (!userBranch || hasFullAccess(user)) return true;
                    const uploader = (slip.uploader_sbu || '').toLowerCase();
                    if (uploader) {
                        return uploader === userBranch
                            || userBranch.includes(uploader)
                            || uploader.includes(userBranch);
                    }
                    return true; // no uploader_sbu tag — include it (legacy slip)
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
                    showToast('The slips you uploaded before are back.', 'success');
                }

            } else {
                // No backend session or session has no slips yet — fall back to localStorage draft.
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
                        showToast(`${r.filename} rejected: this slip was uploaded before.`, 'error');
                    } else if (r.error === "CREDIT_SEAL_OR_SIGNATURE_MISSING") {
                        showToast(`${r.filename} rejected: ${r.message}`, 'error');
                    } else if (r.error === "HANDWRITTEN_DATA_REJECTED") {
                        showToast(`${r.filename} rejected: ${r.message} The slip was sent to the auditor for review.`, 'error');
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

            if (methodId.startsWith('cancel_')) {
                setUploadedFiles(prev => {
                    const finalFiles = prev[methodId] || [];
                    const validation = validateCancelSlips(finalFiles, 1);
                    if (!validation.isValid && finalFiles.length === 2) {
                        showToast(`Cancelled invoice: ${validation.reason}`, 'error');
                    }
                    return prev;
                });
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
            showToast('There is nothing to save yet.', 'error');
            return;
        }

        if (totalEntered !== totalExpected) {
            showToast(`The amounts entered (${totalEntered.toLocaleString()}) do not add up to the invoices (${totalExpected.toLocaleString()}). Please check them.`, 'error');
            return;
        }

        setIsSubmitted(true);
        showToast('Amounts saved. Now upload the bank slips.', 'success');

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
                showToast('The day is saved with a difference. Settle it in the reconciliation history.', 'error');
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
            showToast('Changes saved.', 'success');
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

    // ----- What the review window shows -----

    const canEditSession = ['DISCREPANCY', 'DRAFT', 'LOCKED'].includes(selectedSession?.status);

    // A branch sees only its own rows of a spareparts session
    const reviewInvoices = (selectedSession?.breakdown || []).filter(inv =>
        selectedSession.sbu !== 'spareparts' || hasFullAccess(user) || user === 'spareparts@demo' || isInvoiceEditable(inv.manager_name)
    );

    const isRowMatched = (inv) => {
        const paid = historyPayments[inv.invoice_id] || {};
        const rowTotal = paymentMethods.reduce((sum, m) => sum + (parseFloat(paid[m.id]) || 0), 0);
        return Math.abs(rowTotal - inv.total_amount) <= 0.01;
    };

    const reviewSlips = filterSlipsByBranch(selectedSession?.uploaded_slips || []);
    const reviewIssues = getFilteredIssues(selectedSession);
    const openIssueCount = reviewIssues.filter(i => i.status !== 'RESOLVED').length;
    const surplusIssues = reviewIssues.filter(i => i.variance > 0 && i.status !== 'RESOLVED');
    const isAccountant = canTransferSurplus(user);

    const isCancelIssue = (issue) => issue.payment_method.toLowerCase().includes('cancel');

    // Every cancelled invoice needs exactly two slips
    const tooManyCancelSlips = (newFiles, isCancelSlip) => {
        const cancelRowCount = (selectedSession.breakdown || []).filter(inv => (parseFloat(inv.allocations?.cancel) || 0) > 0).length;
        const expectedCount = 2 * cancelRowCount;
        const currentCount = (selectedSession.uploaded_slips || []).filter(isCancelSlip).length;
        if (currentCount + newFiles.length <= expectedCount) return false;
        showToast(`Cannot upload more than ${expectedCount} documents for cancellation. Currently has ${currentCount} file(s).`, 'error');
        return true;
    };

    const submitSettlement = (e, issue) => {
        e.preventDefault();
        const note = e.target.elements.note.value;
        const files = e.target.elements.files.files;
        if (isCancelIssue(issue)) {
            if (files.length === 0) {
                showToast('Cancellation settlement requires attaching document evidence.', 'error');
                return;
            }
            if (tooManyCancelSlips(files, s => s.payment_method?.toLowerCase() === 'cancel')) return;
        }
        handleSettleIssue(selectedSession.date, issue.issue_id, 'SETTLED', note, files);
    };

    const chooseSettlementFiles = (e, issue) => {
        const files = Array.from(e.target.files);
        if (isCancelIssue(issue) && tooManyCancelSlips(files, s => s.payment_method?.toLowerCase().includes('cancel'))) {
            e.target.value = '';
            return;
        }
        setSettlementFiles(prev => ({ ...prev, [issue.issue_id]: files }));
    };

    const openReview = (session) => {
        const initialPayments = {};
        (session.breakdown || []).forEach(inv => {
            initialPayments[inv.invoice_id] = inv.allocations || {};
        });
        setHistoryPayments(initialPayments);
        setSelectedSession(session);
    };

    const goToPage = (page) => {
        setHistoryCurrentPage(page);
        fetchHistory(page);
    };

    return (
        <>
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
                onApplyFilters={() => goToPage(1)}
                totalRecords={totalHistoryRecords}
                loading={loadingHistory}
            />

            <div className="mt-6 md:mt-8">
                {loadingHistory ? (
                    <div className="py-14">
                        <Working>Loading the days</Working>
                    </div>
                ) : history.length === 0 ? (
                    <div className="border-t-2 border-ink py-10">
                        <p className="t-3">No days found</p>
                        <p className="mt-1.5 text-soft">Change the filters, or finish a daily reconciliation first.</p>
                    </div>
                ) : (
                    <>
                        <p className="border-b-2 border-ink pb-2 text-soft md:hidden">Amounts in LKR</p>
                        <HistoryList sessions={currentHistories} onReview={openReview} />
                    </>
                )}

                {totalHistoryPages > 1 && (
                    <Pager
                        note={`Page ${historyCurrentPage} of ${totalHistoryPages}`}
                        isFirst={historyCurrentPage === 1}
                        isLast={historyCurrentPage === totalHistoryPages}
                        onPrevious={() => goToPage(Math.max(historyCurrentPage - 1, 1))}
                        onNext={() => goToPage(Math.min(historyCurrentPage + 1, totalHistoryPages))}
                    />
                )}
            </div>

            {/* One day, opened from the list */}
            {selectedSession && (
                <Window
                    label="Reviewing session"
                    title={`${getSbuLabel(selectedSession)}, ${formatDay(selectedSession.date)}`}
                    note={
                        <span className="flex flex-wrap items-baseline gap-x-5">
                            <SessionStatus status={selectedSession.status} />
                            {selectedSession.totals?.variance ? <Difference value={selectedSession.totals.variance} /> : null}
                        </span>
                    }
                    onClose={() => setSelectedSession(null)}
                    width="sm:max-w-[78rem]"
                    layer="z-50"
                >
                    <Tabs
                        label="Parts of this day"
                        value={activeModalTab}
                        onChange={setActiveModalTab}
                        items={[
                            { id: 'breakdown', label: 'Breakdown' },
                            { id: 'slips', label: <><span className="max-sm:sr-only">Evidence </span><span className="max-sm:capitalize">slips</span> {reviewSlips.length}</> },
                            { id: 'exceptions', label: <>Exceptions{openIssueCount > 0 && ` ${openIssueCount}`}</> },
                        ]}
                    />

                    {activeModalTab === 'breakdown' && (
                        <div className="lg:mt-3">
                            <InvoiceTable
                                invoices={reviewInvoices}
                                methods={paymentMethods}
                                payments={historyPayments}
                                canEdit={inv => canEditSession && isInvoiceEditable(inv.manager_name)}
                                isMatched={isRowMatched}
                                onChange={(invoiceId, method, value) => setHistoryPayments(prev => ({
                                    ...prev,
                                    [invoiceId]: { ...(prev[invoiceId] || {}), [method]: value }
                                }))}
                            />
                            <SparepartsTable breakdown={selectedSession.spareparts_breakdown} getSbuLabel={getSbuLabel} session={selectedSession} />
                            {canEditSession && (
                                <div className="sticky -bottom-5 -mx-4 -mb-5 border-t bg-white px-4 py-3 text-right sm:-bottom-6 sm:-mx-7 sm:-mb-6 sm:px-7">
                                    <button
                                        type="button"
                                        onClick={handleHistoryEditSubmit}
                                        disabled={isHistorySaving || !reviewInvoices.every(isRowMatched)}
                                        className="btn btn-solid max-sm:w-full"
                                    >
                                        {isHistorySaving ? 'Saving' : 'Save table updates'}
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {activeModalTab === 'slips' && (
                        <div className="mt-6">
                            <EvidenceSlips
                                session={selectedSession}
                                slips={reviewSlips}
                                allowedAccounts={allowedAccounts}
                                isBusy={isSettlementLoading}
                                onOpen={setPreviewSlip}
                                onShowReason={setActiveDelayReasonSlip}
                                onDelete={slip => handleDeleteHistorySlip(selectedSession.date, slip.slip_id)}
                            />
                        </div>
                    )}

                    {activeModalTab === 'exceptions' && (
                        <div className="mt-6 grid items-start gap-x-14 gap-y-10 lg:grid-cols-2">
                            <section className={surplusIssues.length || selectedSession.transfers?.length ? '' : 'lg:col-span-2 lg:max-w-[36rem]'}>
                                {reviewIssues.length === 0 ? (
                                    <Good>No differences found</Good>
                                ) : (
                                    <ul>
                                        {reviewIssues.map(issue => {
                                            const isResolved = issue.status === 'RESOLVED';
                                            const chosen = settlementFiles[issue.issue_id]?.length || 0;
                                            return (
                                                <li key={issue.issue_id} className="border-b py-5 first:pt-0">
                                                    <div className="flex items-baseline justify-between gap-4">
                                                        <h3 className="t-3">{methodLabel(issue.payment_method)}</h3>
                                                        {isResolved ? <Good>Settled</Good> : <Difference value={issue.variance} className="text-lg" />}
                                                    </div>
                                                    <div className="mt-2.5">
                                                        <SoldAndSlip
                                                            sold={issue.expected_amount}
                                                            slip={isResolved && issue.original_verified_amount !== undefined ? (
                                                                <>
                                                                    {money(issue.verified_amount)}
                                                                    <s className="block text-base font-normal text-soft">{money(issue.original_verified_amount)}</s>
                                                                </>
                                                            ) : issue.verified_amount || 0}
                                                        />
                                                    </div>

                                                    {issue.status === 'UNRESOLVED' && (issue.variance < 0 || isCancelIssue(issue)) && (
                                                        <form onSubmit={e => submitSettlement(e, issue)} className="mt-5">
                                                            <Field label="Why is there a difference?" htmlFor={`note-${issue.issue_id}`}>
                                                                <textarea id={`note-${issue.issue_id}`} name="note" required rows={3} placeholder="Write what you found" className="field resize-y" />
                                                            </Field>
                                                            <p className="mb-1.5 mt-4 font-semibold">Pictures or PDFs that show it</p>
                                                            <label className="relative flex min-h-[2.75rem] cursor-pointer items-center justify-between gap-4 border border-field px-3 py-2 hover:border-cobalt has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-cobalt">
                                                                <span className={chosen ? '' : 'text-soft'}>
                                                                    {chosen ? `${chosen} ${chosen === 1 ? 'file' : 'files'} selected` : 'No file chosen'}
                                                                </span>
                                                                <span className="font-semibold text-cobalt">Choose files</span>
                                                                <input
                                                                    type="file"
                                                                    multiple
                                                                    name="files"
                                                                    accept="image/*,application/pdf"
                                                                    onChange={e => chooseSettlementFiles(e, issue)}
                                                                    className="absolute inset-0 w-full cursor-pointer opacity-0"
                                                                />
                                                            </label>
                                                            <button type="submit" disabled={isSettlementLoading || !chosen} className="btn btn-solid mt-4 max-sm:w-full">
                                                                {isSettlementLoading ? 'Reading the evidence' : 'Submit settlement'}
                                                            </button>
                                                        </form>
                                                    )}

                                                    {isResolved && (
                                                        <div className="mt-4">
                                                            {issue.resolution_note && (
                                                                <>
                                                                    <p className="font-semibold">Why it was settled</p>
                                                                    <p className="mt-0.5">{issue.resolution_note}</p>
                                                                </>
                                                            )}
                                                            {issue.resolution_documents?.length > 0 && (
                                                                <ul className="mt-2">
                                                                    {issue.resolution_documents.map((doc, idx) => (
                                                                        <li key={idx}>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setPreviewSlip({ filename: doc.filename, url: doc.url, payment_method: issue.payment_method.toUpperCase(), extracted_amount: Math.abs(issue.original_variance || issue.variance) })}
                                                                                className="link min-h-9 text-left [overflow-wrap:anywhere]"
                                                                            >
                                                                                {doc.filename}
                                                                            </button>
                                                                            {(doc.uploaded_by_name || doc.uploaded_by) && <span className="text-soft"> by {doc.uploaded_by_name || doc.uploaded_by}</span>}
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            )}
                                                            <p className="mt-2 text-sm text-soft">
                                                                Settled {issue.resolved_by_name ? `by ${issue.resolved_by_name}, ` : ''}{formatTime(issue.resolved_at)}.{issue.resolved_by_name ? '' : ' No name was recorded.'}
                                                            </p>
                                                            {(issue.settlement_log || []).map((log, li) => (
                                                                <p key={li} className="text-sm text-soft">
                                                                    {formatTime(log.at)}: {log.by_name || log.by}, {String(log.action || '').toLowerCase().replace(/_/g, ' ')}{log.amount_added ? `, ${money(log.amount_added)} added` : ''}.
                                                                </p>
                                                            ))}
                                                        </div>
                                                    )}
                                                    <p className="mt-3 text-sm text-soft">Reference {issue.issue_id}</p>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                )}
                            </section>

                            <div className="grid gap-y-10">
                                {selectedSession.transfers?.length > 0 && (
                                    <section>
                                        <h3 className="t-3 border-b-2 border-ink pb-2">Fund transfers</h3>
                                        <ul>
                                            {selectedSession.transfers.map((t, ti) => (
                                                <li key={`${t.transaction_id}-${ti}`} className="border-b py-3">
                                                    <p className="font-semibold">
                                                        {t.direction === 'OUT' ? `Sent to ${formatDay(t.to_date)}` : `Received from ${formatDay(t.from_date)}`}
                                                    </p>
                                                    <p>{(t.items || []).map(it => `${methodLabel(it.method)} ${money(it.amount)}`).join(', ')}</p>
                                                    <p className="text-sm text-soft">
                                                        By {t.performed_by_name || t.performed_by}{t.performed_at ? `, ${formatTime(t.performed_at)}` : ''}
                                                    </p>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}

                                {surplusIssues.length > 0 && (
                                    <section>
                                        <h3 className="t-3 border-b-2 border-ink pb-2">Surplus transfer</h3>
                                        <p className="mt-3 text-soft">
                                            {isAccountant ? 'Move money that is over to a day that is short.' : 'Only accountants can move money that is over to another day.'}
                                        </p>
                                        <form onSubmit={handleShareSurplus} className="mt-4">
                                            <fieldset disabled={!isAccountant} className="grid gap-4 sm:grid-cols-2 disabled:opacity-60">
                                                <Field label="Target date" htmlFor="surplusTargetDate">
                                                    <input
                                                        id="surplusTargetDate"
                                                        type="date"
                                                        required
                                                        value={shareForm.receiverDate}
                                                        onChange={e => setShareForm({ ...shareForm, receiverDate: e.target.value })}
                                                        className="field"
                                                    />
                                                </Field>
                                                {surplusIssues.map(issue => {
                                                    const method = issue.payment_method.toLowerCase();
                                                    return (
                                                        <Field key={issue.issue_id} label={`${methodLabel(method)}, up to ${money(issue.variance)}`} htmlFor={`surplus-${issue.issue_id}`}>
                                                            <input
                                                                id={`surplus-${issue.issue_id}`}
                                                                type="number"
                                                                inputMode="decimal"
                                                                step="0.01"
                                                                min="0"
                                                                max={issue.variance}
                                                                placeholder="0.00"
                                                                value={shareForm.transfers[method] || ''}
                                                                onChange={e => setShareForm({ ...shareForm, transfers: { ...shareForm.transfers, [method]: e.target.value } })}
                                                                className="field no-spinner text-right"
                                                            />
                                                        </Field>
                                                    );
                                                })}
                                                <button type="submit" disabled={isSharing} className="btn btn-solid justify-self-start max-sm:w-full sm:col-span-2">
                                                    {isSharing ? 'Transferring' : 'Transfer funds'}
                                                </button>
                                            </fieldset>
                                        </form>
                                    </section>
                                )}
                            </div>
                        </div>
                    )}
                </Window>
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

            {activeDelayReasonSlip && (
                <Window
                    small
                    title="Late upload reason"
                    note={<span className="[overflow-wrap:anywhere]">{activeDelayReasonSlip.filename}</span>}
                    onClose={() => setActiveDelayReasonSlip(null)}
                    width="sm:max-w-[30rem]"
                    layer="z-[260]"
                >
                    <p className="whitespace-pre-wrap text-lg">{activeDelayReasonSlip.delay_reason || 'No reason was recorded.'}</p>
                    <dl className="mt-4 border-t pt-2">
                        <Line label="Payment method">{methodLabel(activeDelayReasonSlip.payment_method)}</Line>
                        {activeDelayReasonSlip.uploaded_at && <Line label="Uploaded">{formatTime(activeDelayReasonSlip.uploaded_at)}</Line>}
                    </dl>
                </Window>
            )}
        </>
    );
};

export default HistorySession;
