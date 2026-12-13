import os
import re
import base64
import json
import fitz
from fastapi import UploadFile
from openai import AsyncOpenAI
from dotenv import load_dotenv
import asyncio
import uuid
from pydantic import BaseModel, Field
from typing import List, Optional
from app.services.image_preprocessor import (
    preprocess_invoice_image,
    preprocess_invoice_image_suppress_background,
    rotate_image_bytes,
    crop_header_high_contrast,
)


class DynamicRow(BaseModel):
    cells: List[str] = Field(description="The values for this row, corresponding exactly to the table_headers order. Do not skip empty cells; use an empty string.")


class HeaderInvoiceNoSchema(BaseModel):
    invoice_number: Optional[str] = Field(default=None, description="The printed Invoice No / Tax Invoice No / Bill No (NEVER the invoice date).")


class SupplierInvoiceSchema(BaseModel):
    document_type: Optional[str] = Field(default=None, description="INVOICE, PO, or GRN")
    header_edge: Optional[str] = Field(default="TOP", description="Which edge of the image is the top letterhead/company title closest to: TOP, RIGHT, LEFT, or BOTTOM.")
    supplier: Optional[str] = Field(default=None, description="Vendor/supplier name. Usually found prominently at the top.")
    billed_to: Optional[str] = Field(default=None, description="Who is being billed")
    invoice_number: Optional[str] = Field(default=None, description="Document ID printed next to 'Invoice No' / 'Tax Invoice No' / 'Bill No'. NEVER copy a calendar date like 11/21/2026 here.")
    po_number: Optional[str] = Field(default=None, description="Purchase Order reference. Prioritize handwritten P.O. Number if present.")
    invoice_date: Optional[str] = Field(default=None, description="Date printed on invoice.")
    payment_terms: Optional[str] = Field(default=None, description="e.g. 'Net 30', 'COD'")
    currency: Optional[str] = Field(default="LKR", description="e.g. 'LKR', 'USD' (default 'LKR')")
    subtotal: Optional[str] = Field(default=None, description="Amount before/after line items as labeled 'Sub Total' or 'Value of Goods'.")
    header_discount: Optional[str] = Field(default=None, description="Numeric invoice-level discount value ONLY (e.g. footer 'Discount Amount: -79,887.50' -> '79887.50', or '20% Discount for 2 month credit' -> '20'). Return null if none.")
    header_discount_type: Optional[str] = Field(default=None, description="'PERCENT' if percentage discount (e.g. '20% Discount'), or 'AMOUNT' if currency amount.")
    header_discount_note: Optional[str] = Field(default=None, description="Exact printed or handwritten text describing any invoice-level discount or credit term note (e.g. '20% Discount for 2 month credit', 'Discount Amount: -79,887.50').")
    tax: Optional[str] = Field(default=None, description="VAT/tax amount. If VAT box is blank, return null.")
    shipping: Optional[str] = Field(default=None, description="Freight/delivery charge")
    total_qty: Optional[str] = Field(default=None, description="Printed footer total quantity count if explicitly shown (e.g. '30.00' from '30.00 Nos'). Do NOT calculate if absent.")
    grand_total: Optional[str] = Field(default=None, description="Final payable/printed total amount in full rupees (e.g. '85,300' -> '85300', NEVER drop trailing zeroes to '85.3').")
    table_headers: List[str] = Field(default_factory=list, description="The exact column headers found on the invoice table.")
    table_rows: List[DynamicRow] = Field(default_factory=list, description="The extracted rows of the table.")

load_dotenv()
import httpx

SUPPLIER_INVOICE_OCR_MODEL = os.getenv("SUPPLIER_INVOICE_OCR_MODEL", "gpt-5.4-mini")
SUPPLIER_INVOICE_FALLBACK_MODEL = os.getenv("SUPPLIER_INVOICE_FALLBACK_MODEL", "gpt-6-sol")

client = AsyncOpenAI(
    api_key=os.getenv("OPENAI_API_KEY"),
    max_retries=2,
    timeout=httpx.Timeout(180.0, connect=60.0)
)

# ─────────────────────────────────────────────────────────────────────────────
# Prompts
# ─────────────────────────────────────────────────────────────────────────────

TRANSCRIPTION_PROMPT = """You are an elite invoice transcription AI specializing in South Asian supplier invoices.

IMPORTANT CONTEXT ABOUT THE DOCUMENT:
- This is likely a physical invoice photographed on a desk (sometimes rotated sideways or upside-down).
- The background may contain watermarks, brand logos, background patterns, fold/crease shadows, hole punches pen ticks, and rubber stamps.
- IGNORE ALL BACKGROUND NOISE. Focus ONLY on the actual invoice content.

CRITICAL VISUAL ALIGNMENT & ACCURACY RULES:
0. **Header Edge Check (IMAGE PIXEL FRAME — NOT mental rotation)**: Look at the image pixel borders AS DISPLAYED WITHOUT tilting your head. Are printed lines running horizontally upright left-to-right (`Header Edge: TOP`), or vertically downward/upward rotated 90°? If the company letterhead/title sits along the RIGHT border running vertically, state `Header Edge: RIGHT`; if along the LEFT border, state `Header Edge: LEFT`; if upside-down along the BOTTOM border, state `Header Edge: BOTTOM`. NEVER state `Header Edge: TOP` if the printed table text runs vertically!
1. **Horizontal Baseline Tracing & Distinct Columns**: Trace EACH physical row strictly along its baseline from left to right. If the table has BOTH `OEM Number` and `Part No` columns, keep BOTH columns separately (NEVER drop `Part No` or merge `OEM Number` into `Part No`). Keep `Unit` (Nos/Pcs) separate from `Price`. Read each row's `PART NO.` independently — NEVER copy a Part No from an adjacent row.
2. **Handwritten Checkmarks & Free-of-Charge (0.00 / FOC) Rows**: Checking clerks draw diagonal pen ticks across digits in `QTY`. Ignore the pen stroke, read the printed digit underneath carefully (even on `0.00`-price bonus rows, e.g., `2.00` below `20.00`), and verify `SUM(QTY) ≈ Printed Total Qty` (e.g. `30.00 Nos`) when printed.
3. **Brand Sub-Columns & Split Currency Columns**: Keep brand prefixes (e.g. `SEIKE`, `555`, `VIC`) inline with `DESCRIPTION`. For `Rs.` + `Cts.` columns, transcribe both cleanly. NEVER convert comma-grouped rupee totals like `85,300` into `85.3`.
4. **Zero Hallucination & Exact Character/Decimal Precision**: Distinguish look-alikes carefully (`C-110` vs `C-210`, `EO-28070` vs `50-28070`, `JD-5168M01` vs `JD-516BM01`, `08880-80308` vs `08880-80306`, `08880-80310` vs `08880-85735`). Preserve exact printed numbers (`19,350.01`, `58,050.02`, `131,999.99`, `6,389.99`) — NEVER round printed cents. For `Invoice No`, trace `Invoice No` / `Tax Invoice No` / `Bill No` labels even in faint shaded dot-matrix boxes and NEVER copy the calendar date into `Invoice No`.
5. **Mandatory Self-Verification Before Finalizing**:
   - Check every priced row: `QTY * NetUnitPrice ≈ Amount` (allowing minor 0.01–0.05 rounding).
   - Check sum: `SUM(Amount) - InvoiceDiscount ≈ TOTAL`.
   - Check unit count (if footer prints total qty like `30.00 Nos`): `SUM(QTY) ≈ Printed Total Qty`.
   - Re-inspect directly on the image until all numbers reconcile cleanly.

YOUR TASK:
1. State `Header Edge: TOP | RIGHT | LEFT | BOTTOM`.
2. Transcribe HEADER fields: Supplier Name (ALWAYS cross-check explicit body fields like `Supplier's Name:` against the top letterhead in case the paper corner is folded/clipped — NEVER put `Supplier's Name` into `Billed To`! `Billed To` / `Purchaser's Name` is always the buyer such as Kantop Legacy / Kandy Tyre House), Invoice No, Date, PO No (ONLY if explicitly labeled PO No / Order No or handwritten `PO ...`), Billed To, Payment Terms (also inspect stamped bottom boxes such as `Mode of Payment: CASH`, `Credit day : 60`, or `2 month credit` even when overlapped by a rubber stamp).
3. Transcribe ALL columns of the LINE ITEM TABLE as a Markdown table using ONLY the exact column headers physically printed on this invoice (NEVER invent or copy unprinted headers such as `Brand`, `OEM Number`, `Unit`, or `S.N.` from other invoice templates — for example, keep `Code | Part No | Description | Qty | @ | Rs. | Cts.` literally as `@`, `Rs.`, `Cts.`). Read EVERY handwritten row carefully from top to bottom (part code, description/model text, ditto `"`, qty, rate, amount).
4. Transcribe FOOTER totals and ANY handwritten or printed discount notes (such as `Discount Amount: -79,887.50` OR handwritten `20% Discount for 2 month credit`): Sub Total, Discount Note/Amount (preserve `%` and exact wording!), VAT/TAX Amount, Total Qty (if printed, e.g., `30.00 Nos`), TOTAL.
"""

