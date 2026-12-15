import crypto from 'crypto';
import { query, SEED_VERSION } from './db';
import { ALLOWED_ACCOUNTS } from './accounts';
import { hashPassword } from './auth';
import { saveDemoFile } from './files';
import { generateTransferReceipt } from './receipt';
import { sessionDbKey, r2 } from './reconciliation';
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  STREAMS,
  makeRng,
  colomboTodayStr,
  addDaysStr,
  diffDaysStr,
  weekdayOfStr,
  genInvoices,
} from './demo';

const SEED_DAYS = Number(process.env.DEMO_SEED_DAYS || '30') || 30;
const RECENT_DAYS = 12;

const CUSTOMERS = [
  'Lanka Transport (Pvt) Ltd',
  'Ceylon Haulage',
  'Perera & Sons',
  'Silva Motors',
  'Island Logistics',
  'Central Transit Services',
  'Rajarata Freight',
  'Fernando Auto Care',
];

const VARIANCE_NOTES = [
  'Bank deposit short - cashier error, confirmed with branch manager',
  'Card batch settled next business day, bank statement attached',
  'POS terminal variance - acquirer confirmation on file',
  'Cash counted short at deposit, adjusted by journal',
];

const USER_LABELS = {
  harbour: 'Harbour Branch',
  central: 'Central Branch',
  airport: 'Airport Branch',
  spareparts: 'Spareparts Branch',
};

function escXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colomboIso(dayStr, hour = 18, minute = 30) {
  return `${dayStr}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`;
}

