"""
Payment PDF Generation Service (Creditor-Only Payments)
=======================================================
Generates pre-aligned Sri Lankan cheque leaf PDFs and Creditor Payment Voucher /
Remittance Advice PDFs locally using ReportLab — completely decoupled from WebERP's
`create_gl_payment` / `get_gl_payment_documents` GL Payment API.

Cheque Leaf Coordinates (Calibrated directly against WebERP `test_spareparts` cheque PDFs):
  - Page MediaBox: 504.45 pt x 252.23 pt (178 mm x 89 mm standard cheque leaf)
  - Font: Helvetica 9.00 pt
  - Date digits (DDMMYYYY) at y = 222.85:
      x = [345.75, 364.17, 382.59, 401.01, 419.43, 437.85, 456.27, 474.69]
      * cheque_with_date: prints all 8 digits (DDMMYYYY)
      * cheque_without_date: omits century digits at slots 4 & 5 (419.43, 437.85) for
        pre-printed '20__' cheque leaves, matching WebERP's exact alignment.
  - Payee: (42.51, 186.01) -> **PAYEE NAME**
  - Amount in Words: Line 1 (51.01, 160.50), Line 2 (51.01, 139.25)
  - Amount in Figures: (351.42, 132.16) -> **1,234.56**
"""

from decimal import Decimal, ROUND_HALF_UP
from io import BytesIO
from datetime import datetime
from typing import List, Dict, Any, Optional

from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors


# Exact WebERP Sri Lankan Cheque Leaf dimensions (178mm x 89mm in points)
CHEQUE_PAGE_WIDTH = 504.45
CHEQUE_PAGE_HEIGHT = 252.23

# Exact calibrated date-box X coordinates (DDMMYYYY) and baseline Y
DATE_DIGIT_X = [345.75, 364.17, 382.59, 401.01, 419.43, 437.85, 456.27, 474.69]
DATE_DIGIT_Y = 222.85

PAYEE_X = 42.51
PAYEE_Y = 186.01

WORDS_X = 51.01
WORDS_Y_LINE1 = 160.50
WORDS_Y_LINE2 = 139.25
WORDS_MAX_WIDTH = 290.0  # stays cleanly left of amount-in-figures at x=351.42

AMOUNT_FIGURES_X = 351.42
AMOUNT_FIGURES_Y = 132.16


_ONES = [
    "", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE",
    "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN",
    "SEVENTEEN", "EIGHTEEN", "NINETEEN",
]
_TENS = [
    "", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"
]
_SCALES = ["", "THOUSAND", "MILLION", "BILLION", "TRILLION"]


def _int_to_words(n: int) -> str:
    """Convert a non-negative integer into uppercase English words."""
    if n == 0:
        return "ZERO"
    if n < 0:
        return "MINUS " + _int_to_words(-n)

    def _chunk(num: int) -> str:
        parts = []
        hundreds = num // 100
        rem = num % 100
        if hundreds:
            parts.append(f"{_ONES[hundreds]} HUNDRED")
        if rem:
            if rem < 20:
                parts.append(_ONES[rem])
            else:
                ten = rem // 10
                one = rem % 10
                parts.append(f"{_TENS[ten]} {_ONES[one]}".strip())
        return " ".join(parts)

    groups = []
    scale_idx = 0
    while n > 0:
        n, rem = divmod(n, 1000)
        if rem:
            label = _SCALES[scale_idx] if scale_idx < len(_SCALES) else ""
            chunk_str = _chunk(rem)
            groups.append(f"{chunk_str} {label}".strip())
        scale_idx += 1
    return " ".join(reversed(groups))