PARSING_PROMPT = """You are an elite financial data extraction specialist for Sri Lankan auto parts invoices.
Parse the raw transcription below into a structured JSON record matching SupplierInvoiceSchema.

CRITICAL RULES:
1. **Header Edge Flag**: Copy `header_edge` (`TOP`, `RIGHT`, `LEFT`, or `BOTTOM`) from `Header Edge: ...` (default `TOP`).
2. **Dynamic Table**: Copy the exact `table_headers` present on this invoice (preserving both `OEM Number` and `Part No` if present, `@`, `Rs.`, `Cts.`, `Unit`, `Price (Rs.)`) and every row cleanly into `table_rows` (`cells` aligned 1-to-1). Never invent blank extra columns or shift values across columns, and never drop 0.00-price bonus/FOC rows.
3. **Invoice No vs Date**: Extract the real `invoice_number` (`26NOV_SH01_0125929`, `26NOV_PNF_207`, `D 891`, `891`). NEVER map a date (`11/21/2026`) or sales-rep code (`SR47`) to `invoice_number`.
4. **Full Rupee Preservation, Percentage vs Fixed Discount & Total Qty**:
   - Copy full amounts like `85,300` as `"85300"` (NEVER `"85.3"`).
   - Fixed currency footer discount (e.g. `Discount Amount: -79,887.50`): set `header_discount="79887.50"`, `header_discount_type="AMOUNT"`, `header_discount_note="Discount Amount: -79,887.50"`.
   - Percentage invoice-level discount — ONLY extract if the word `Discount`, `Disc`, `Less`, or `Off` is explicitly written with the percentage (printed or handwritten, e.g. `20% Discount for 2 month credit`, `Less 10%`): set `header_discount="20"`, `header_discount_type="PERCENT"`, `header_discount_note` to the exact wording (e.g. `"20% Discount for 2 month credit"`), and if `payment_terms` is blank, extract `"2 Months Credit"`. NEVER extract unrelated margin % scribbles (like bare `"25%"` without the word Discount/Less) into `header_discount`.
   - Copy printed footer `total_qty` (`"30.00"`) whenever present.
5. **Never Return Zero Grand Total**: If `grand_total` is empty/0, sum line item amounts. Use null for genuinely blank tax/shipping/discount fields.
"""


# ─────────────────────────────────────────────────────────────────────────────
# Helper functions
# ─────────────────────────────────────────────────────────────────────────────

def smart_float(val, default=0.0):
    if val is None:
        return default
    val_str = str(val).strip()
    if not val_str or val_str in ("—", "-", "--", "N/A", "null"):
        return default
    # Treat pure multi-group thousands dots ("1.234.567") or comma-thousands ("2,000", "85,300") as integers
    if "," not in val_str and re.fullmatch(r"-?\d{1,3}(?:\.\d{3}){2,}", val_str):
        val_str = val_str.replace(".", "")
    elif "." not in val_str and re.fullmatch(r"-?\d{1,3}(?:,\d{3})+", val_str):
        val_str = val_str.replace(",", "")
    else:
        last_comma = val_str.rfind(',')
        last_period = val_str.rfind('.')
        if last_period != -1 and last_comma > last_period:
            val_str = val_str.replace(".", "").replace(",", ".")
        elif last_comma != -1 and last_period == -1 and val_str.count(",") == 1 and len(val_str.split(",")[-1]) in (1, 2):
            val_str = val_str.replace(",", ".")
        else:
            val_str = val_str.replace(",", "")
    clean_val = "".join(c for c in val_str if c.isdigit() or c in ".-")
    try:
        return float(clean_val) if clean_val else default
    except ValueError:
        return default

def nullable_float(val):
    if val is None:
        return None
    if str(val).strip() in ("", "—", "-", "--", "N/A", "null", "None"):
        return None
    return smart_float(val, default=None)

def encode_images(images: list, use_background_suppression: bool = False) -> list:
    """Encode a list of image dicts to base64, applying the appropriate preprocessing."""
    result = []
    for img in images:
        if use_background_suppression:
            current_bytes = preprocess_invoice_image_suppress_background(img["bytes"])
            mime_type = "image/png"
        else:
            current_bytes = preprocess_invoice_image(img["bytes"])
            mime_type = "image/png"
        b64 = base64.b64encode(current_bytes).decode("utf-8")
        result.append({"b64": b64, "mime_type": mime_type})
    return result


# ─────────────────────────────────────────────────────────────────────────────
# Core OCR function & math validation helpers
# ─────────────────────────────────────────────────────────────────────────────

