import { auditService } from '../services/audit/AuditService';

export const useSalesAudit = () => {
    return {
        trackDateChange: (originalFn) => (newDate) => {
            auditService.logEvent('UI_INTERACTION', 'DATE_MANIPULATION', 'Date Picker', { newDate });
            return originalFn(newDate);
        },
        trackSbuChange: (originalFn) => (newSbu) => {
            auditService.logEvent('UI_INTERACTION', 'SBU_MANIPULATION', 'Branch Dropdown', { newSbu });
            return originalFn(newSbu);
        },
        trackManualApproval: (originalFn, slipId, methodId) => () => {
            auditService.logEvent('DATA_MODIFICATION', 'APPROVE_SLIP_OVERRIDE', 'Accept Slip Button', { slipId, methodId });
            return originalFn();
        },
        trackFuzzyApproval: (originalFn, slipId, methodId) => () => {
            auditService.logEvent('DATA_MODIFICATION', 'APPROVE_FUZZY_SLIP', 'Accept Slip Button', { slipId, methodId });
            return originalFn();
        },
        trackSlipDeletion: (originalFn, currentIndex) => () => {
            auditService.logEvent('DATA_MODIFICATION', 'REJECT_SLIP', 'Reject & Delete Button', { index: currentIndex });
            return originalFn();
        },
        trackIssueSettlement: (originalFn) => async (date, issueId, resolutionAction, resolutionNote, files) => {
            auditService.logEvent('DATA_MODIFICATION', 'SETTLE_ISSUE', 'Settle Issue Button', { 
                issueId, 
                resolutionAction, 
                resolutionNote 
            });
            return originalFn(date, issueId, resolutionAction, resolutionNote, files);
        },
        trackSubmitReport: (originalFn) => () => {
            auditService.logEvent('UI_INTERACTION', 'SUBMIT_REPORT', 'Submit Button');
            return originalFn();
        }
    };
};