def amount_to_words_lkr(amount: float) -> str:
    """
    Convert a monetary amount to cheque-standard wording matching WebERP format:
      100.00     -> 'ONE HUNDRED and ZERO Cents Only'
      125450.50  -> 'ONE HUNDRED TWENTY FIVE THOUSAND FOUR HUNDRED FIFTY and FIFTY Cents Only'
    """
    dec = Decimal(str(amount or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if dec < 0:
        dec = abs(dec)
    rupees = int(dec)
    cents = int((dec - Decimal(rupees)) * 100)
    rupee_words = _int_to_words(rupees)
    cent_words = _int_to_words(cents)
    return f"{rupee_words} and {cent_words} Cents Only"


def _parse_ddmmyyyy(date_val: Optional[str]) -> str:
    """Return 8-digit DDMMYYYY string from ISO/slash dates or today's date."""
    s = str(date_val or "").strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
        try:
            dt = datetime.strptime(s[:10], fmt)
            return dt.strftime("%d%m%Y")
        except ValueError:
            continue
    return datetime.now().strftime("%d%m%Y")


def _wrap_text_two_lines(c: canvas.Canvas, text: str, font_name: str, font_size: float, max_width: float) -> List[str]:
    """Split text into at most two lines so it fits cleanly within max_width."""
    if c.stringWidth(text, font_name, font_size) <= max_width:
        return [text]
    words = text.split()
    line1_words = []
    idx = 0
    while idx < len(words):
        candidate = " ".join(line1_words + [words[idx]])
        if c.stringWidth(candidate, font_name, font_size) <= max_width or not line1_words:
            line1_words.append(words[idx])
            idx += 1
        else:
            break
    line1 = " ".join(line1_words)
    line2 = " ".join(words[idx:])
    return [line1, line2] if line2 else [line1]


def build_local_cheque_pdf(cheque_entries: List[Dict[str, Any]], with_date: bool = True) -> bytes:
    """
    Build a pre-aligned Sri Lankan cheque leaf PDF matching WebERP's exact printer alignment.
    Supports single-cheque (1 page) and multi-cheque batch payments (1 page per cheque).

    Each item in `cheque_entries` should contain:
      - payee: str
      - amount: float
      - date_str: str (YYYY-MM-DD or DD/MM/YYYY)
      - cheque_number: Optional[str]
    """
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=(CHEQUE_PAGE_WIDTH, CHEQUE_PAGE_HEIGHT))
    c.setTitle("Printable Cheque (With Date)" if with_date else "Printable Cheque (Without Date)")

    entries = cheque_entries or [{"payee": "SUPPLIER", "amount": 0.0, "date_str": ""}]
    for entry in entries:
        payee = str(entry.get("payee") or "SUPPLIER").strip().upper()[:65]
        amt = float(entry.get("amount") or 0.0)
        ddmmyyyy = _parse_ddmmyyyy(entry.get("date_str"))

        c.setFont("Helvetica", 9.0)

        # 1. Date digits (DDMMYYYY)
        # Matching WebERP: with_date prints all 8 digits; without_date omits century '20' (slots 4,5)
        for i, ch in enumerate(ddmmyyyy[:8]):
            if not with_date and i in (4, 5):
                continue
            c.drawString(DATE_DIGIT_X[i], DATE_DIGIT_Y, ch)

        # 2. Payee line
        c.drawString(PAYEE_X, PAYEE_Y, f"**{payee}**")

        # 3. Amount in words (wrapped cleanly across WebERP's Line 1 & Line 2 baselines)
        words_text = f"**{amount_to_words_lkr(amt)}**"
        wrapped = _wrap_text_two_lines(c, words_text, "Helvetica", 9.0, WORDS_MAX_WIDTH)
        c.drawString(WORDS_X, WORDS_Y_LINE1, wrapped[0])
        if len(wrapped) > 1 and wrapped[1]:
            c.drawString(WORDS_X, WORDS_Y_LINE2, wrapped[1])

        # 4. Amount in figures
        c.drawString(AMOUNT_FIGURES_X, AMOUNT_FIGURES_Y, f"**{amt:,.2f}**")

        c.showPage()

    c.save()
    return buf.getvalue()


def build_creditor_payment_voucher_pdf(
    supplier_name: str,
    sbu: str,
    payment_method: str,
    bank_account_code: Any,
    cheque_number: str,
    erp_reference: str,
    narrative: str,
    total_amount: float,
    date_str: str,
    invoices: Optional[List[Dict[str, Any]]] = None,
) -> bytes:
    """
    Build an audit-ready A4 Creditor Payment Voucher / Remittance Advice PDF using ReportLab.
    Includes company header, payment details, real cheque number, creditor ERP reference,
    amount in figures & words, itemized invoice settlement table, and approval signature lines.
    """
    buf = BytesIO()
    width, height = A4
    c = canvas.Canvas(buf, pagesize=A4)
    c.setTitle(f"Creditor Payment Voucher - {erp_reference or cheque_number or 'Payment'}")

    margin_x = 46
    content_w = width - (2 * margin_x)
    y = height - 48

    # ── Top Accent Bar & Header ─────────────────────────────────────────────
    c.setFillColor(colors.HexColor("#111827"))
    c.rect(margin_x, y - 42, content_w, 46, fill=1, stroke=0)

    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(margin_x + 16, y - 16, "KANDY TYRE HOUSE — CREDITOR PAYMENT VOUCHER")
    c.setFont("Helvetica", 8.5)
    c.setFillColor(colors.HexColor("#D1D5DB"))
    c.drawString(margin_x + 16, y - 31, "Official Remittance Advice & Supplier Settlement Confirmation (webERP Creditor Account)")

    y -= 62

    # ── Metadata Box ────────────────────────────────────────────────────────
    is_cheque = str(payment_method or "").strip().lower() == "cheque"
    ref_label = "Cheque Number:" if is_cheque else "Voucher / Ref No:"

    meta_rows = [
        ("Payment Date:", date_str or datetime.now().strftime("%d/%m/%Y"), "Target SBU:", str(sbu or "—")),
        ("Paid To (Supplier):", str(supplier_name or "Supplier")[:48], "Payment Method:", str(payment_method or "Payment")),
        (ref_label, str(cheque_number or "—")[:38], "Bank Account Code:", str(bank_account_code or "—")),
        ("ERP Creditor Ref:", str(erp_reference or "SYNCED")[:38], "Settlement Type:", "Creditor Account Payment"),
    ]

    box_h = len(meta_rows) * 20 + 28
    c.setFillColor(colors.HexColor("#F9FAFB"))
    c.setStrokeColor(colors.HexColor("#E5E7EB"))
    c.setLineWidth(0.75)
    c.roundRect(margin_x, y - box_h, content_w, box_h, 6, fill=1, stroke=1)

    row_y = y - 18
    for l1, v1, l2, v2 in meta_rows:
        c.setFont("Helvetica-Bold", 8.5)
        c.setFillColor(colors.HexColor("#6B7280"))
        c.drawString(margin_x + 12, row_y, l1)
        c.drawString(margin_x + 295, row_y, l2)

        c.setFont("Helvetica-Bold", 9)
        c.setFillColor(colors.HexColor("#111827"))
        c.drawString(margin_x + 106, row_y, v1)
        c.drawString(margin_x + 390, row_y, v2)
        row_y -= 20

    # Narrative row inside meta box
    c.setFont("Helvetica-Bold", 8.5)
    c.setFillColor(colors.HexColor("#6B7280"))
    c.drawString(margin_x + 12, row_y, "Narrative / Memo:")
    c.setFont("Helvetica", 8.5)
    c.setFillColor(colors.HexColor("#1F2937"))
    c.drawString(margin_x + 106, row_y, str(narrative or "Supplier Payment")[:78])

    y -= (box_h + 16)

    # ── Total Amount Banner ─────────────────────────────────────────────────
    amt_val = float(total_amount or 0.0)
    words_full = f"Sri Lankan Rupees {amount_to_words_lkr(amt_val)}"
    words_lines = _wrap_text_two_lines(c, words_full, "Helvetica", 8.5, content_w - 24)
    amt_box_h = 46 if len(words_lines) == 1 else 58

    c.setFillColor(colors.HexColor("#ECFDF5"))
    c.setStrokeColor(colors.HexColor("#A7F3D0"))
    c.roundRect(margin_x, y - amt_box_h, content_w, amt_box_h, 6, fill=1, stroke=1)

    c.setFont("Helvetica-Bold", 10)
    c.setFillColor(colors.HexColor("#065F46"))
    c.drawString(margin_x + 12, y - 18, "TOTAL AMOUNT PAID:")
    c.setFont("Helvetica-Bold", 13)
    c.drawRightString(margin_x + content_w - 12, y - 19, f"LKR {amt_val:,.2f}")

    c.setFont("Helvetica", 8.5)
    c.setFillColor(colors.HexColor("#047857"))
    c.drawString(margin_x + 12, y - 35, words_lines[0])
    if len(words_lines) > 1:
        c.drawString(margin_x + 12, y - 47, words_lines[1])

    y -= (amt_box_h + 20)

    # ── Settled Supplier Invoices Table ─────────────────────────────────────
    c.setFont("Helvetica-Bold", 9.5)
    c.setFillColor(colors.HexColor("#111827"))
    c.drawString(margin_x, y, "SETTLED SUPPLIER INVOICES")
    y -= 10

    col_x = [margin_x, margin_x + 125, margin_x + 225, margin_x + 315, margin_x + 410]
    c.setFillColor(colors.HexColor("#F3F4F6"))
    c.rect(margin_x, y - 18, content_w, 18, fill=1, stroke=0)
    c.setFont("Helvetica-Bold", 8)
    c.setFillColor(colors.HexColor("#374151"))
    c.drawString(col_x[0] + 6, y - 13, "Supplier Invoice No")
    c.drawString(col_x[1] + 4, y - 13, "PO Number")
    c.drawString(col_x[2] + 4, y - 13, "Cheque / Ref #")
    c.drawString(col_x[3] + 4, y - 13, "ERP Payment Ref")
    c.drawRightString(margin_x + content_w - 6, y - 13, "Amount (LKR)")
    y -= 20

    inv_rows = invoices or []
    if not inv_rows:
        inv_rows = [{
            "invoice_no": "—",
            "po_number": "—",
            "cheque_number": cheque_number or "—",
            "erp_ref": erp_reference or "SYNCED",
            "amount": amt_val,
        }]

    c.setFont("Helvetica", 8.5)
    for row in inv_rows[:18]:
        if y < 140:
            break
        c.setStrokeColor(colors.HexColor("#E5E7EB"))
        c.line(margin_x, y - 16, margin_x + content_w, y - 16)
        c.setFillColor(colors.HexColor("#111827"))
        c.drawString(col_x[0] + 6, y - 12, str(row.get("invoice_no") or "—")[:22])
        c.drawString(col_x[1] + 4, y - 12, str(row.get("po_number") or "—")[:18])
        c.drawString(col_x[2] + 4, y - 12, str(row.get("cheque_number") or cheque_number or "—")[:16])
        c.drawString(col_x[3] + 4, y - 12, str(row.get("erp_ref") or erp_reference or "—")[:18])
        c.drawRightString(margin_x + content_w - 6, y - 12, f"{float(row.get('amount') or 0):,.2f}")
        y -= 18

    # ── Signature Lines ─────────────────────────────────────────────────────
    sig_y = max(92, min(y - 68, 220))
    sig_labels = ["Prepared by", "Checked by", "Approved by", "Received by (Supplier)"]
    slot_w = content_w / 4.0
    for idx, label in enumerate(sig_labels):
        sx = margin_x + (idx * slot_w)
        c.setStrokeColor(colors.HexColor("#9CA3AF"))
        c.setLineWidth(0.75)
        c.line(sx + 8, sig_y, sx + slot_w - 8, sig_y)
        c.setFont("Helvetica", 8)
        c.setFillColor(colors.HexColor("#4B5563"))
        c.drawCentredString(sx + (slot_w / 2.0), sig_y - 13, label)

    # ── Footer ──────────────────────────────────────────────────────────────
    c.setFont("Helvetica", 7.5)
    c.setFillColor(colors.HexColor("#9CA3AF"))
    c.drawString(
        margin_x,
        36,
        f"Generated by KTH Financial Automation | Creditor Payment Ref: {erp_reference or 'SYNCED'} | SBU: {sbu or '—'}",
    )

    c.showPage()
    c.save()
    return buf.getvalue()
