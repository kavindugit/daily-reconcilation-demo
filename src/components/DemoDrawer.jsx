'use client';

import React, { useEffect, useState, useContext } from 'react';
import {
  X,
  Download,
  FileText,
  RefreshCw,
  FlaskConical,
  Users,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';

const METHOD_LABELS = {
  cash: 'Cash Deposit',
  card: 'Card Settlement',
  amex: 'AMEX Settlement',
  credit: 'Credit Bill',
  driver_commission: 'Driver Commission',
  cancel: 'Cancellation',
};

const DemoDrawer = ({ isOpen, onClose, branch }) => {
  const { token, role } = useContext(AuthContext);
  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState('harbour');
  const [activeTab, setActiveTab] = useState('samples');
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetMsg, setResetMsg] = useState(null);

  const canReset = role === 'admin' || role === 'superadmin';

  useEffect(() => {
    if (isOpen && branch) setSelectedBranch(branch);
  }, [isOpen, branch]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    fetch('/api/demo/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setInfo(data);
          if (data.samples?.length && !data.samples.some((s) => s.key === selectedBranch)) {
            setSelectedBranch(data.samples[0].key);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const activeSample = (info?.samples || []).find((s) => s.key === selectedBranch) || info?.samples?.[0];

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setResetting(true);
    setResetMsg(null);
    try {
      const res = await fetch('/api/demo/reset', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResetMsg({ type: 'error', text: data.detail || 'Failed to reset demo data.' });
      } else {
        setResetMsg({ type: 'ok', text: 'Demo data reset complete. Reloading...' });
        setTimeout(() => window.location.reload(), 900);
      }
    } catch {
      setResetMsg({ type: 'error', text: 'Network error while resetting demo data.' });
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-neutral-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Demo Sample Slips and Guide"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl border border-neutral-200 shadow-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between bg-neutral-900 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center">
              <FlaskConical size={16} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-tight">Sales Reconciliation Demo Toolkit</h2>
              <p className="text-[11px] text-slate-300 font-medium">
                Fictional environment · No live ERP, bank, or e-mail connections
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-neutral-200 flex items-center justify-between gap-2 bg-neutral-50">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('samples')}
              className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                activeTab === 'samples'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Download size={13} aria-hidden="true" />
              Sample Slips (Live OCR)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('accounts')}
              className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                activeTab === 'accounts'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users size={13} aria-hidden="true" />
              Demo Roles &amp; Credentials
            </button>
          </div>
          {info?.open_date && (
            <span className="text-[11px] font-bold text-neutral-600 pb-2">
              Open Demo Date: <span className="text-neutral-900 font-black">{info.open_date}</span>
            </span>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs font-bold text-neutral-500">
              Loading demo toolkit...
            </div>
          ) : activeTab === 'samples' ? (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-950 leading-relaxed">
                <strong>How to test live OCR reconciliation:</strong> Pick a branch below, download its sample slip
                images, select date <strong>{info?.open_date}</strong> in Sales Summary, allocate the invoices per
                the cheat sheet, and upload the slips to see live extraction and matching.
              </div>

              {/* Branch selector pills */}
              <div className="flex flex-wrap gap-1.5">
                {(info?.samples || []).map((b) => (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setSelectedBranch(b.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                      selectedBranch === b.key
                        ? 'bg-neutral-900 text-white border-neutral-900'
                        : 'bg-white text-neutral-700 border-neutral-200 hover:border-neutral-400'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>

              {activeSample ? (
                <div className="space-y-3">
                  {/* Totals summary + cheat sheet link */}
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-neutral-50 border border-neutral-200 rounded-lg p-3">
                    <div className="flex flex-wrap gap-3 text-xs">
                      {Object.entries(activeSample.totals || {}).map(([method, amt]) => (
                        <div key={method}>
                          <span className="text-[10px] uppercase font-bold text-neutral-500 block">
                            {METHOD_LABELS[method] || method}
                          </span>
                          <span className="font-black text-neutral-900">
                            LKR {Number(amt).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      ))}
                    </div>
                    <a
                      href={activeSample.cheatsheet_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-neutral-300 text-xs font-bold text-neutral-800 hover:bg-neutral-100 transition-colors"
                    >
                      <FileText size={13} aria-hidden="true" />
                      Allocation Cheat Sheet
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </div>

                  {/* Slip download list */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(activeSample.slips || []).map((slip) => (
                      <a
                        key={slip.filename}
                        href={slip.url}
                        download={slip.filename}
                        className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 hover:border-blue-600 hover:bg-blue-50/30 transition-colors group"
                      >
                        <div className="min-w-0">
                          <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 mb-1">
                            {METHOD_LABELS[slip.method] || slip.method}
                          </span>
                          <div className="text-xs font-bold text-slate-900 truncate">{slip.filename}</div>
                          <div className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            LKR {Number(slip.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                          </div>
                        </div>
                        <span className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-blue-600 group-hover:text-white text-slate-600 flex items-center justify-center shrink-0 transition-colors">
                          <Download size={14} aria-hidden="true" />
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-neutral-500 font-medium">
                  Sample slips are being generated. Refresh in a few seconds.
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <div className="bg-neutral-50 border border-neutral-200 rounded-lg p-3 flex items-center justify-between text-xs">
                <span className="font-bold text-neutral-600">Shared Demo Password:</span>
                <code className="px-2.5 py-1 rounded bg-white border border-neutral-300 font-mono font-bold text-neutral-900">
                  {info?.password || 'Demo@2026'}
                </code>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(info?.accounts || []).map((acc) => (
                  <div
                    key={acc.username}
                    className="p-3 rounded-lg border border-neutral-200 bg-white space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-neutral-900">{acc.full_name}</span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600">
                        {acc.role}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] font-bold text-blue-600">{acc.username}</div>
                    <p className="text-[11px] text-neutral-500 leading-snug">{acc.description}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-neutral-200 bg-neutral-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            {resetMsg && (
              <span
                className={`inline-flex items-center gap-1.5 font-bold ${
                  resetMsg.type === 'ok' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {resetMsg.type === 'ok' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                {resetMsg.text}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {canReset && (
              <button
                type="button"
                disabled={resetting}
                onClick={handleReset}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                  confirmReset
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'bg-white border border-slate-300 text-slate-800 hover:border-rose-300 hover:text-rose-600'
                }`}
              >
                <RefreshCw size={13} className={resetting ? 'animate-spin' : ''} aria-hidden="true" />
                {resetting
                  ? 'Resetting...'
                  : confirmReset
                  ? 'Confirm Reset Demo DB'
                  : 'Reset Demo Data'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DemoDrawer;