def _detect_columns(headers_lower: List[str]) -> dict:
    """Resolve column indices dynamically without confusing 'Unit' (Nos/Pcs) or 'OEM Number' with Price or Part No."""
    # Prefer explicit 'part no'/'item code' over 'reference'/'oem number' when both columns are present
    col_code = next((i for i, h in enumerate(headers_lower) if 'part' in h or 'code' in h), -1)
    if col_code == -1:
        col_code = next((i for i, h in enumerate(headers_lower) if 'item' in h and 'desc' not in h), -1)
    if col_code == -1:
        col_code = next((i for i, h in enumerate(headers_lower) if 'ref' in h), -1)
    if col_code == -1:
        col_code = next((i for i, h in enumerate(headers_lower) if 'oem' in h), -1)
    col_name = next((i for i, h in enumerate(headers_lower) if 'desc' in h or 'name' in h), -1)
    if col_name == -1:
        col_name = next((i for i, h in enumerate(headers_lower) if 'item' in h and i != col_code), -1)
    col_brand = next((i for i, h in enumerate(headers_lower) if 'brand' in h), -1)
    col_qty = next((i for i, h in enumerate(headers_lower) if h == 'qty' or 'qty' in h or 'quantity' in h), -1)
    col_disc = next(
        (
            i for i, h in enumerate(headers_lower)
            if ('disc' in h or 'dis%' in h or 'dis.%' in h or h == 'dis') and 'discounted' not in h
        ),
        -1,
    )
    col_net_price = next(
        (i for i, h in enumerate(headers_lower) if 'discounted' in h or 'net price' in h or 'net rate' in h),
        -1,
    )
    col_price = next(
        (
            i for i, h in enumerate(headers_lower)
            if ('price' in h or 'rate' in h or 'unit price' in h or 'unit rate' in h or 'unit cost' in h or h == '@' or h.startswith('@'))
            and 'discounted' not in h
        ),
        -1,
    )
    if col_price == -1:
        col_price = col_net_price
    col_total = next(
        (
            i for i, h in enumerate(headers_lower)
            if (
                'total' in h
                or 'amount' in h
                or 'value' in h
                or h in ('rs', 'rs.', 'lkr', 'rs. / cts.')
                or h.startswith('rs.')
                or h.startswith('rs ')
            )
            and 'price' not in h
        ),
        -1,
    )
    col_cts = next((i for i, h in enumerate(headers_lower) if h in ('cts', 'cts.', 'cents')), -1)
    return {
        "code": col_code,
        "name": col_name,
        "brand": col_brand,
        "qty": col_qty,
        "disc": col_disc,
        "net_price": col_net_price,
        "price": col_price,
        "total": col_total,
        "cts": col_cts,
    }


def _is_invalid_invoice_number(inv_no: Optional[str], inv_date: Optional[str] = None) -> bool:
    """Return True if extracted invoice_number is blank, placeholder, a unit count, or accidentally copied a calendar date."""
    s = str(inv_no or "").strip()
    su = s.upper()
    if not s or su in ("N/A", "NA", "NONE", "NULL", "UNKNOWN", "-"):
        return True
    if any(tok in su for tok in (" NOS", " PCS", " UNITS", "TOTAL QTY")):
        return True
    if inv_date and s == str(inv_date).strip():
        return True
    # Pure calendar dates like 11/21/2026 or 2026-11-21
    if re.fullmatch(r"\d{1,4}[/\-.]\d{1,2}[/\-.]\d{1,4}", s):
        return True
    return False


def _uses_fixed_default_temperature(model: str) -> bool:
    """Models that require default temperature and reject temperature=0.0."""
    m = (model or "").lower()
    return any(k in m for k in ("luna", "sol", "gpt-5.6", "gpt-6"))


async def _call_with_temp_fallback(api_fn, *, model: str, **kwargs):
    """Call OpenAI chat/parse API with temperature=0.0 when supported, falling back cleanly if rejected."""
    if not _uses_fixed_default_temperature(model):
        kwargs["temperature"] = 0.0
    try:
        return await api_fn(model=model, **kwargs)
    except Exception as exc:
        if "temperature" in kwargs and ("temperature" in str(exc).lower() or "unsupported" in str(exc).lower()):
            kwargs.pop("temperature", None)
            return await api_fn(model=model, **kwargs)
        raise


async def _run_two_step_ocr(
    base64_images: list,
    model: Optional[str] = None,
    repair_feedback: Optional[str] = None,
) -> tuple:
    """
    Two-step pipeline:
    1. Vision transcription (with optional targeted visual math audit feedback) → raw Markdown text
    2. Text parsing → structured JSON matching SupplierInvoiceSchema
    """
    vision_model = model or SUPPLIER_INVOICE_OCR_MODEL
    max_tokens = 12000 if _uses_fixed_default_temperature(vision_model) else 4000
    user_prompt = "Transcribe this supplier invoice document completely."
    if repair_feedback:
        user_prompt = f"{user_prompt}\n\n{repair_feedback}"

    # ── Phase 1: Transcription ────────────────────────────────────────────────
    print(f"DEBUG: OCR Phase 1 ({vision_model}) — Transcription...")
    transcription_response = await _call_with_temp_fallback(
        client.chat.completions.create,
        model=vision_model,
        messages=[
            {"role": "system", "content": TRANSCRIPTION_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_prompt}
                ] + [
                    {"type": "image_url", "image_url": {"url": f"data:{img['mime_type']};base64,{img['b64']}", "detail": "high"}}
                    for img in base64_images
                ]
            }
        ],
        max_completion_tokens=max_tokens,
    )
    raw_markdown = transcription_response.choices[0].message.content or ""
    print(f"DEBUG: Transcription output ({len(raw_markdown)} chars):\n{raw_markdown[:800]}...")

    # ── Phase 2: Parsing ──────────────────────────────────────────────────────
    print(f"DEBUG: OCR Phase 2 ({vision_model}) — Structured Parsing...")
    parsing_response = await _call_with_temp_fallback(
        client.beta.chat.completions.parse,
        model=vision_model,
        messages=[
            {"role": "system", "content": PARSING_PROMPT},
            {
                "role": "user",
                "content": f"Extract all structured data from this transcribed invoice:\n\n{raw_markdown}"
            }
        ],
        response_format=SupplierInvoiceSchema,
        max_completion_tokens=max_tokens,
    )
    raw_result = parsing_response.choices[0].message.parsed.model_dump()
    return raw_result, raw_markdown


_HEADER_EDGE_TO_ROTATION = {
    "TOP": "NONE",
    "RIGHT": "ROTATE_90_CCW",
    "LEFT": "ROTATE_90_CW",
    "BOTTOM": "ROTATE_180",
}