function md5Hex(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function shortId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

/** Render a crisp synthetic bank/POS/invoice slip SVG (tiny ~1.2 KB, or convertible to PNG via sharp). */
function renderSlipSvg({ title, rows, amountText, handwritten = false, creditStamp = false }) {
  let y = 152;
  const rowsXml = rows
    .filter(([, v]) => v != null && v !== '')
    .map(([label, value]) => {
      const line = `<text x="28" y="${y}" font-size="16" fill="#555" font-family="Arial,Helvetica,sans-serif">${escXml(label)}</text>
        <text x="230" y="${y}" font-size="18" font-weight="600" fill="#111" font-family="Arial,Helvetica,sans-serif">${escXml(value)}</text>`;
      y += 38;
      return line;
    })
    .join('\n');

  const lineY = y + 8;
  const amtLabelY = lineY + 34;
  const amtValY = amtLabelY + 48;
  const amtColor = handwritten ? '#1e2bb8' : '#0a0a0a';
  const amtStyle = handwritten ? 'font-style="italic"' : '';

  let stampXml = '';
  if (creditStamp) {
    const sy = Math.max(amtValY + 30, 470);
    stampXml = `
      <rect x="30" y="${sy}" width="540" height="185" fill="none" stroke="#b41414" stroke-width="3"/>
      <rect x="36" y="${sy + 6}" width="528" height="36" fill="#faebeb" stroke="#b41414" stroke-width="1"/>
      <text x="300" y="${sy + 30}" text-anchor="middle" font-size="18" font-weight="700" fill="#b41414" font-family="Arial,Helvetica,sans-serif">CREDIT / INSURANCE APPROVED</text>
      <polyline points="60,${sy + 112} 95,${sy + 90} 125,${sy + 116} 165,${sy + 94} 225,${sy + 110}" fill="none" stroke="#192d82" stroke-width="3"/>
      <polyline points="345,${sy + 110} 380,${sy + 88} 415,${sy + 114} 455,${sy + 92} 515,${sy + 108}" fill="none" stroke="#192d82" stroke-width="3"/>
      <line x1="50" y1="${sy + 130}" x2="250" y2="${sy + 130}" stroke="#444" stroke-width="1"/>
      <line x1="335" y1="${sy + 130}" x2="545" y2="${sy + 130}" stroke="#444" stroke-width="1"/>
      <text x="150" y="${sy + 154}" text-anchor="middle" font-size="16" fill="#222" font-family="Arial,Helvetica,sans-serif">Branch Manager</text>
      <text x="440" y="${sy + 154}" text-anchor="middle" font-size="16" fill="#222" font-family="Arial,Helvetica,sans-serif">Technical Consultant</text>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="600" height="780" viewBox="0 0 600 780">
  <rect x="0" y="0" width="600" height="780" fill="#ffffff"/>
  <rect x="10" y="10" width="580" height="760" fill="none" stroke="#282828" stroke-width="2"/>
  <rect x="10" y="10" width="580" height="74" fill="#14285a"/>
  <text x="28" y="48" font-size="28" font-weight="800" fill="#ffffff" font-family="Arial,Helvetica,sans-serif">DEMO BANK PLC</text>
  <text x="28" y="72" font-size="13" fill="#c8d2f0" font-family="Arial,Helvetica,sans-serif">FICTIONAL DOCUMENT - DEMO DATA</text>
  <text x="28" y="116" font-size="23" font-weight="700" fill="#111111" font-family="Arial,Helvetica,sans-serif">${escXml(title)}</text>
  ${rowsXml}
  <line x1="28" y1="${lineY}" x2="572" y2="${lineY}" stroke="#787878" stroke-width="1"/>
  <text x="28" y="${amtLabelY}" font-size="16" fill="#555555" font-family="Arial,Helvetica,sans-serif">AMOUNT (LKR)</text>
  <text x="28" y="${amtValY}" font-size="40" font-weight="800" ${amtStyle} fill="${amtColor}" font-family="Arial,Helvetica,sans-serif">${escXml(amountText)}</text>
  ${stampXml}
  <text x="28" y="752" font-size="13" fill="#969696" font-family="Arial,Helvetica,sans-serif">SAMPLE DOCUMENT - NOT A REAL TRANSACTION</text>
</svg>`;
}

async function renderSlipPng({ title, rows, amountText, handwritten = false, creditStamp = false }) {
  const React = (await import('react')).default;
  const { ImageResponse } = await import('next/og');
  const h = React.createElement;

  const validRows = rows.filter(([, v]) => v != null && v !== '');

  const rowElements = validRows.map(([label, value], idx) =>
    h(
      'div',
      {
        key: String(idx),
        style: {
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          marginBottom: 14,
          fontSize: 18,
        },
      },
      h('div', { style: { display: 'flex', width: 205, color: '#555555' } }, String(label)),
      h('div', { style: { display: 'flex', color: '#111111', fontWeight: 700 } }, String(value))
    )
  );

  const stampElement = creditStamp
    ? h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            marginTop: 26,
            border: '3px solid #b41414',
            padding: 10,
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              justifyContent: 'center',
              backgroundColor: '#faebeb',
              border: '1px solid #b41414',
              color: '#b41414',
              fontSize: 18,
              fontWeight: 700,
              padding: '6px 0',
            },
          },
          'CREDIT / INSURANCE APPROVED'
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'row',
              justifyContent: 'space-between',
              marginTop: 18,
              paddingLeft: 18,
              paddingRight: 18,
            },
          },
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', width: 210 } },
            h(
              'svg',
              { width: 170, height: 38, viewBox: '0 0 170 38' },
              h('polyline', {
                points: '8,28 42,10 74,30 112,12 162,24',
                fill: 'none',
                stroke: '#192d82',
                strokeWidth: 3,
              })
            ),
            h('div', { style: { display: 'flex', width: '100%', height: 1, backgroundColor: '#444444' } }),
            h('div', { style: { display: 'flex', marginTop: 6, fontSize: 15, color: '#222222' } }, 'Branch Manager')
          ),
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', width: 210 } },
            h(
              'svg',
              { width: 170, height: 38, viewBox: '0 0 170 38' },
              h('polyline', {
                points: '10,26 48,8 82,29 120,11 164,23',
                fill: 'none',
                stroke: '#192d82',
                strokeWidth: 3,
              })
            ),
            h('div', { style: { display: 'flex', width: '100%', height: 1, backgroundColor: '#444444' } }),
            h('div', { style: { display: 'flex', marginTop: 6, fontSize: 15, color: '#222222' } }, 'Technical Consultant')
          )
        )
      )
    : null;

  const tree = h(
    'div',
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        width: 600,
        height: 780,
        backgroundColor: '#ffffff',
        padding: 12,
        fontFamily: 'sans-serif',
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          border: '2px solid #282828',
          justifyContent: 'space-between',
        },
      },
      h(
        'div',
        { style: { display: 'flex', flexDirection: 'column' } },
        h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#14285a',
              padding: '16px 22px',
            },
          },
          h('div', { style: { display: 'flex', fontSize: 28, fontWeight: 800, color: '#ffffff' } }, 'DEMO BANK PLC'),
          h('div', { style: { display: 'flex', fontSize: 13, color: '#c8d2f0', marginTop: 4 } }, 'FICTIONAL DOCUMENT - DEMO DATA')
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', padding: '22px 24px' } },
          h('div', { style: { display: 'flex', fontSize: 23, fontWeight: 700, color: '#111111', marginBottom: 22 } }, String(title)),
          ...rowElements,
          h('div', { style: { display: 'flex', width: '100%', height: 1, backgroundColor: '#787878', marginTop: 10, marginBottom: 18 } }),
          h('div', { style: { display: 'flex', fontSize: 16, color: '#555555' } }, 'AMOUNT (LKR)'),
          h(
            'div',
            {
              style: {
                display: 'flex',
                fontSize: 40,
                fontWeight: 800,
                color: handwritten ? '#1e2bb8' : '#0a0a0a',
                marginTop: 6,
              },
            },
            String(amountText)
          ),
          stampElement
        )
      ),
      h(
        'div',
        { style: { display: 'flex', padding: '0 24px 16px 24px', fontSize: 13, color: '#888888' } },
        'SAMPLE DOCUMENT - NOT A REAL TRANSACTION'
      )
    )
  );

  const imgRes = new ImageResponse(tree, { width: 600, height: 780 });
  return Buffer.from(await imgRes.arrayBuffer());
}

async function renderSlipAsset(opts, asPng) {
  if (!asPng) {
    const svg = renderSlipSvg(opts);
    return { buffer: Buffer.from(svg, 'utf-8'), ext: 'svg', contentType: 'image/svg+xml' };
  }
  try {
    const pngBuf = await renderSlipPng(opts);
    return { buffer: pngBuf, ext: 'png', contentType: 'image/png' };
  } catch (err) {
    console.warn('[demoSeed] ImageResponse PNG render failed, falling back to SVG:', err.message);
    const svg = renderSlipSvg(opts);
    return { buffer: Buffer.from(svg, 'utf-8'), ext: 'svg', contentType: 'image/svg+xml' };
  }
}

