'use client';

import React, { useEffect, useState, useContext } from 'react';
import { AuthContext } from '../context/AuthContext';
import { formatDay, money } from '../utils/format';
import { Field, Good, Problem, Tabs, Window, Working } from './ui';

const METHOD_LABELS = {
  cash: 'Cash deposit',
  card: 'Card settlement',
  amex: 'AMEX settlement',
  credit: 'Credit bill',
  driver_commission: 'Driver commission',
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

  const samples = info?.samples || [];
  const activeSample = samples.find((s) => s.key === selectedBranch) || samples[0];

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
        setResetMsg({ type: 'error', text: data.detail || 'The demo data was not reset. Please try again.' });
      } else {
        setResetMsg({ type: 'ok', text: 'Demo data reset. Loading it again.' });
        setTimeout(() => window.location.reload(), 900);
      }
    } catch {
      setResetMsg({ type: 'error', text: 'The demo data was not reset. Please check your connection.' });
    } finally {
      setResetting(false);
      setConfirmReset(false);
    }
  };

  const resetPanel = canReset && (
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
      <div className="min-w-0 flex-1 basis-52 text-soft">
        {resetMsg?.type === 'ok' && <Good>{resetMsg.text}</Good>}
        {resetMsg?.type === 'error' && <Problem>{resetMsg.text}</Problem>}
        {!resetMsg && (confirmReset ? 'This clears what every visitor has entered.' : 'Put the made-up data back as it was.')}
      </div>
      <button
        type="button"
        disabled={resetting}
        onClick={handleReset}
        className={`btn max-sm:w-full ${confirmReset ? 'bg-ink text-white' : 'btn-pale'}`}
      >
        {resetting ? 'Resetting' : confirmReset ? 'Confirm the reset' : 'Reset demo data'}
      </button>
    </div>
  );

  return (
    <Window
      title="Sample slips and help"
      note="Nothing here is connected to a real shop, bank or mailbox."
      onClose={onClose}
      footer={resetPanel}
      width="sm:max-w-[44rem]"
    >
      <Tabs
        label="Help"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { id: 'samples', label: 'Sample slips' },
          { id: 'accounts', label: 'Demo roles' },
        ]}
      />

      {loading && !info ? (
        <div className="py-10">
          <Working>Loading the sample slips</Working>
        </div>
      ) : activeTab === 'samples' ? (
        <div className="mt-5">
          <p>
            Save the slips of one branch. In the sales summary, open{' '}
            <strong className="whitespace-nowrap font-semibold">{formatDay(info?.open_date)}</strong> for that branch,
            enter the amounts from the cheat sheet, then upload the slips. The system reads them and compares the
            totals.
          </p>

          {activeSample ? (
            <>
              <div className="mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b-2 border-ink pb-4">
                <Field label="Branch" htmlFor="sampleBranch" className="w-full sm:w-64">
                  <select
                    id="sampleBranch"
                    value={activeSample.key}
                    onChange={(e) => setSelectedBranch(e.target.value)}
                    className="field"
                  >
                    {samples.map((sample) => (
                      <option key={sample.key} value={sample.key}>
                        {sample.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <a href={activeSample.cheatsheet_url} target="_blank" rel="noreferrer" className="link sm:pb-2.5">
                  Open the cheat sheet
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </div>

              <ul>
                {(activeSample.slips || []).map((slip) => (
                  <li key={slip.filename} className="flex items-baseline justify-between gap-5 border-b py-3.5">
                    <div className="min-w-0">
                      <p className="font-semibold">{METHOD_LABELS[slip.method] || slip.method}</p>
                      <p className="text-sm text-soft [overflow-wrap:anywhere]">{slip.filename}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold">{money(slip.amount)}</p>
                      <a href={slip.url} download={slip.filename} className="link">
                        Save<span className="sr-only"> {slip.filename}</span>
                      </a>
                    </div>
                  </li>
                ))}
              </ul>

              <h3 className="mt-7 font-semibold">Total for each payment method (LKR)</h3>
              <dl className="mt-1 grid gap-x-10 sm:grid-cols-2">
                {Object.entries(activeSample.totals || {}).map(([method, amount]) => (
                  <div key={method} className="flex items-baseline justify-between gap-5 border-b py-2">
                    <dt className="text-soft">{METHOD_LABELS[method] || method}</dt>
                    <dd>{money(amount)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="mt-6 text-soft">The sample slips are being made. Close this window and open it again in a few seconds.</p>
          )}
        </div>
      ) : (
        <div className="mt-5">
          <p>
            Every demo role has the password <strong className="font-semibold">{info?.password || 'Demo@2026'}</strong>
          </p>
          <ul className="mt-4 border-t-2 border-ink">
            {(info?.accounts || []).map((account) => (
              <li key={account.username} className="grid gap-x-8 border-b py-3.5 sm:grid-cols-[14rem_minmax(0,1fr)]">
                <div>
                  <p className="font-semibold">{account.full_name}</p>
                  <p className="text-soft">{account.username}</p>
                </div>
                <p className="max-sm:mt-1">{account.description}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Window>
  );
};

export default DemoDrawer;