def _normalize_result(raw_result: dict, raw_markdown: str, model_used: Optional[str] = None) -> dict:
    """Convert the raw parsed dict into normalized format with discount-aware math, total_qty & sum reconciliation."""
    grand_total = smart_float(raw_result.get("grand_total") or raw_result.get("amount") or 0)
    header_edge = str(raw_result.get("header_edge") or "TOP").strip().upper()
    rot_needed = _HEADER_EDGE_TO_ROTATION.get(header_edge)
    if not rot_needed:
        explicit_rot = str(raw_result.get("document_rotation_needed") or "NONE").strip().upper()
        rot_needed = explicit_rot if explicit_rot in ("NONE", "ROTATE_90_CW", "ROTATE_90_CCW", "ROTATE_180") else "NONE"

    normalized = {
        "document_type": str(raw_result.get("document_type", "INVOICE")).upper(),
        "header_edge": header_edge if header_edge in _HEADER_EDGE_TO_ROTATION else "TOP",
        "document_rotation_needed": rot_needed,
        "slip_id": str(uuid.uuid4()),
        "supplier": str(raw_result.get("supplier", "Unknown")),
        "billed_to": raw_result.get("billed_to"),
        "invoice_number": str(raw_result.get("invoice_number") or "N/A"),
        "po_number": str(raw_result.get("po_number") or ""),
        "invoice_date": str(raw_result.get("invoice_date") or raw_result.get("date") or ""),
        "date": str(raw_result.get("invoice_date") or raw_result.get("date") or ""),
        "payment_terms": raw_result.get("payment_terms"),
        "currency": str(raw_result.get("currency") or "LKR"),
        "subtotal": nullable_float(raw_result.get("subtotal")),
        "header_discount": nullable_float(raw_result.get("header_discount")),
        "header_discount_type": str(raw_result.get("header_discount_type") or "").strip().upper() or None,
        "header_discount_note": str(raw_result.get("header_discount_note") or "").strip() or None,
        "header_discount_amount": None,
        "tax": nullable_float(raw_result.get("tax")),
        "shipping": nullable_float(raw_result.get("shipping")),
        "total_qty": nullable_float(raw_result.get("total_qty")),
        "grand_total": grand_total,
        "amount": grand_total,
        "raw_text": raw_markdown,
        "table_headers": raw_result.get("table_headers") or [],
        "table_rows": [],
        "item_list": [],
    }
    if model_used:
        normalized["ocr_model"] = model_used

    headers = normalized["table_headers"]
    headers_lower = [str(h or "").lower().strip() for h in headers]
    cols = _detect_columns(headers_lower)

    rows = raw_result.get("table_rows") or []
    if isinstance(rows, dict):
        rows = [rows]

    calc_subtotal = 0.0
    extracted_qty_sum = 0.0
    priced_rows_count = 0
    math_issues = []

    for row_idx, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            continue

        cells = row.get("cells") or []
        normalized["table_rows"].append({"cells": cells})

        code_val = str(cells[cols["code"]]).strip().upper() if 0 <= cols["code"] < len(cells) else ""
        desc_val = str(cells[cols["name"]]).strip() if 0 <= cols["name"] < len(cells) else ""
        brand_val = str(cells[cols["brand"]]).strip() if 0 <= cols["brand"] < len(cells) else ""
        if brand_val and brand_val.upper() not in desc_val.upper():
            desc_val = f"{brand_val} {desc_val}".strip()

        raw_qty = smart_float(cells[cols["qty"]]) if 0 <= cols["qty"] < len(cells) else 0.0
        qty_val = int(raw_qty) if isinstance(raw_qty, float) and raw_qty.is_integer() else raw_qty
        unit_price = smart_float(cells[cols["price"]]) if 0 <= cols["price"] < len(cells) else 0.0
        line_total = smart_float(cells[cols["total"]]) if 0 <= cols["total"] < len(cells) else 0.0

        if 0 <= cols["cts"] < len(cells) and cols["total"] >= 0:
            cts_val = smart_float(cells[cols["cts"]], default=0.0)
            if cts_val > 0 and line_total == int(line_total):
                line_total = round(line_total + (cts_val / 100.0 if cts_val >= 1 else cts_val), 2)

        disc_val = None
        disc_type = None
        if 0 <= cols["disc"] < len(cells):
            raw_disc_str = str(cells[cols["disc"]] or "").strip()
            if raw_disc_str:
                disc_num = nullable_float(raw_disc_str)
                if disc_num is not None:
                    disc_val = disc_num
                    disc_hdr = headers_lower[cols["disc"]]
                    if "%" in raw_disc_str or "%" in disc_hdr or disc_hdr in ("dis", "dis.", "dis.%"):
                        disc_type = "PERCENT"
                    elif any(k in disc_hdr for k in ("amt", "amount", "rs", "lkr", "val")):
                        disc_type = "AMOUNT"
                    else:
                        disc_type = "PERCENT"

        net_unit = None
        if 0 <= cols["net_price"] < len(cells):
            net_cand = nullable_float(cells[cols["net_price"]])
            if net_cand is not None and net_cand > 0:
                net_unit = net_cand
        if net_unit is None:
            if disc_type == "PERCENT" and disc_val is not None:
                net_unit = unit_price * (1.0 - disc_val / 100.0)
            elif disc_type == "AMOUNT" and disc_val is not None:
                net_unit = unit_price - disc_val
            else:
                net_unit = unit_price

        if line_total == 0 and qty_val > 0 and net_unit > 0:
            line_total = round(qty_val * net_unit, 2)

        if unit_price > 0 or line_total > 0:
            priced_rows_count += 1

        item = {
            "code": code_val,
            "name": desc_val or "Unknown Item",
            "quantity": qty_val,
            "unit_price": unit_price,
            "line_total": line_total,
            "line_discount": disc_val,
            "line_discount_type": disc_type,
            "line_tax": None,
        }

        calc_subtotal += line_total
        extracted_qty_sum += float(qty_val or 0.0)
        normalized["item_list"].append(item)

        # Row-level discount-aware arithmetic verification
        expected_line = round(qty_val * net_unit, 2)
        if (expected_line > 0 or line_total > 0) and abs(expected_line - line_total) > 1.0:
            fixed_line_alt_ok = (
                disc_type == "AMOUNT"
                and disc_val is not None
                and abs(round(qty_val * unit_price - disc_val, 2) - line_total) <= 1.0
            )
            if not fixed_line_alt_ok:
                math_issues.append(
                    f"Row {row_idx} ({code_val or item['name']}): Qty {qty_val} x Net {net_unit:.2f} = {expected_line:,.2f}, got {line_total:,.2f}"
                )

    line_items_sum = round(calc_subtotal, 2)
    extracted_qty_sum = round(extracted_qty_sum, 2)
    normalized["line_items_sum"] = line_items_sum
    normalized["extracted_qty_sum"] = extracted_qty_sum
    normalized["priced_rows_count"] = priced_rows_count

    # Recover Sri Lankan whole-rupee thousands totals and normalize PERCENT vs AMOUNT invoice discounts
    tax_val = float(normalized.get("tax") or 0.0)
    ship_val = float(normalized.get("shipping") or 0.0)
    raw_hd_str = str(raw_result.get("header_discount") or "")
    hd_val = float(normalized.get("header_discount") or 0.0)
    hd_type = normalized.get("header_discount_type")
    if hd_type in ("%", "PCT", "PERCENTAGE"):
        hd_type = "PERCENT"
    elif hd_type not in ("PERCENT", "AMOUNT"):
        hd_type = None

    hd_note = normalized.get("header_discount_note")
    if hd_val > 0 and hd_val < 100 and hd_type != "PERCENT":
        hd_num_tok = f"{hd_val:g}"
        pct_in_raw = "%" in raw_hd_str or (hd_note and f"{hd_num_tok}%" in re.sub(r"\s+", "", hd_note))
        pct_in_md = bool(
            raw_markdown
            and re.search(
                rf"(?:(?:discount|disc\.?|less)[^\n]{{0,45}}\b{re.escape(hd_num_tok)}\s*%|\b{re.escape(hd_num_tok)}\s*%[^\n]{{0,45}}(?:discount|disc\.?|less))",
                raw_markdown,
                re.IGNORECASE,
            )
        )
        if pct_in_raw or (pct_in_md and abs((line_items_sum - hd_val) - normalized["grand_total"]) > 2.0):
            hd_type = "PERCENT"

    if hd_type == "PERCENT" and not hd_note and raw_markdown and hd_val > 0:
        hd_num_tok = f"{hd_val:g}"
        for md_line in raw_markdown.splitlines():
            if "%" in md_line and ("discount" in md_line.lower() or "disc" in md_line.lower() or "credit" in md_line.lower()) and hd_num_tok in md_line:
                clean_note = re.sub(r"^[#*\-\s]+", "", md_line).replace("**", "")
                clean_note = re.sub(r"^(?:discount(?:\s*amount)?|disc\.?)\s*[:\-]\s*", "", clean_note, flags=re.IGNORECASE).strip()
                if clean_note:
                    hd_note = clean_note
                    break

    # Guard: bare margin '%' scribbles without 'discount'/'disc'/'less'/'off' (e.g. 'for oe vehicle / 25%') are not invoice discounts
    if hd_type == "PERCENT" and hd_val > 0:
        note_has_disc_kw = bool(hd_note and re.search(r"\b(?:discount|disc|less|off|rebate)\b", hd_note, re.IGNORECASE))
        md_has_disc_pct = bool(
            raw_markdown
            and re.search(
                rf"(?:(?:discount|disc\.?|less|rebate)[^\n]{{0,50}}\b{re.escape(f'{hd_val:g}')}\s*%|\b{re.escape(f'{hd_val:g}')}\s*%[^\n]{{0,50}}(?:discount|disc\.?|less|rebate))",
                raw_markdown,
                re.IGNORECASE,
            )
        )
        gt_curr_pre = float(normalized.get("grand_total") or 0.0)
        est_amt_pre = round((line_items_sum if line_items_sum > 0 else float(normalized.get("subtotal") or 0.0)) * hd_val / 100.0, 2)
        gross_pre = round((line_items_sum if line_items_sum > 0 else float(normalized.get("subtotal") or 0.0)) + tax_val + ship_val, 2)
        already_deducted_on_slip = gt_curr_pre > 0 and gross_pre > 0 and abs((gross_pre - est_amt_pre) - gt_curr_pre) <= 2.0
        if not (note_has_disc_kw or md_has_disc_pct or already_deducted_on_slip):
            hd_val = 0.0
            hd_type = None
            hd_note = None
            normalized["header_discount"] = None

    normalized["header_discount_type"] = hd_type
    normalized["header_discount_note"] = hd_note

    gross_base = line_items_sum if line_items_sum > 0 else float(normalized.get("subtotal") or 0.0)
    if hd_type == "PERCENT" and 0 < hd_val < 100 and gross_base > 0:
        hd_amt_est = round(gross_base * hd_val / 100.0, 2)
    else:
        hd_amt_est = round(hd_val, 2) if hd_val > 0 else 0.0
    normalized["header_discount_amount"] = hd_amt_est if hd_amt_est > 0 else None

    expected_gross_total = round(gross_base + tax_val + ship_val, 2)
    expected_net_total = round(gross_base + tax_val + ship_val - hd_amt_est, 2)

    if 0 < normalized["grand_total"] < 1000 and max(expected_net_total, expected_gross_total) > normalized["grand_total"] * 100:
        if abs(normalized["grand_total"] * 1000.0 - expected_net_total) <= 2.0 or abs(normalized["grand_total"] * 1000.0 - expected_gross_total) <= 2.0:
            normalized["grand_total"] = round(normalized["grand_total"] * 1000.0, 2)
            normalized["amount"] = normalized["grand_total"]
    if normalized.get("subtotal") and 0 < normalized["subtotal"] < 1000 and line_items_sum > normalized["subtotal"] * 100:
        if abs(normalized["subtotal"] * 1000.0 - expected_net_total) <= 2.0 or abs(normalized["subtotal"] * 1000.0 - line_items_sum) <= 2.0:
            normalized["subtotal"] = round(normalized["subtotal"] * 1000.0, 2)

    # When an invoice states a percentage discount without subtracting it from the printed gross Total box
    # (e.g. printed Total: 85,300 + handwritten "20% Discount for 2 month credit"), reduce grand_total by hd_amt_est.
    if hd_type == "PERCENT" and hd_amt_est > 0 and gross_base > 0:
        gt_curr = float(normalized.get("grand_total") or 0.0)
        if gt_curr == 0 or abs(gt_curr - expected_gross_total) <= 2.0:
            normalized["subtotal"] = round(gross_base, 2)
            normalized["grand_total"] = expected_net_total
            normalized["amount"] = expected_net_total
            normalized["header_discount_applied_from_percent"] = True

    # If grand_total was still 0 but we have line items, derive it from line item totals
    if normalized["grand_total"] == 0 and line_items_sum > 0:
        normalized["grand_total"] = round(line_items_sum + tax_val + ship_val - hd_amt_est, 2)
        normalized["amount"] = normalized["grand_total"]
        print(f"DEBUG: Grand total was 0; derived from line items: {normalized['grand_total']}")

    # Line-sum vs Sub Total / Grand Total reconciliation (never let unverified subtotal mask a grand_total mismatch)
    sum_discrepancy = 0.0
    if line_items_sum > 0:
        targets = []
        gt_curr = float(normalized.get("grand_total") or 0.0)
        sub_curr = float(normalized.get("subtotal") or 0.0)
        if sub_curr > 0 and (gt_curr == 0 or abs((sub_curr + tax_val + ship_val - hd_amt_est) - gt_curr) <= 2.0):
            targets.append(sub_curr)
        if gt_curr > 0:
            if hd_type == "PERCENT" and 0 < hd_val < 100:
                targets.append(round((gt_curr - tax_val - ship_val) / (1.0 - hd_val / 100.0), 2))
            else:
                targets.append(round(gt_curr - tax_val - ship_val + hd_amt_est, 2))
            targets.append(gt_curr)
        targets = [t for t in targets if t > 0]
        if targets:
            best_target = min(targets, key=lambda t: abs(line_items_sum - t))
            sum_discrepancy = round(abs(line_items_sum - best_target), 2)
            if sum_discrepancy > 1.0:
                math_issues.append(
                    f"Line items sum ({line_items_sum:,.2f}) does not match invoice total ({best_target:,.2f}); diff {sum_discrepancy:,.2f}"
                )
    elif len(normalized["table_rows"]) > 0 and normalized["grand_total"] > 0:
        math_issues.append(
            "Line items exist in table but all parsed unit prices/totals were 0.00 (check @ / Rs. / Cts. columns)"
        )

    # Footer Total Qty checksum (catches wrong qty on 0.00-price FOC / bonus items!)
    total_qty_footer = normalized.get("total_qty")
    if total_qty_footer is not None and total_qty_footer > 0 and extracted_qty_sum > 0:
        if abs(extracted_qty_sum - total_qty_footer) > 0.05:
            math_issues.append(
                f"Extracted quantity sum ({extracted_qty_sum:g}) does not match printed invoice total qty ({total_qty_footer:g})"
            )

    normalized["sum_discrepancy"] = sum_discrepancy
    normalized["math_issues"] = math_issues
    if math_issues:
        normalized["needs_review"] = True

    print("DEBUG: Final Normalized JSON:", json.dumps(normalized, indent=2))
    return normalized