function fmtAmount(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function computeIssues(breakdown, slips, stream) {
  const declared = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0 };
  for (const inv of breakdown) {
    for (const k of Object.keys(declared)) {
      declared[k] += Number(inv.allocations[k] || 0);
    }
  }
  const verified = { cash: 0, card: 0, amex: 0, credit: 0, driver_commission: 0 };
  for (const s of slips) {
    const m = String(s.payment_method || '').toLowerCase();
    if (m in verified) verified[m] += Number(s.extracted_amount || 0);
  }
  const issues = [];
  for (const m of Object.keys(declared)) {
    const variance = verified[m] - declared[m];
    if ((declared[m] > 0 || verified[m] > 0) && Math.abs(variance) > 0.01) {
      const displayMethod =
        stream.sbu === 'spareparts' && stream.branch ? `${m} - ${stream.branch}` : m;
      issues.push({
        issue_id: shortId('issue'),
        payment_method: displayMethod,
        expected_amount: r2(declared[m]),
        verified_amount: r2(verified[m]),
        variance: r2(variance),
        status: 'UNRESOLVED',
        resolved_at: null,
        resolution_note: null,
        resolution_action: null,
      });
    }
  }
  const expectedRevenue = r2(breakdown.reduce((sum, i) => sum + Number(i.total_amount || 0), 0));
  const declaredTotal = r2(Object.values(declared).reduce((a, b) => a + b, 0));
  const verifiedTotal = r2(Object.values(verified).reduce((a, b) => a + b, 0));
  return {
    issues,
    totals: {
      expected_revenue: expectedRevenue,
      declared_ledger: declaredTotal,
      verified_ocr: verifiedTotal,
      variance: r2(verifiedTotal - declaredTotal),
    },
  };
}

