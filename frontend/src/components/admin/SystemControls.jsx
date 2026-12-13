import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { toast, ToastContainer } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { Loader2, RefreshCw, Server, ShieldAlert, FlaskConical, Clock, Mail, Lock, CalendarClock, ScanLine, ShieldCheck, FileText, BarChart3 } from 'lucide-react';

/**
 * Admin Panel → System Controls
 * One place for all global switches:
 *   • Supplier Invoice Processing → ERP environment (TEST sandbox / PRODUCTION) + Spareparts source
 *   • Sales Summary → existing system settings & email cut-off time
 *     (uses the already existing /api/admin/system-settings and /api/admin/app-config endpoints;
 *      the Sales Summary pages themselves are not modified)
 */

const Switch = ({ checked, disabled, onChange, tone = 'emerald', label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 kth-focus-ring ${
      checked ? (tone === 'red' ? 'bg-[#ee1c24]' : 'bg-emerald-600') : 'bg-neutral-300'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

const ControlRow = ({ icon: Icon, title, description, badge, children }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 border-b border-neutral-100 last:border-b-0">
    <div className="flex items-start gap-3.5 min-w-0">
      <div className="w-9 h-9 rounded-lg bg-neutral-100 border border-neutral-200 text-neutral-700 flex items-center justify-center shrink-0">
        <Icon size={16} aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-black text-neutral-900">{title}</p>
          {badge}
        </div>
        <p className="text-xs text-neutral-500 mt-1 leading-relaxed">{description}</p>
      </div>
    </div>
    <div className="shrink-0 flex items-center gap-3">{children}</div>
  </div>
);

const Section = ({ icon: Icon, title, subtitle, accent = 'border-l-[#ee1c24]', children }) => (
  <section className={`erp-panel overflow-hidden border-l-4 ${accent}`}>
    <div className="px-5 py-3.5 border-b border-neutral-200 bg-neutral-50 flex items-start gap-2.5">
      {Icon && <Icon size={16} className="text-neutral-700 mt-0.5 shrink-0" aria-hidden="true" />}
      <div>
        <h3 className="text-xs font-black uppercase tracking-wider text-neutral-900">{title}</h3>
        {subtitle && <p className="text-[11px] font-medium text-neutral-500 mt-0.5">{subtitle}</p>}
      </div>
    </div>
    {children}
  </section>
);

const SystemControls = ({ token }) => {
  const headers = { Authorization: `Bearer ${token}` };
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState(null);
  const [erp, setErp] = useState(null);
  const [settings, setSettings] = useState({});
  const [emailTime, setEmailTime] = useState('11:00');
  const [emailTimeDraft, setEmailTimeDraft] = useState('11:00');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [erpRes, setRes, cfgRes] = await Promise.all([
        axios.get('/api/admin/erp-mode', { headers }),
        axios.get('/api/admin/system-settings', { headers }),
        axios.get('/api/admin/app-config', { headers }),
      ]);
      setErp(erpRes.data);
      setSettings(setRes.data || {});
      const t = cfgRes.data?.email_trigger_time || '11:00';
      setEmailTime(t);
      setEmailTimeDraft(t);
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to load system controls');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const updateErp = async (key, body, successMsg) => {
    setBusyKey(key);
    try {
      const res = await axios.post('/api/admin/erp-mode', body, { headers });
      setErp(res.data);
      toast.success(successMsg(res.data));
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to update ERP mode');
    } finally {
      setBusyKey(null);
    }
  };

  const toggleProduction = () => {
    const next = !erp.production_mode;
    if (
      next &&
      !window.confirm(
        'Switch the Supplier module to PRODUCTION?\n\nItems, POs, GRNs, supplier invoices and payments will be written to the LIVE branch databases instead of the test_spareparts sandbox.'
      )
    ) {
      return;
    }
    updateErp(
      'erp_prod',
      { production_mode: next },
      (d) => (d.production_mode ? 'Supplier module is now in PRODUCTION mode' : 'Supplier module is back in TEST sandbox mode')
    );
  };

  const toggleLegacy = () =>
    updateErp(
      'erp_legacy',
      { use_legacy_spareparts: !erp.use_legacy_spareparts },
      (d) => (d.use_legacy_spareparts ? 'Spareparts now uses legacy_old_spareparts' : 'Spareparts now uses the new spareparts DB')
    );

  const toggleSetting = async (key, currentValue) => {
    setBusyKey(key);
    try {
      await axios.post('/api/admin/system-settings', { key, value: !currentValue }, { headers });
      setSettings((prev) => ({ ...prev, [key]: !currentValue }));
      toast.success(`${key} updated`);
    } catch (e) {
      toast.error(e.response?.data?.detail || `Failed to update ${key}`);
    } finally {
      setBusyKey(null);
    }
  };

  const saveEmailTime = async () => {
    setBusyKey('email_time');
    try {
      await axios.post('/api/admin/app-config', { email_trigger_time: emailTimeDraft }, { headers });
      setEmailTime(emailTimeDraft);
      toast.success('Email trigger time updated');
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Failed to update email trigger time');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading || !erp) {
    return (
      <div className="p-12 flex items-center justify-center gap-3 text-neutral-400 font-bold">
        <Loader2 size={18} className="animate-spin" /> Loading controls…
      </div>
    );
  }

  const autoYesterday = settings.auto_set_yesterday_date !== false; // default ON when never saved

  return (
    <div className="max-w-4xl w-full space-y-6">
      <ToastContainer position="top-right" />
      <div className="flex justify-end">
        <button
          type="button"
          onClick={load}
          className="px-3.5 py-2 bg-white border border-neutral-300 hover:bg-neutral-100 rounded-lg text-[11px] font-bold uppercase tracking-wider text-neutral-700 flex items-center gap-1.5 transition-colors kth-focus-ring"
        >
          <RefreshCw size={12} aria-hidden="true" /> Reload
        </button>
      </div>

      {/* ───────── Supplier Invoice Processing / ERP ───────── */}
      <Section
        icon={FileText}
        title="Supplier Invoice Processing — ERP Environment"
        subtitle="Applies to Draft PO, GRN, supplier invoices and payments for every branch login"
        accent="border-l-[#ee1c24]"
      >
        <ControlRow
          icon={erp.production_mode ? ShieldAlert : FlaskConical}
          title="Production Mode"
          badge={
            <span
              className={`erp-badge ${
                erp.production_mode ? 'bg-red-50 text-red-700 border-red-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {erp.production_mode ? 'PRODUCTION' : 'TEST'}
            </span>
          }
          description={
            erp.production_mode
              ? 'LIVE: writes go to each branch’s real SBU. Turn OFF to return to the safe sandbox.'
              : 'SAFE: all writes (create item / PO / GRN / invoice / payment) go to the test_spareparts sandbox. Reads still use real branch data.'
          }
        >
          <Switch label="Toggle Production Mode" checked={erp.production_mode} tone="red" disabled={busyKey === 'erp_prod'} onChange={toggleProduction} />
        </ControlRow>

        <ControlRow
          icon={Server}
          title="Spareparts source: legacy_old_spareparts"
          description="ON: Spareparts logins and HQ read suppliers / item history from legacy_old_spareparts (314 suppliers, real PO history). OFF: use the new spareparts DB."
        >
          <Switch label="Toggle legacy spareparts source" checked={erp.use_legacy_spareparts} disabled={busyKey === 'erp_legacy'} onChange={toggleLegacy} />
        </ControlRow>

        <ControlRow
          icon={ScanLine}
          title="Draft PO OCR Digitize Option"
          badge={
            <span
              className={`erp-badge ${
                settings.po_creation_ocr_enabled
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-neutral-100 text-neutral-600 border-neutral-200'
              }`}
            >
              {settings.po_creation_ocr_enabled ? 'ENABLED' : 'DISABLED (MANUAL ONLY)'}
            </span>
          }
          description="When disabled, the OCR scan/upload box is hidden, leaving only the direct Manual PO creation (Search & Select) method. Turn ON whenever paper slip OCR is required."
        >
          <Switch
            label="Toggle Draft PO OCR Digitize Option"
            checked={!!settings.po_creation_ocr_enabled}
            disabled={busyKey === 'po_creation_ocr_enabled'}
            onChange={() => toggleSetting('po_creation_ocr_enabled', !!settings.po_creation_ocr_enabled)}
          />
        </ControlRow>

        <ControlRow
          icon={ShieldCheck}
          title="Draft PO Qty Limit Policy (Sold Since Last)"
          badge={
            <span
              className={`erp-badge ${
                settings.po_strict_qty_limit !== false
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {settings.po_strict_qty_limit !== false ? 'ENFORCED (MAX = SOLD)' : 'MANUAL OVERRIDE ALLOWED'}
            </span>
          }
          description="When enabled, draft purchase orders strictly enforce that quantities cannot exceed units sold since the last PO (items with 0 sales are locked to 0 qty). When disabled, procurement staff can adjust quantities beyond past sales."
        >
          <Switch
            label="Toggle Draft PO Qty Limit Policy"
            checked={settings.po_strict_qty_limit !== false}
            disabled={busyKey === 'po_strict_qty_limit'}
            onChange={() => toggleSetting('po_strict_qty_limit', settings.po_strict_qty_limit !== false)}
          />
        </ControlRow>

        <div className="p-5 bg-neutral-50 border-t border-neutral-200">
          <p className="text-[10px] font-black uppercase tracking-widest text-neutral-500 mb-2.5">Current SBU routing</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {Object.entries(erp.routing || {}).map(([branch, r]) => (
              <div key={branch} className="flex items-center justify-between bg-white border border-neutral-200 rounded-lg px-3.5 py-2">
                <span className="text-xs font-black text-neutral-800 capitalize">{branch}</span>
                <span className="text-[10px] font-semibold text-neutral-500">
                  write → <span className="font-mono font-bold text-neutral-900">{r.write_sbu}</span> · read →{' '}
                  <span className="font-mono font-bold text-neutral-900">{r.read_sbu}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </Section>

      {/* ───────── Sales Summary controllers (existing settings) ───────── */}
      <Section
        icon={BarChart3}
        title="Sales Summary — Existing Controllers"
        subtitle="Same settings as the System Settings table, gathered here. Sales Summary behaviour is unchanged."
        accent="border-l-neutral-900"
      >
        <ControlRow
          icon={Mail}
          title="Email paused"
          description="Pause the automatic Sales Summary e-mail."
        >
          <Switch label="Toggle email paused" checked={!!settings.email_paused} disabled={busyKey === 'email_paused'} onChange={() => toggleSetting('email_paused', !!settings.email_paused)} />
        </ControlRow>

        <ControlRow
          icon={Lock}
          title="Lock date paused"
          description="ON: the date lock on Sales Summary submissions is paused."
        >
          <Switch label="Toggle lock date paused" checked={!!settings.lock_date_paused} disabled={busyKey === 'lock_date_paused'} onChange={() => toggleSetting('lock_date_paused', !!settings.lock_date_paused)} />
        </ControlRow>

        <ControlRow
          icon={CalendarClock}
          title="Auto-set yesterday’s date"
          description="ON (default): the Sales Summary date is pre-set to yesterday."
        >
          <Switch label="Toggle auto-set yesterday date" checked={autoYesterday} disabled={busyKey === 'auto_set_yesterday_date'} onChange={() => toggleSetting('auto_set_yesterday_date', autoYesterday)} />
        </ControlRow>

        <ControlRow
          icon={Clock}
          title="Email trigger / cut-off time"
          description="Daily time (HH:MM) when the Sales Summary e-mail job runs."
        >
          <input
            type="time"
            aria-label="Email trigger cut-off time"
            value={emailTimeDraft}
            onChange={(e) => setEmailTimeDraft(e.target.value)}
            className="px-3 py-1.5 border border-neutral-300 rounded-lg text-sm font-mono font-bold tabular-nums text-neutral-900 focus:ring-2 focus:ring-[#ee1c24]/20 focus:border-[#ee1c24] focus:outline-none"
          />
          <button
            type="button"
            onClick={saveEmailTime}
            disabled={busyKey === 'email_time' || emailTimeDraft === emailTime}
            className="px-4 py-2 bg-[#ee1c24] hover:bg-[#d0141b] text-white rounded-lg text-xs font-bold uppercase tracking-wider disabled:opacity-40 transition-colors kth-focus-ring"
          >
            {busyKey === 'email_time' ? 'Saving…' : 'Save'}
          </button>
        </ControlRow>
      </Section>
    </div>
  );
};

export default SystemControls;