def _is_extraction_empty(normalized: dict) -> bool:
    """Returns True if the extraction produced no useful data."""
    return (
        normalized.get("grand_total", 0) == 0 and
        len(normalized.get("item_list", [])) == 0
    )


def _candidate_score(normalized: dict) -> tuple:
    """Rank candidates: non-empty > priced rows > zero math errors > smallest diff > rich descriptions > upright."""
    is_valid = 0 if _is_extraction_empty(normalized) else 1
    item_list = normalized.get("item_list") or []
    priced_rows = int(normalized.get("priced_rows_count") or sum(1 for it in item_list if float(it.get("unit_price") or 0) > 0 or float(it.get("line_total") or 0) > 0))
    has_priced_rows = 1 if (priced_rows > 0 or len(item_list) == 0) else 0
    is_upright = 1 if str(normalized.get("document_rotation_needed") or "NONE") == "NONE" else 0
    issue_count = len(normalized.get("math_issues") or [])
    sum_diff = float(normalized.get("sum_discrepancy") or 0.0)
    valid_inv = 0 if _is_invalid_invoice_number(normalized.get("invoice_number"), normalized.get("invoice_date")) else 1
    named_rows = sum(1 for it in item_list if str(it.get("name") or "").strip() not in ("", "Unknown Item"))
    return (is_valid, has_priced_rows, -issue_count, -round(sum_diff, 2), priced_rows, named_rows, valid_inv, len(item_list), is_upright)