async function buildSession({
  stream,
  dayStr,
  todayStr,
  startStr,
  scenario = null,
  forcedMethod = null,
  forcedDelta = null,
  folder = 'reconciliation_slips',
  filePrefix = 'demo_',
  asPng = false,
  allowCancel = true,
  filesQueue = [],
}) {
  const srng = makeRng(`scn|${stream.key}|${dayStr}`);
  const age = diffDaysStr(todayStr, dayStr);
  let effScenario = scenario;
  if (!effScenario) {
    const r = srng.random();
    effScenario =
      r < 0.52
        ? 'ok'
        : r < 0.64
        ? 'short'
        : r < 0.70
        ? 'surplus'
        : r < 0.84
        ? 'settled'
        : r < 0.91
        ? 'cancel_mismatch'
        : 'ok_with_cancel';
    if (age > RECENT_DAYS && (effScenario === 'short' || effScenario === 'surplus')) {
      effScenario = 'settled';
    }
  }

  const branchKey = stream.auditor.split('@')[0];
  const userName = USER_LABELS[branchKey] || 'Branch User';
  const invoices = genInvoices(stream, dayStr, startStr);

  if ((effScenario === 'cancel_mismatch' || effScenario === 'ok_with_cancel') && allowCancel) {
    const pick = srng.choice(invoices);
    pick.allocations = {
      cash: 0,
      card: 0,
      amex: 0,
      credit: 0,
      cancel: pick.total_amount,
      driver_commission: 0,
    };
  } else if (!allowCancel) {
    for (const inv of invoices) {
      if (inv.allocations.cancel > 0) {
        inv.allocations = {
          cash: inv.total_amount,
          card: 0,
          amex: 0,
          credit: 0,
          cancel: 0,
          driver_commission: 0,
        };
      }
    }
  }

  const rng = makeRng(`slip|${stream.key}|${dayStr}`);
  const accts = ALLOWED_ACCOUNTS[stream.sbu];
  const slips = [];
  const sampleManifestSlips = [];
  const queueRows = [];

  async function makeSlip(method, amount, rows, title, extra = {}, creditStamp = false) {
    const slipId = `slip-${crypto.randomBytes(5).toString('hex')}`;
    const { buffer, ext, contentType } = await renderSlipAsset(
      { title, rows, amountText: fmtAmount(amount), creditStamp },
      asPng
    );
    const filename = `${filePrefix}${method}_${slipId}.${ext}`;
    const relPath = `${folder}/${filename}`;
    const hash = md5Hex(buffer);
    filesQueue.push({ path: relPath, contentType, data: buffer });
    const url = `/uploads/${relPath}`;

    sampleManifestSlips.push({ filename, method, amount: r2(amount), url });

    return {
      slip_id: slipId,
      filename,
      payment_method: method,
      extracted_amount: r2(amount),
      uploaded_at: colomboIso(dayStr, 18, 30),
      url,
      account_no: null,
      vehicle_no: null,
      reference_no: null,
      file_hash: hash,
      invoice_id: null,
      uploader_sbu: branchKey,
      date: dayStr,
      slip_date: dayStr,
      remarks: null,
      description: null,
      terminal_id: null,
      batch_no: null,
      invoice_no: null,
      customer_name: null,
      customer_phone: null,
      debtor_code: null,
      supervisor: null,
      po_ref: null,
      line_items: null,
      is_delayed: false,
      delay_reason: null,
      uploaded_by: stream.auditor,
      uploaded_by_name: userName,
      _relPath: relPath,
      ...extra,
    };
  }

  // Cash deposits
  const cashTotal = r2(invoices.reduce((s, i) => s + i.allocations.cash, 0));
  if (cashTotal > 0) {
    const parts = Math.max(1, Math.floor(cashTotal / 200000) + (cashTotal % 200000 ? 1 : 0));
    let remain = cashTotal;
    for (let p = 0; p < parts; p++) {
      const amt = r2(p === parts - 1 ? remain : cashTotal / parts);
      remain = r2(remain - amt);
      const acct = accts.cash[0];
      const ref = `DEP${rng.int(100000, 999999)}`;
      slips.push(
        await makeSlip(
          'cash',
          amt,
          [
            ['Date', dayStr],
            ['Account No', acct],
            ['Deposit No', ref],
            ['Type', 'CASH DEPOSIT'],
          ],
          'CASH DEPOSIT SLIP',
          { account_no: acct, reference_no: ref, remarks: 'Cash deposit' }
        )
      );
    }
  }

  // Card
  const cardTotal = r2(invoices.reduce((s, i) => s + i.allocations.card, 0));
  if (cardTotal > 0) {
    const splits = cardTotal > 120000 && srng.random() < 0.6 ? [r2(cardTotal * 0.55), r2(cardTotal - r2(cardTotal * 0.55))] : [cardTotal];
    for (const amt of splits) {
      const acct = accts.card[0];
      const tid = String(rng.int(10000000, 99999999));
      const batch = String(rng.int(100, 999));
      const ref = `RRN${rng.int(100000000, 999999999)}`;
      slips.push(
        await makeSlip(
          'card',
          amt,
          [
            ['Date', dayStr],
            ['Merchant A/C', acct],
            ['Terminal ID', tid],
            ['Batch No', batch],
            ['Ref No', ref],
          ],
          'CARD SETTLEMENT',
          { account_no: acct, terminal_id: tid, batch_no: batch, reference_no: ref }
        )
      );
    }
  }

  // AMEX
  const amexTotal = r2(invoices.reduce((s, i) => s + i.allocations.amex, 0));
  if (amexTotal > 0) {
    const acct = accts.amex[0];
    const tid = String(rng.int(10000000, 99999999));
    const batch = String(rng.int(100, 999));
    const ref = `RRN${rng.int(100000000, 999999999)}`;
    slips.push(
      await makeSlip(
        'amex',
        amexTotal,
        [
          ['Date', dayStr],
          ['Merchant A/C', acct],
          ['Terminal ID', tid],
          ['Batch No', batch],
          ['Ref No', ref],
        ],
        'AMEX SETTLEMENT',
        { account_no: acct, terminal_id: tid, batch_no: batch, reference_no: ref }
      )
    );
  }

  // Credit bills
  for (const inv of invoices) {
    if (inv.allocations.credit > 0) {
      const cust = rng.choice(CUSTOMERS);
      const debtor = `DB${rng.int(1000, 9999)}`;
      slips.push(
        await makeSlip(
          'credit',
          inv.allocations.credit,
          [
            ['Date', dayStr],
            ['Invoice No', inv.invoice_id],
            ['Customer', cust],
            ['Debtor Code', debtor],
            ['Terms', '30 days'],
          ],
          'CREDIT SALE INVOICE',
          {
            invoice_id: inv.invoice_id,
            invoice_no: inv.invoice_id,
            customer_name: cust,
            debtor_code: debtor,
            reference_no: inv.invoice_id,
          },
          true
        )
      );
    }
  }

  // Driver commission
  const dcTotal = r2(invoices.reduce((s, i) => s + i.allocations.driver_commission, 0));
  if (dcTotal > 0) {
    const ref = `DC${rng.int(10000, 99999)}`;
    slips.push(
      await makeSlip(
        'driver_commission',
        dcTotal,
        [
          ['Date', dayStr],
          ['Voucher No', ref],
          ['Paid to', 'Driver / Agent'],
        ],
        'COMMISSION VOUCHER',
        { reference_no: ref, description: 'Driver commission' }
      )
    );
  }

  // Cancelled invoices (2 slips each)
  for (const inv of invoices) {
    if (inv.allocations.cancel > 0) {
      const mismatch = effScenario === 'cancel_mismatch';
      const veh1 = `CAB-${rng.int(1000, 9999)}`;
      const veh2 = mismatch ? `CAD-${rng.int(1000, 9999)}` : veh1;
      const pair = [
        await makeSlip(
          'cancel',
          inv.total_amount,
          [
            ['Date', dayStr],
            ['Invoice Ref', inv.invoice_id],
            ['Vehicle No', veh1],
            ['Document', '1 of 2'],
          ],
          'CANCELLATION REQUEST',
          { invoice_id: inv.invoice_id, vehicle_no: veh1, reference_no: inv.invoice_id }
        ),
        await makeSlip(
          'cancel',
          inv.total_amount,
          [
            ['Date', dayStr],
            ['Invoice Ref', inv.invoice_id],
            ['Vehicle No', veh2],
            ['Document', '2 of 2'],
          ],
          'MANAGER APPROVAL',
          { invoice_id: inv.invoice_id, vehicle_no: veh2, reference_no: inv.invoice_id }
        ),
      ];
      slips.push(...pair);

      if (mismatch) {
        const cleanPair = pair.map(({ _relPath, ...rest }) => rest);
        queueRows.push({
          queue_id: shortId('cmq'),
          session_date: dayStr,
          sbu: stream.sbu,
          branch: stream.branch,
          invoice_id: inv.invoice_id,
          mismatch_note: `Vehicle mismatch: ${veh1} vs ${veh2}.`,
          uploaded_slips: cleanPair,
          status: age <= RECENT_DAYS ? 'PENDING' : 'REVIEWED',
          reviewed_by: age <= RECENT_DAYS ? null : 'accountant_higher@demo',
          reviewed_at: age <= RECENT_DAYS ? null : colomboIso(addDaysStr(dayStr, 1), 10, 15),
        });
      }
    }
  }

  // Perturb one slip for shortage / surplus / settled scenarios
  if (['short', 'settled', 'surplus'].includes(effScenario)) {
    const allowedMethods = forcedMethod ? [forcedMethod] : ['cash', 'card'];
    const candidates = slips.filter((s) => allowedMethods.includes(s.payment_method));
    if (candidates.length > 0) {
      const victim = srng.choice(candidates);
      let delta =
        forcedDelta != null
          ? Number(forcedDelta)
          : srng.choice([500, 1000, 1500, 2500, 3200.5, 4000]);
      delta = effScenario === 'surplus' ? Math.abs(delta) : -Math.min(Math.abs(delta), victim.extracted_amount / 2);
      victim.extracted_amount = r2(victim.extracted_amount + delta);

      const { buffer, contentType } = await renderSlipAsset(
        {
          title: victim.payment_method === 'cash' ? 'CASH DEPOSIT SLIP' : 'CARD SETTLEMENT',
          rows: [
            ['Date', dayStr],
            ['Account No', victim.account_no],
            ['Reference', victim.reference_no],
            ['Terminal ID', victim.terminal_id],
          ],
          amountText: fmtAmount(victim.extracted_amount),
        },
        asPng
      );
      victim.file_hash = md5Hex(buffer);
      filesQueue.push({ path: victim._relPath, contentType, data: buffer });
    }
  }

  const breakdown = invoices.map((i) => ({
    invoice_id: i.invoice_id,
    customer: 'Walk-in',
    total_amount: i.total_amount,
    manager_name: i.manager_name,
    allocations: {
      cash: r2(i.allocations.cash),
      card: r2(i.allocations.card),
      amex: r2(i.allocations.amex),
      credit: r2(i.allocations.credit),
      cancel: r2(i.allocations.cancel),
      driver_commission: r2(i.allocations.driver_commission),
    },
  }));

  const { issues, totals } = computeIssues(breakdown, slips, stream);
  let status = issues.length > 0 ? 'DISCREPANCY' : 'RECONCILED';

  if (effScenario === 'settled' && issues.length > 0) {
    const settleIso = colomboIso(addDaysStr(dayStr, 1), 11, 5);
    for (const iss of issues) {
      const adj = r2(iss.expected_amount - iss.verified_amount);
      slips.push({
        slip_id: shortId('settle-virtual'),
        filename: `Settlement_Journal_${iss.payment_method.toUpperCase()}_MANUAL_ADJUSTMENT.pdf`,
        payment_method: iss.payment_method.toUpperCase(),
        extracted_amount: adj,
        uploaded_at: settleIso,
        is_settlement: true,
        url: null,
        uploaded_by: 'accountant@demo',
        uploaded_by_name: 'Demo Accountant',
      });
      const note = srng.choice(VARIANCE_NOTES);
      Object.assign(iss, {
        status: 'RESOLVED',
        resolved_at: settleIso,
        resolution_note: note,
        resolution_action: 'MANUAL_ADJUSTMENT',
        resolution_documents: [],
        verified_amount: iss.expected_amount,
        variance: 0,
        resolved_by: 'accountant@demo',
        resolved_by_name: 'Demo Accountant',
        settlement_log: [
          {
            by: 'accountant@demo',
            by_name: 'Demo Accountant',
            at: settleIso,
            action: 'MANUAL_ADJUSTMENT',
            note,
            files: [],
            amount_added: adj,
            resulting_status: 'RESOLVED',
          },
        ],
      });
    }
    totals.verified_ocr = r2(
      slips
        .filter((s) => String(s.payment_method || '').toLowerCase() !== 'cancel')
        .reduce((sum, s) => sum + Number(s.extracted_amount || 0), 0)
    );
    totals.variance = r2(totals.verified_ocr - totals.declared_ledger);
    status = 'SETTLED';
  }

  const cleanSlips = slips.map(({ _relPath, ...rest }) => rest);

  const session = {
    date: dayStr,
    sbu: stream.sbu,
    status,
    submission_status: 'SUBMITTED',
    submitted_branches: stream.branch ? [stream.branch] : [],
    created_at: colomboIso(dayStr, 18, 30),
    updated_at: effScenario === 'settled' ? colomboIso(addDaysStr(dayStr, 1), 11, 5) : colomboIso(dayStr, 18, 30),
    auditor_id: stream.auditor,
    totals,
    breakdown,
    uploaded_slips: cleanSlips,
    issues,
    spareparts_breakdown: [],
  };

  return { session, queueRows, sampleManifestSlips, invoices, cleanSlips };
}

