'use client';

import React from 'react';
import { X } from 'lucide-react';
import { hasFullAccess } from '../utils/permissions';

const HistoryFilterBar = ({
    user,
    historyStartDate, setHistoryStartDate,
    historyEndDate, setHistoryEndDate,
    historySbuFilter, setHistorySbuFilter,
    historyBranchFilter, setHistoryBranchFilter,
    historyStatusFilter, setHistoryStatusFilter,
    onApplyFilters,
    totalRecords,
    loading
}) => {
    const isAdminOrAccountant = (hasFullAccess(user) || user === 'system_admin@kth' || user === 'systemadmin@kth');
    const showBranchFilter = isAdminOrAccountant && (historySbuFilter === 'spareparts' || historySbuFilter === 'all');
    
    const activeFilterCount = [
        historyStartDate, historyEndDate,
        historySbuFilter !== 'all' ? historySbuFilter : '',
        historyBranchFilter !== 'all' ? historyBranchFilter : '',
        historyStatusFilter !== 'all' ? historyStatusFilter : '',
    ].filter(Boolean).length;

    const clearAll = () => {
        setHistoryStartDate('');
        setHistoryEndDate('');
        setHistorySbuFilter('all');
        setHistoryBranchFilter('all');
        setHistoryStatusFilter('all');
        // Instantly trigger search on clear
        setTimeout(onApplyFilters, 0);
    };

    const selectBase = "appearance-none bg-transparent border-none text-xs font-bold text-neutral-800 outline-none cursor-pointer pr-4";

    return (
        <div className="erp-panel overflow-hidden">
            {/* Top strip */}
            <div className="px-5 py-3.5 border-b border-neutral-200 flex flex-wrap items-center gap-2.5">

                {/* Date: Start */}
                <div className="flex items-center gap-2 bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-2 min-w-[155px]">
                    <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap">From</span>
                    <input
                        id="historyFilterStartDate"
                        type="date"
                        value={historyStartDate}
                        onChange={(e) => setHistoryStartDate(e.target.value)}
                        className="bg-transparent border-none text-xs font-bold tabular-nums text-neutral-800 outline-none cursor-pointer p-0 flex-1 min-w-0"
                    />
                </div>

                {/* Date: End */}
                <div className="flex items-center gap-2 bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-2 min-w-[155px]">
                    <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap">To</span>
                    <input
                        id="historyFilterEndDate"
                        type="date"
                        value={historyEndDate}
                        onChange={(e) => setHistoryEndDate(e.target.value)}
                        className="bg-transparent border-none text-xs font-bold tabular-nums text-neutral-800 outline-none cursor-pointer p-0 flex-1 min-w-0"
                    />
                </div>

                {/* SBU Dropdown â€” admin/accountant only */}
                {isAdminOrAccountant && (
                    <div className="flex items-center gap-2 bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-2">
                        <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap">SBU</span>
                        <select
                            id="historyFilterSbu"
                            value={historySbuFilter}
                            onChange={(e) => { setHistorySbuFilter(e.target.value); setHistoryBranchFilter('all'); }}
                            className={selectBase}
                        >
                            <option value="all">All SBUs</option>
                            <option value="borella">Borella</option>
                            <option value="maradana">Maradana</option>
                            <option value="panchikawaththa">Panchikawaththa</option>
                            <option value="spareparts">Spareparts</option>
                        </select>
                    </div>
                )}

                {/* Branch Sub-filter â€” admin/accountant, when SBU is Spareparts or All */}
                {showBranchFilter && (
                    <div className="flex items-center gap-2 bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-2">
                        <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap">Branch</span>
                        <select
                            id="historyFilterBranch"
                            value={historyBranchFilter}
                            onChange={(e) => setHistoryBranchFilter(e.target.value)}
                            className={selectBase}
                        >
                            <option value="all">All Branches</option>
                            <option value="borella">Borella</option>
                            <option value="maradana">Maradana</option>
                            <option value="spareparts">Spareparts (KTH)</option>
                        </select>
                    </div>
                )}

                {/* Status Dropdown */}
                <div className="flex items-center gap-2 bg-neutral-50 border border-neutral-300 rounded-lg px-3 py-2">
                    <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest whitespace-nowrap">Status</span>
                    <select
                        id="historyFilterStatus"
                        value={historyStatusFilter}
                        onChange={(e) => setHistoryStatusFilter(e.target.value)}
                        className={selectBase}
                    >
                        <option value="all">All Status</option>
                        <option value="RECONCILED">Verified</option>
                        <option value="DISCREPANCY">Discrepancy</option>
                        <option value="SETTLED">Settled</option>
                    </select>
                </div>

                {/* Apply Filters Button */}
                <button
                    type="button"
                    onClick={onApplyFilters}
                    disabled={loading}
                    className="ml-auto shrink-0 px-4 py-2 bg-[#ee1c24] hover:bg-[#d0141b] text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 disabled:pointer-events-none flex items-center gap-2 kth-focus-ring"
                >
                    {loading ? (
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                        </svg>
                    )}
                    Apply Filters
                </button>

                {/* Clear All */}
                {activeFilterCount > 0 && (
                    <button
                        type="button"
                        id="historyFilterClearAll"
                        onClick={clearAll}
                        className="shrink-0 px-3.5 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors flex items-center gap-1.5 kth-focus-ring"
                    >
                        <X size={12} aria-hidden="true" />
                        Clear All
                        <span className="bg-white/20 rounded px-1.5 py-0.5 text-[10px] font-black tabular-nums">{activeFilterCount}</span>
                    </button>
                )}
            </div>

            {/* Active filter chips */}
            {activeFilterCount > 0 && (
                <div className="px-5 py-2.5 bg-neutral-50 flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black text-neutral-500 uppercase tracking-widest mr-1">Active:</span>
                    {historyStartDate && (
                        <span className="erp-badge bg-white border-neutral-200 text-neutral-700">
                            From {historyStartDate}
                            <button type="button" aria-label="Remove start date filter" onClick={() => { setHistoryStartDate(''); setTimeout(onApplyFilters, 0); }} className="text-neutral-400 hover:text-neutral-800 ml-0.5">
                                <X size={11} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                    {historyEndDate && (
                        <span className="erp-badge bg-white border-neutral-200 text-neutral-700">
                            To {historyEndDate}
                            <button type="button" aria-label="Remove end date filter" onClick={() => { setHistoryEndDate(''); setTimeout(onApplyFilters, 0); }} className="text-neutral-400 hover:text-neutral-800 ml-0.5">
                                <X size={11} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                    {historySbuFilter !== 'all' && (
                        <span className="erp-badge bg-white border-neutral-200 text-neutral-700">
                            SBU: {historySbuFilter.charAt(0).toUpperCase() + historySbuFilter.slice(1)}
                            <button type="button" aria-label="Remove SBU filter" onClick={() => { setHistorySbuFilter('all'); setHistoryBranchFilter('all'); setTimeout(onApplyFilters, 0); }} className="text-neutral-400 hover:text-neutral-800 ml-0.5">
                                <X size={11} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                    {historyBranchFilter !== 'all' && (
                        <span className="erp-badge bg-white border-neutral-200 text-neutral-700">
                            Branch: {historyBranchFilter.charAt(0).toUpperCase() + historyBranchFilter.slice(1)}
                            <button type="button" aria-label="Remove branch filter" onClick={() => { setHistoryBranchFilter('all'); setTimeout(onApplyFilters, 0); }} className="text-neutral-400 hover:text-neutral-800 ml-0.5">
                                <X size={11} aria-hidden="true" />
                            </button>
                        </span>
                    )}
                    {historyStatusFilter !== 'all' && (
                        <span className="erp-badge bg-white border-neutral-200 text-neutral-700">
                            Status: {historyStatusFilter === 'RECONCILED' ? 'Verified' : historyStatusFilter === 'SETTLED' ? 'Settled' : historyStatusFilter === 'DISCREPANCY' ? 'Discrepancy' : historyStatusFilter}
                            <button type="button" aria-label="Remove status filter" onClick={() => { setHistoryStatusFilter('all'); setTimeout(onApplyFilters, 0); }} className="text-neutral-400 hover:text-neutral-800 ml-0.5">
                                <X size={11} aria-hidden="true" />
                            </button>
                        </span>
                    )}

                    <span className="ml-auto text-[10px] font-black text-neutral-500 uppercase tracking-wider tabular-nums">
                        {totalRecords !== undefined ? `${totalRecords} records found` : ''}
                    </span>
                </div>
            )}
        </div>
    );
};

export default HistoryFilterBar;
