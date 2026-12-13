import { jsPDF } from 'jspdf';
import { saveDemoFile } from './files';

/**
 * Generates an in-memory PDF transfer voucher and stores it in Supabase Postgres `demo_files`.
 * @param {string} transactionId
 * @param {string} senderDate
 * @param {string} receiverDate
 * @param {Array<{method: string, amount: number}>} transfers
 * @param {boolean} isSender
 * @param {object} [opts]
 * @param {boolean} [opts.temporary=true]
 */
export async function generateTransferReceipt(
  transactionId,
  senderDate,
  receiverDate,
  transfers,
  isSender,
  { temporary = true } = {}
) {
  const direction = isSender ? 'OUT' : 'IN';
  const filename = `transfer_${direction}_${transactionId}.pdf`;

  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

  // Header bar
  doc.setFillColor(30, 58, 138);
  doc.rect(40, 36, 532, 46, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('AutoLedger - Internal Transfer Voucher (DEMO)', 56, 65);

  // Direction subheading
  doc.setFontSize(13);
  if (isSender) {
    doc.setTextColor(200, 24, 24);
    doc.text('TRANSFER OUT (SURPLUS DEDUCTION)', 40, 110);
  } else {
    doc.setTextColor(16, 130, 64);
    doc.text('TRANSFER IN (SHORTAGE RESOLUTION)', 40, 110);
  }

  // Metadata
  doc.setTextColor(30, 30, 30);
  doc.setFontSize(10);
  const meta = [
    ['Transaction ID:', transactionId],
    ['Generated At:', nowStr],
    ['From Date:', senderDate],
    ['To Date:', receiverDate],
  ];
  let y = 138;
  for (const [label, val] of meta) {
    doc.setFont('helvetica', 'bold');
    doc.text(label, 40, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(val), 160, y);
    y += 18;
  }

  // Items table
  y += 16;
  doc.setFillColor(44, 62, 80);
  doc.rect(40, y, 532, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.text('Payment Method', 56, y + 16);
  doc.text('Amount (LKR)', 556, y + 16, { align: 'right' });

  y += 24;
  let total = 0;
  doc.setTextColor(20, 20, 20);
  doc.setFont('helvetica', 'normal');
  for (const t of transfers) {
    const amt = Number(t.amount || 0);
    total += amt;
    doc.setDrawColor(210, 210, 210);
    doc.rect(40, y, 532, 24);
    doc.text(String(t.method || '').toUpperCase(), 56, y + 16);
    doc.text(amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 556, y + 16, {
      align: 'right',
    });
    y += 24;
  }

  // Total row
  doc.setFillColor(235, 235, 235);
  doc.rect(40, y, 532, 26, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.text('TOTAL', 56, y + 17);
  doc.text(total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 556, y + 17, {
    align: 'right',
  });

  // Signatures
  y += 72;
  doc.setFont('helvetica', 'normal');
  doc.line(70, y, 250, y);
  doc.line(350, y, 530, y);
  doc.setFont('helvetica', 'italic');
  doc.text('Prepared By', 160, y + 16, { align: 'center' });
  doc.text('Authorized By', 440, y + 16, { align: 'center' });

  const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
  const url = await saveDemoFile({
    path: `reconciliation_slips/${filename}`,
    data: pdfBuffer,
    contentType: 'application/pdf',
    temporary,
  });

  return { url, filename };
}