async function applyDemoTransfer(sender, receiver, method, amount, txDayStr) {
  const txId = shortId('tx');
  const transfersForPdf = [{ method, amount }];
  const sReceipt = await generateTransferReceipt(txId, sender.date, receiver.date, transfersForPdf, true, {
    temporary: false,
  });
  const rReceipt = await generateTransferReceipt(txId, sender.date, receiver.date, transfersForPdf, false, {
    temporary: false,
  });
  const atIso = colomboIso(txDayStr, 11, 20);
  const performed = {
    performed_by: 'accountant_higher@demo',
    performed_by_name: 'Demo Accountant (Higher)',
    performed_at: atIso,
  };

  // Sender OUT
  sender.uploaded_slips.push({
    slip_id: `transfer-out-${txId}-${method}`,
    filename: sReceipt.filename,
    payment_method: method,
    extracted_amount: -amount,
    uploaded_at: atIso,
    url: sReceipt.url,
    account_no: `To ${receiver.date}`,
    vehicle_no: null,
    ...performed,
  });
  for (const iss of sender.issues) {
    if (iss.payment_method === method) {
      iss.variance = r2(iss.variance - amount);
      iss.verified_amount = r2(iss.verified_amount - amount);
      if (Math.abs(iss.variance) < 0.01) {
        iss.variance = 0;
        iss.status = 'RESOLVED';
        iss.resolved_at = atIso;
        iss.resolution_action = 'TRANSFERRED_OUT';
      }
    }
  }
  sender.totals.verified_ocr = r2(sender.totals.verified_ocr - amount);
  sender.totals.variance = r2(sender.totals.variance - amount);
  if (sender.issues.every((i) => i.status === 'RESOLVED')) sender.status = 'SETTLED';

  // Receiver IN
  receiver.uploaded_slips.push({
    slip_id: `transfer-in-${txId}-${method}`,
    filename: rReceipt.filename,
    payment_method: method,
    extracted_amount: amount,
    uploaded_at: atIso,
    url: rReceipt.url,
    account_no: `From ${sender.date}`,
    vehicle_no: null,
    ...performed,
  });
  for (const iss of receiver.issues) {
    if (iss.payment_method === method) {
      iss.variance = r2(iss.variance + amount);
      iss.verified_amount = r2(iss.verified_amount + amount);
      if (Math.abs(iss.variance) < 0.01) {
        iss.variance = 0;
        iss.status = 'RESOLVED';
        iss.resolved_at = atIso;
        iss.resolution_action = 'TRANSFERRED_IN';
      }
    }
  }
  receiver.totals.verified_ocr = r2(receiver.totals.verified_ocr + amount);
  receiver.totals.variance = r2(receiver.totals.variance + amount);
  if (receiver.issues.every((i) => i.status === 'RESOLVED')) receiver.status = 'SETTLED';

  const itemsLog = [{ method, amount }];
  for (const [obj, dir] of [
    [sender, 'OUT'],
    [receiver, 'IN'],
  ]) {
    if (!obj.transfers) obj.transfers = [];
    obj.transfers.push({
      transaction_id: txId,
      direction: dir,
      from_date: sender.date,
      to_date: receiver.date,
      sbu: sender.sbu,
      items: itemsLog,
      ...performed,
    });
  }
}