def _build_repair_feedback(normalized: dict, was_rotated: bool = False) -> str:
    """Construct targeted visual audit instructions describing exact math, FOC qty, or alignment failures."""
    issues = normalized.get("math_issues") or []
    headers = normalized.get("table_headers") or []
    rows = normalized.get("table_rows") or []
    if was_rotated:
        return (
            "TARGETED VISUAL AUDIT (NEWLY ROTATED UPRIGHT IMAGE):\n"
            + ("Previous sideways pass flagged:\n" + "\n".join(f"- {m}" for m in issues) + "\n\n" if issues else "")
            + "INSTRUCTIONS TO FIX:\n"
            + "1. The previous extraction ran before orientation correction. Re-read the invoice completely fresh from this upright image.\n"
            + "2. Use ONLY the exact column headers physically printed on this invoice (e.g. Code | Part No | Description | Qty | @ | Rs. | Cts. or S.N. | Description | Brand | OEM Number | Part No | Qty | Unit | Price (Rs.) | Amount (Rs.)) — NEVER invent columns.\n"
            + "3. Trace every row baseline carefully across all columns (Part No, Description, Qty including 0.00-price FOC rows, Price/@, Amount) and check SUM(QTY) ≈ Printed Total Qty.\n"
            + "4. Confirm every row satisfies QTY * NetUnitPrice ≈ Amount, and transcribe any printed or handwritten invoice-level discount note (e.g. '20% Discount for 2 month credit' or '-79,887.50') verbatim."
        )
    preview = "\n".join(
        f"Row {i + 1}: " + " | ".join(str(c) for c in (r.get("cells") or []))
        for i, r in enumerate(rows)
    )
    return (
        "TARGETED VISUAL AUDIT — Your previous extraction had mismatches:\n"
        + "\n".join(f"- {m}" for m in issues)
        + f"\n\nPrevious Headers: {headers}\nPrevious Rows:\n{preview}\n\n"
        + "INSTRUCTIONS TO FIX:\n"
        + "1. Inspect the attached upright invoice image again cell-by-cell from left to right along each row baseline.\n"
        + "2. Check the QTY column carefully underneath any handwritten pen ticks/slashes — ESPECIALLY on 0.00-price Free/FOC bonus rows (e.g., 2.00 vs 20.00) so SUM(QTY) equals printed Total Qty.\n"
        + "3. Verify each row's Unit/Rate Price, Dis%, and Amount came from the same horizontal line, preserve exact printed cents (e.g. 19,350.01, 131,999.99) without rounding, read EACH row's distinct PART NO. independently without copying from another row, and check look-alike codes (C-110 vs C-210 on matching OEM rows, EO-28070 vs 50-28070, JD-5168M01 vs JD-516BM01).\n"
        + "4. Confirm every row satisfies QTY * NetUnitPrice ≈ Amount and transcribe any handwritten/printed discount note (e.g. '20% Discount for 2 month credit') verbatim."
    )


async def _recover_invoice_number_from_header_crop(images: list) -> Optional[str]:
    """Targeted lightweight top-header crop recovery ONLY when invoice_number is missing or copied a date."""
    if not images:
        return None
    try:
        header_bytes = crop_header_high_contrast(images[0]["bytes"])
        b64_hdr = base64.b64encode(header_bytes).decode("utf-8")
        resp = await _call_with_temp_fallback(
            client.beta.chat.completions.parse,
            model=SUPPLIER_INVOICE_OCR_MODEL,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Read ONLY the printed Invoice No / Tax Invoice No / Bill No from this cropped top invoice header. "
                        "Look closely inside shaded dot-matrix boxes (e.g. '26NOV_SH01_0125929', '26NOV_PNF_207', '674388906'). "
                        "NEVER return the calendar date (like '11/21/2026'). Return null if unreadable."
                    ),
                },
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "Extract the exact printed invoice_number from this header crop."},
                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_hdr}", "detail": "high"}},
                    ],
                },
            ],
            response_format=HeaderInvoiceNoSchema,
            max_completion_tokens=200,
        )
        cand = str(resp.choices[0].message.parsed.invoice_number or "").strip()
        return cand if cand and not _is_invalid_invoice_number(cand) else None
    except Exception as exc:
        print(f"DEBUG: Header invoice number crop recovery skipped: {exc}")
        return None