async function batchInsertDemoFiles(files) {
  // Deduplicate by path (keep last write)
  const byPath = new Map();
  for (const f of files) byPath.set(f.path, f);
  const unique = Array.from(byPath.values());

  const CHUNK = 25;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const slice = unique.slice(i, i + CHUNK);
    const params = [];
    const tuples = [];
    let p = 1;
    for (const item of slice) {
      tuples.push(`($${p++}, $${p++}, $${p++}, NULL)`);
      params.push(item.path, item.contentType, item.data);
    }
    await query(
      `INSERT INTO demo_files (path, content_type, data, expires_at)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (path) DO UPDATE
         SET content_type = EXCLUDED.content_type,
             data = EXCLUDED.data,
             expires_at = NULL,
             created_at = NOW()`,
      params
    );
  }
}

export async function seedDemo({ reset = false } = {}) {
  if (reset) {
    await query(`DELETE FROM demo_sales_invoices`);
    await query(`DELETE FROM sales_reconciliation_sessions`);
    await query(`DELETE FROM cancel_mismatch_queue`);
    await query(`DELETE FROM handwriting_review_queue`);
    await query(`DELETE FROM reconciliation_slips`);
    await query(`DELETE FROM audit_logs`);
    await query(`DELETE FROM demo_files`);
    // Keep the demo users in place so nobody is signed out or refused while data is rebuilt
    await query(`DELETE FROM users WHERE NOT (username = ANY($1))`, [
      DEMO_ACCOUNTS.map((a) => a.username),
    ]);
  }

  const todayStr = colomboTodayStr(0);
  const openDayStr = colomboTodayStr(-1);
  const lastSessionStr = colomboTodayStr(-2);
  const startStr = colomboTodayStr(-(SEED_DAYS + 2));

  // 1. Demo users
  const pwHash = await hashPassword(DEMO_PASSWORD);
  for (const acc of DEMO_ACCOUNTS) {
    await query(
      `INSERT INTO users (id, username, hashed_password, role, full_name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (username) DO UPDATE
         SET hashed_password = EXCLUDED.hashed_password,
             role = EXCLUDED.role,
             full_name = EXCLUDED.full_name`,
      [crypto.randomUUID(), acc.username, pwHash, acc.role, acc.full_name]
    );
  }

  // Pick guaranteed recent non-Sunday showcase days
  const recentNonSunday = [];
  for (let k = 0; k < 16; k++) {
    const d = addDaysStr(lastSessionStr, -k);
    if (weekdayOfStr(d) !== 0) recentNonSunday.push(d);
  }
  const liveSurplusDay = recentNonSunday[0];
  const liveShortDay = recentNonSunday[1];
  const cancelShowcaseDay = recentNonSunday[2];
  const txSenderDay = recentNonSunday[4];
  const txReceiverDay = recentNonSunday[5];

  const sessionsMap = new Map();
  const filesQueue = [];
  const invoiceRows = [];
  const slipRows = [];
  const cancelRows = [];

  let curDay = startStr;
  while (curDay <= todayStr) {
    const isOpen = curDay === openDayStr || curDay === todayStr;
    const isSunday = weekdayOfStr(curDay) === 0;
    if (!isSunday || isOpen) {
      for (const stream of STREAMS) {
        const invs = genInvoices(stream, curDay, startStr);
        for (const inv of invs) {
          invoiceRows.push([stream.sbu, curDay, inv.invoice_id, inv.total_amount, inv.manager_name]);
        }

        if (curDay <= lastSessionStr && curDay >= colomboTodayStr(-SEED_DAYS) && !isSunday) {
          let forcedScn = null;
          let forcedMethod = null;
          let forcedDelta = null;
          if (stream.key === 'harbour' && curDay === liveSurplusDay) {
            forcedScn = 'surplus';
            forcedMethod = 'cash';
            forcedDelta = 2500;
          } else if (stream.key === 'harbour' && curDay === liveShortDay) {
            forcedScn = 'short';
            forcedMethod = 'cash';
            forcedDelta = 2500;
          } else if (stream.key === 'harbour' && curDay === txSenderDay) {
            forcedScn = 'surplus';
            forcedMethod = 'cash';
            forcedDelta = 3000;
          } else if (stream.key === 'harbour' && curDay === txReceiverDay) {
            forcedScn = 'short';
            forcedMethod = 'cash';
            forcedDelta = 3000;
          } else if (stream.key === 'central' && curDay === cancelShowcaseDay) {
            forcedScn = 'cancel_mismatch';
          }

          const built = await buildSession({
            stream,
            dayStr: curDay,
            todayStr,
            startStr,
            scenario: forcedScn,
            forcedMethod,
            forcedDelta,
            asPng: false, // crisp SVG for history (~1.2 KB each)
            filesQueue,
          });
          sessionsMap.set(`${stream.key}|${curDay}`, built.session);
          for (const s of built.cleanSlips) {
            if (!s.is_settlement) slipRows.push(s);
          }
          cancelRows.push(...built.queueRows);
        }
      }
    }
    curDay = addDaysStr(curDay, 1);
  }

  // Batch insert synthetic sales invoices
  const INV_CHUNK = 120;
  for (let i = 0; i < invoiceRows.length; i += INV_CHUNK) {
    const slice = invoiceRows.slice(i, i + INV_CHUNK);
    const params = [];
    const tuples = [];
    let p = 1;
    for (const row of slice) {
      tuples.push(`($${p++}, $${p++}::date, $${p++}, $${p++}, $${p++})`);
      params.push(...row);
    }
    await query(
      `INSERT INTO demo_sales_invoices (sbu, date, invoice_id, total_amount, manager_name)
       VALUES ${tuples.join(', ')}`,
      params
    );
  }

  // Apply seeded surplus transfer (with PDF vouchers saved into demo_files)
  const sSend = sessionsMap.get(`harbour|${txSenderDay}`);
  const sRecv = sessionsMap.get(`harbour|${txReceiverDay}`);
  if (sSend && sRecv) {
    await applyDemoTransfer(sSend, sRecv, 'cash', 3000, addDaysStr(txSenderDay, 1));
  }

  // Attach spareparts_breakdown to harbour / central sessions
  for (const [k, sess] of sessionsMap.entries()) {
    const [streamKey, dStr] = k.split('|');
    if (streamKey === 'harbour' || streamKey === 'central') {
      const sp = sessionsMap.get(`sp_${streamKey}|${dStr}`);
      if (sp) sess.spareparts_breakdown = [...sp.breakdown];
    }
  }

  // Save sessions
  for (const sess of sessionsMap.values()) {
    const dbKey = sessionDbKey(sess);
    await query(
      `INSERT INTO sales_reconciliation_sessions (id, date, session_data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (date) DO UPDATE SET session_data = EXCLUDED.session_data`,
      [crypto.randomUUID(), dbKey, JSON.stringify(sess)]
    );
  }

  // Save cancel mismatch queue rows
  for (const q of cancelRows) {
    await query(
      `INSERT INTO cancel_mismatch_queue
         (queue_id, session_date, sbu, branch, invoice_id, mismatch_note, uploaded_slips, status, reviewed_at, reviewed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)
       ON CONFLICT (queue_id) DO NOTHING`,
      [
        q.queue_id,
        q.session_date,
        q.sbu,
        q.branch,
        q.invoice_id,
        q.mismatch_note,
        JSON.stringify(q.uploaded_slips),
        q.status,
        q.reviewed_at,
        q.reviewed_by,
      ]
    );
  }

  // Save ReconciliationSlip records in chunks
  const seenSlip = new Set();
  const uniqSlips = slipRows.filter((s) => {
    if (!s.slip_id || seenSlip.has(s.slip_id)) return false;
    seenSlip.add(s.slip_id);
    return true;
  });
  const SLIP_CHUNK = 80;
  for (let i = 0; i < uniqSlips.length; i += SLIP_CHUNK) {
    const slice = uniqSlips.slice(i, i + SLIP_CHUNK);
    const params = [];
    const tuples = [];
    let p = 1;
    for (const s of slice) {
      tuples.push(`($${p++}, $${p++}, $${p++}, $${p++}::jsonb)`);
      params.push(s.slip_id, s.reference_no, s.extracted_amount, JSON.stringify(s));
    }
    await query(
      `INSERT INTO reconciliation_slips (slip_id, reference_no, amount, extracted_data)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (slip_id) DO NOTHING`,
      params
    );
  }

  // 3. Handwriting Review Queue (3 recent pending items anchored to real sessions)
  const hwSpecs = [
    ['harbour', 'cash', recentNonSunday[2], 32500.0],
    ['central', 'card', recentNonSunday[3], 48750.0],
    ['airport', 'cash', recentNonSunday[4], 19400.0],
  ];
  for (const [sbu, method, dStr, amount] of hwSpecs) {
    const qid = shortId('hrq');
    const slipId = `slip-${crypto.randomBytes(5).toString('hex')}`;
    const acct = ALLOWED_ACCOUNTS[sbu][method][0];
    const ref = `HW-${makeRng(qid).int(10000, 99999)}`;
    const fname = `demo_handwritten_${qid}.svg`;
    const relPath = `reconciliation_slips/${fname}`;
    const svg = renderSlipSvg({
      title: `${method.toUpperCase()} DEPOSIT SLIP (HANDWRITTEN)`,
      rows: [
        ['Date', dStr],
        ['Account No', acct],
        ['Reference', `${ref} (handwritten)`],
      ],
      amountText: fmtAmount(amount),
      handwritten: true,
    });
    const buf = Buffer.from(svg, 'utf-8');
    filesQueue.push({ path: relPath, contentType: 'image/svg+xml', data: buf });

    await query(
      `INSERT INTO handwriting_review_queue
         (queue_id, slip_id, filename, file_path, file_url, file_hash, extracted_data, payment_method, sbu, session_date, suspected_fields, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11::jsonb, 'PENDING')`,
      [
        qid,
        slipId,
        fname,
        relPath,
        `/uploads/${relPath}`,
        md5Hex(buf),
        JSON.stringify({
          amount,
          extracted_amount: amount,
          payment_method: method,
          date: dStr,
          slip_date: dStr,
          account_no: acct,
          reference_no: ref,
          uploader_sbu: sbu,
        }),
        method,
        sbu,
        dStr,
        JSON.stringify(['amount', 'reference_no']),
      ]
    );
  }

  // 4. Seed initial audit logs
  const seedAudits = [
    ['harbour@demo', 'DATA_MODIFICATION', 'COMMIT_RECONCILIATION', '/api/v2/reconciliation/commit', colomboIso(lastSessionStr, 18, 35), { sbu: 'harbour', date: lastSessionStr }],
    ['central@demo', 'DATA_MODIFICATION', 'COMMIT_RECONCILIATION', '/api/v2/reconciliation/commit', colomboIso(lastSessionStr, 18, 42), { sbu: 'central', date: lastSessionStr }],
    ['accountant@demo', 'DATA_MODIFICATION', 'SETTLE_DISCREPANCY', '/api/v2/reconciliation/history/settle', colomboIso(openDayStr, 10, 15), { sbu: 'airport', action: 'MANUAL_ADJUSTMENT' }],
    ['accountant_higher@demo', 'DATA_MODIFICATION', 'SHARE_SURPLUS', '/api/v2/reconciliation/history/share', colomboIso(addDaysStr(txSenderDay, 1), 11, 20), { sbu: 'harbour', from: txSenderDay, to: txReceiverDay, amount: 3000 }],
    ['superadmin@demo', 'AUTHENTICATION', 'DEMO_SEED_READY', '/api/demo/info', new Date().toISOString(), { sessions: sessionsMap.size }],
  ];
  for (const [uid, cat, act, res, ts, meta] of seedAudits) {
    await query(
      `INSERT INTO audit_logs
         (id, timestamp, correlation_id, user_id, ip_address, user_agent, event_category, event_action, action_status, resource_accessed, payload)
       VALUES ($1, $2, $3, $4, '127.0.0.1', 'AutoLedger Demo Seeder', $5, $6, 'SUCCESS', $7, $8::jsonb)`,
      [crypto.randomUUID(), ts, shortId('demo'), uid, cat, act, res, JSON.stringify(meta)]
    );
  }

  // 5. Downloadable Sample Slips (PNG via sharp!) + Cheat Sheets + Manifest for openDayStr
  const manifestBranches = [];
  for (const stream of STREAMS) {
    const built = await buildSession({
      stream,
      dayStr: openDayStr,
      todayStr,
      startStr,
      scenario: 'ok',
      folder: 'demo_samples',
      filePrefix: `${stream.key}_`,
      asPng: true, // PNG for live OpenAI Vision OCR upload testing
      allowCancel: false,
      filesQueue,
    });

    const cheatFn = `${stream.key}_${openDayStr}_cheatsheet.txt`;
    const totalsByMethod = {};
    const lines = [
      `LIVE DEMO CHEAT SHEET - ${stream.label} - ${openDayStr}`,
      'Select this SBU + date, allocate each invoice to the payment type below,',
      'then upload the matching sample slip images to test live OCR.',
      '',
    ];
    for (const inv of built.invoices) {
      const kinds = Object.entries(inv.allocations)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${k.toUpperCase()} ${fmtAmount(v)}`)
        .join(', ');
      lines.push(`Invoice ${inv.invoice_id} (${inv.manager_name}) ${fmtAmount(inv.total_amount)} -> ${kinds}`);
      for (const [k, v] of Object.entries(inv.allocations)) {
        if (v > 0) totalsByMethod[k] = r2((totalsByMethod[k] || 0) + v);
      }
    }
    lines.push('', 'Sample slips:');
    for (const s of built.sampleManifestSlips) {
      lines.push(`  ${s.filename}  [${s.method}]  LKR ${fmtAmount(s.amount)}`);
    }
    filesQueue.push({
      path: `demo_samples/${cheatFn}`,
      contentType: 'text/plain; charset=utf-8',
      data: Buffer.from(lines.join('\n'), 'utf-8'),
    });

    manifestBranches.push({
      key: stream.key,
      label: stream.label,
      sbu: stream.sbu,
      date: openDayStr,
      cheatsheet_url: `/uploads/demo_samples/${cheatFn}`,
      totals: totalsByMethod,
      // Lets the practice day be filled in with one click
      allocations: Object.fromEntries(built.invoices.map((inv) => [inv.invoice_id, inv.allocations])),
      slips: built.sampleManifestSlips,
    });
  }

  const manifestJson = JSON.stringify({ seed_version: SEED_VERSION, open_date: openDayStr, branches: manifestBranches }, null, 2);
  filesQueue.push({
    path: 'demo_samples/manifest.json',
    contentType: 'application/json; charset=utf-8',
    data: Buffer.from(manifestJson, 'utf-8'),
  });

  // Persist all seeded files into Supabase Postgres `demo_files` table
  await batchInsertDemoFiles(filesQueue);

  return { sessions: sessionsMap.size, files: filesQueue.length, openDate: openDayStr };
}