async def _ensure_upright_images(images: list, initial_rotation: str) -> tuple:
    """Rotate sideways scans upright and verify right-side-up orientation in pixel coordinates."""
    applied_any = initial_rotation not in ("", "NONE", None)
    rotated = (
        [{"bytes": rotate_image_bytes(img["bytes"], initial_rotation), "mime_type": "image/png"} for img in images]
        if applied_any
        else list(images)
    )
    try:
        class _EdgeCheck(BaseModel):
            header_edge: str = Field(description="Edge of the pixel image frame nearest the invoice letterhead: TOP, BOTTOM, LEFT, or RIGHT.")

        b64_chk = base64.b64encode(rotated[0]["bytes"]).decode("utf-8")
        resp = await _call_with_temp_fallback(
            client.beta.chat.completions.parse,
            model=SUPPLIER_INVOICE_OCR_MODEL,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Look strictly at the PIXEL FRAME as displayed on screen (do not mentally tilt your head). "
                        "If text lines run horizontally upright left-to-right, return TOP. "
                        "If text lines run vertically and the top letterhead sits along the RIGHT border, return RIGHT. "
                        "If text lines run vertically and the top letterhead sits along the LEFT border, return LEFT. "
                        "If text is upside down, return BOTTOM."
                    ),
                },
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "In the displayed pixel frame, which edge is the company letterhead on? Reply TOP, BOTTOM, LEFT, or RIGHT."},
                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_chk}", "detail": "low"}},
                    ],
                },
            ],
            response_format=_EdgeCheck,
            max_completion_tokens=40,
        )
        edge = str(resp.choices[0].message.parsed.header_edge or "TOP").strip().upper()
        fix_rot = _HEADER_EDGE_TO_ROTATION.get(edge, "NONE")
        if fix_rot != "NONE":
            print(f"DEBUG: Orientation sanity check saw header_edge={edge}; applying follow-up {fix_rot}")
            applied_any = True
            rotated = [
                {"bytes": rotate_image_bytes(img["bytes"], fix_rot), "mime_type": "image/png"}
                for img in rotated
            ]
    except Exception as exc:
        print(f"DEBUG: Upright orientation verification skipped: {exc}")
    return rotated, applied_any


async def _finalize_invoice_number(candidate: dict, working_images: list) -> dict:
    """Recover missing/date-like invoice_number from cropped high-contrast header, or sanitize fake dates to 'N/A'."""
    inv_no = candidate.get("invoice_number")
    inv_date = candidate.get("invoice_date")
    if _is_invalid_invoice_number(inv_no, inv_date):
        recovered = await _recover_invoice_number_from_header_crop(working_images)
        if recovered:
            candidate["invoice_number"] = recovered
        else:
            candidate["invoice_number"] = "N/A"
    return candidate


# ─────────────────────────────────────────────────────────────────────────────
# Public API
# ─────────────────────────────────────────────────────────────────────────────

async def extract_v2_ocr_data(file: UploadFile) -> dict:
    """
    Zero-regression 3-stage OCR pipeline:
    1. Clean EXIF-normalized preprocessing -> primary vision model (gpt-5.4-mini).
       Returns immediately when extracted rows pass math + total_qty + upright orientation.
    2. If empty, rotated sideways, zero-priced, or math/qty discrepancies remain -> ensures upright rotation
       and runs targeted visual re-verification (or background suppression if empty).
    3. Final fallback -> reasoning escalation model (gpt-6-sol) on guaranteed upright image.
    4. Gated header crop -> runs ONLY if winning candidate still has missing/date-like invoice_number,
       updating ONLY invoice_number (never leaving a calendar date as invoice_number).
    """
    file_bytes = await file.read()
    filename = (file.filename or "").lower()

    images = []
    if filename.endswith(".pdf"):
        pdf_document = fitz.open(stream=file_bytes, filetype="pdf")
        for page_num in range(len(pdf_document)):
            page = pdf_document.load_page(page_num)
            pix = page.get_pixmap(matrix=fitz.Matrix(2.5, 2.5))  # Higher res for PDFs
            images.append({"bytes": pix.tobytes("png"), "mime_type": "image/png"})
        pdf_document.close()
    else:
        mime_type = "image/png" if filename.endswith(".png") else "image/jpeg"
        images.append({"bytes": file_bytes, "mime_type": mime_type})

    last_error = None
    best_candidate = None
    working_images = list(images)

    def _consider(cand: dict):
        nonlocal best_candidate
        if best_candidate is None or _candidate_score(cand) > _candidate_score(best_candidate):
            best_candidate = cand

    raw_b64_images = [
        {"b64": base64.b64encode(img["bytes"]).decode("utf-8"), "mime_type": img["mime_type"]}
        for img in working_images
    ]

    # ── Stage 1: Clean Preprocessed + Primary Vision Model ────────────────────
    print(f"DEBUG: OCR Stage 1 — Preprocessed ({SUPPLIER_INVOICE_OCR_MODEL})")
    stage1_rot_needed = "NONE"
    try:
        b64_images = encode_images(working_images, use_background_suppression=False)
        raw_result, raw_markdown = await _run_two_step_ocr(b64_images, model=SUPPLIER_INVOICE_OCR_MODEL)
        normalized = _normalize_result(raw_result, raw_markdown, model_used=SUPPLIER_INVOICE_OCR_MODEL)
        _consider(normalized)
        stage1_rot_needed = normalized.get("document_rotation_needed", "NONE")

        if (
            not _is_extraction_empty(normalized)
            and not normalized.get("math_issues")
            and stage1_rot_needed == "NONE"
            and "rotated" not in (raw_markdown or "").lower()
        ):
            print("DEBUG: Stage 1 succeeded cleanly with zero math/rotation issues.")
            return await _finalize_invoice_number(normalized, working_images)

        print(f"DEBUG: Stage 1 needs verification (rot={stage1_rot_needed}, issues={normalized.get('math_issues')}).")
    except Exception as e:
        last_error = e
        print(f"DEBUG: Stage 1 failed: {e}")

    # Apply upright rotation + pixel-frame sanity check BEFORE Stage 2 whenever rotated, Stage 1 mentioned rotation, or Stage 1 hit math errors
    stage1_raw_lower = str((best_candidate or {}).get("raw_text") or "").lower()
    was_rotated_before_stage2 = False
    if stage1_rot_needed != "NONE" or "rotated" in stage1_raw_lower or (best_candidate and best_candidate.get("math_issues")):
        print(f"DEBUG: Ensuring image is upright (stage1_rot={stage1_rot_needed})...")
        working_images, was_rotated_before_stage2 = await _ensure_upright_images(working_images, stage1_rot_needed)
        if was_rotated_before_stage2:
            raw_b64_images = [
                {"b64": base64.b64encode(img["bytes"]).decode("utf-8"), "mime_type": img["mime_type"]}
                for img in working_images
            ]

    # ── Stage 2: Math-Triggered Visual Re-Verification / Rotation Retry ───────
    stage2_rot_needed = "NONE"
    try:
        if best_candidate and not _is_extraction_empty(best_candidate):
            print(f"DEBUG: OCR Stage 2 — Targeted Visual Audit ({SUPPLIER_INVOICE_OCR_MODEL})")
            feedback = _build_repair_feedback(best_candidate, was_rotated=was_rotated_before_stage2)
            raw_result, raw_markdown = await _run_two_step_ocr(
                raw_b64_images,
                model=SUPPLIER_INVOICE_OCR_MODEL,
                repair_feedback=feedback,
            )
            used_model = SUPPLIER_INVOICE_OCR_MODEL
        else:
            print(f"DEBUG: OCR Stage 2 — Watermark Suppression ({SUPPLIER_INVOICE_OCR_MODEL})")
            b64_images_bw = encode_images(working_images, use_background_suppression=True)
            raw_result, raw_markdown = await _run_two_step_ocr(b64_images_bw, model=SUPPLIER_INVOICE_OCR_MODEL)
            used_model = SUPPLIER_INVOICE_OCR_MODEL

        normalized = _normalize_result(raw_result, raw_markdown, model_used=used_model)
        _consider(normalized)
        stage2_rot_needed = normalized.get("document_rotation_needed", "NONE")

        if (
            not _is_extraction_empty(normalized)
            and not normalized.get("math_issues")
            and stage2_rot_needed == "NONE"
        ):
            print("DEBUG: Stage 2 resolved all math discrepancies.")
            return await _finalize_invoice_number(best_candidate, working_images)
    except Exception as e:
        last_error = e
        print(f"DEBUG: Stage 2 failed: {e}")

    # Rotate before Stage 3 if Stage 2 spotted an orientation offset we hadn't rotated yet
    rotated_before_stage3 = was_rotated_before_stage2
    if stage2_rot_needed != "NONE" and not was_rotated_before_stage2:
        working_images, rotated_before_stage3 = await _ensure_upright_images(working_images, stage2_rot_needed)
        if rotated_before_stage3:
            raw_b64_images = [
                {"b64": base64.b64encode(img["bytes"]).decode("utf-8"), "mime_type": img["mime_type"]}
                for img in working_images
            ]

    # ── Stage 3: Fallback Model Visual Audit ──────────────────────────────────
    print(f"DEBUG: OCR Stage 3 — Fallback Model Verification ({SUPPLIER_INVOICE_FALLBACK_MODEL})")
    try:
        feedback = (
            _build_repair_feedback(best_candidate, was_rotated=rotated_before_stage3)
            if (best_candidate and not _is_extraction_empty(best_candidate))
            else None
        )
        raw_result, raw_markdown = await _run_two_step_ocr(
            raw_b64_images,
            model=SUPPLIER_INVOICE_FALLBACK_MODEL,
            repair_feedback=feedback,
        )
        normalized = _normalize_result(raw_result, raw_markdown, model_used=SUPPLIER_INVOICE_FALLBACK_MODEL)
        _consider(normalized)
    except Exception as e:
        last_error = e
        print(f"DEBUG: Stage 3 failed: {e}")

    if best_candidate is not None:
        win_rot = best_candidate.get("document_rotation_needed", "NONE")
        if win_rot != "NONE" and not rotated_before_stage3:
            working_images = [
                {"bytes": rotate_image_bytes(img["bytes"], win_rot), "mime_type": "image/png"}
                for img in working_images
            ]
        return await _finalize_invoice_number(best_candidate, working_images)
    raise last_error or RuntimeError("All OCR stages failed to extract invoice data.")


async def extract_draft_po_ocr_data(file: UploadFile) -> dict:
    """
    Extracts data from a handwritten or printed draft Purchase Order
    using a single-step GPT-4o Vision call.
    """
    file_bytes = await file.read()
    filename = (file.filename or "").lower()

    if filename.endswith(".pdf"):
        pdf_document = fitz.open(stream=file_bytes, filetype="pdf")
        page = pdf_document.load_page(0)
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
        image_bytes = pix.tobytes("png")
        mime_type = "image/png"
        pdf_document.close()
    else:
        image_bytes = file_bytes
        mime_type = "image/png" if filename.endswith(".png") else "image/jpeg"

    image_bytes = preprocess_invoice_image(image_bytes)
    mime_type = "image/png"
    base64_image = base64.b64encode(image_bytes).decode("utf-8")

    try:
        print("DEBUG: Draft PO OCR — Single-Step GPT-4o...")
        sys_prompt = (
            "You are an expert procurement and inventory analyst specializing in handwritten automotive draft purchase orders and workshop chits.\n"
            "Analyze this draft Purchase Order image and extract a structured JSON record with high precision.\n\n"
            "EXTRACTION RULES:\n"
            "1. STRIKETHROUGH / CANCELLED ITEMS:\n"
            "   - If any line or item is crossed out, struck through with a pen line, or cancelled (e.g. 'SB-3602 T' with a line through it), "
            "DO NOT include it. Ignore struck-through items completely.\n\n"
            "2. LINE NUMBERS vs PART CODES:\n"
            "   - Circled numbers like '①', '②', '③', bracketed numbers '(1)', '(2)', or list markers like '1.', '2.' are line indices, NOT part numbers. "
            "Never prepend them to the part code. For example, if line shows '① 5E-N581', the code is '5E-N581' (or 'SE-N581'), NOT '15E-N581'.\n\n"
            "3. AUTOMOTIVE PART CODE DISAMBIGUATION:\n"
            "   - In handwritten notes, letter 'S' can resemble digit '5'. Note that Japanese automotive suspension parts (e.g. Sankei 555) typically use prefixes 'SE-' (Tie Rod End), 'SB-' (Ball Joint), 'SR-' (Rack End), 'SL-' (Stabilizer Link). If handwriting is ambiguous between '5E' and 'SE', extract the most probable automotive code or preserve the characters faithfully.\n"
            "   - Distinguish letter 'O' vs digit '0', and letter 'I' or 'l' vs digit '1'.\n\n"
            "4. QUANTITY & UNIT PRICE:\n"
            "   - Quantity: extract pure numeric count (e.g. '01', '1 pc', '1 set' -> 1).\n"
            "   - Price: In Sri Lankan / South Asian notes, prices often have trailing slashes (e.g. '11200/' or '11200/='). Strip the slashes and return numeric '11200'.\n\n"
            "FIELDS to extract:\n"
            "- 'supplier': string — The vendor or supplier the PO is addressed to (e.g. 'Douglas and Sons')\n"
            "- 'date': string — The order date (if present, YYYY-MM-DD or as written)\n"
            "- 'items': array of objects:\n"
            "    - 'code': string — Part number / code (uppercase, e.g. 'SE-N581' or '5E-N581')\n"
            "    - 'name': string — Item description (e.g. 'Tie Rod Set')\n"
            "    - 'quantity': number — The ordered quantity\n"
            "    - 'unit_price': number — Price per unit\n\n"
            "Return ONLY a valid JSON object matching this schema."
        )

        parsing_response = await client.chat.completions.create(
            model="gpt-4o",
            messages=[
                {"role": "system", "content": sys_prompt},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "Extract the structured JSON from this draft Purchase Order image."},
                        {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{base64_image}"}}
                    ]
                }
            ],
            response_format={"type": "json_object"},
            max_completion_tokens=2000
        )

        raw_result = json.loads(parsing_response.choices[0].message.content)

        normalized = {
            "supplier": raw_result.get("supplier", "Unknown Supplier"),
            "date": raw_result.get("date", ""),
            "items": []
        }

        for item in raw_result.get("items", []):
            if not isinstance(item, dict):
                continue
            try:
                qty = float(item.get("quantity", 0))
            except Exception:
                qty = 0

            try:
                price = float(str(item.get("unit_price", 0)).replace(",", ""))
            except Exception:
                price = 0

            normalized["items"].append({
                "code": str(item.get("code", "")).strip().upper(),
                "name": str(item.get("name") or item.get("description") or "").strip(),
                "ordered_qty": int(qty) if isinstance(qty, float) and qty.is_integer() else qty,
                "unit_price": price
            })

        print("DEBUG: Draft PO JSON:", json.dumps(normalized, indent=2))
        return normalized

    except Exception as e:
        print(f"ERROR IN DRAFT PO OCR SERVICE: {str(e)}")
        raise e
