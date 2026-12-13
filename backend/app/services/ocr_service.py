import os
import re
import uuid
import asyncio
import base64
import json
from datetime import datetime
from typing import List, Optional
import fitz  # PyMuPDF
import httpx
from fastapi import UploadFile
from openai import AsyncOpenAI
from dotenv import load_dotenv
from app.services.image_preprocessor import preprocess_invoice_image
from app.config.allowed_accounts import ALLOWED_ACCOUNTS

# Load environment variables
load_dotenv()

SALES_OCR_PRIMARY_MODEL = os.getenv("SALES_OCR_PRIMARY_MODEL", "gpt-6-luna")
SALES_OCR_FALLBACK_MODEL = os.getenv("SALES_OCR_FALLBACK_MODEL", "gpt-6-sol")

_client: Optional[AsyncOpenAI] = None


def _get_openai_client() -> AsyncOpenAI:
    global _client
    if _client is None:
        api_key = (os.getenv("OPENAI_API_KEY") or "").strip()
        if not api_key:
            raise RuntimeError("OPENAI_API_KEY is not configured. Set it in backend/.env to use live OCR.")
        _client = AsyncOpenAI(
            api_key=api_key,
            timeout=httpx.Timeout(90.0, connect=30.0),
        )
    return _client


def _is_reasoning_model(model: str) -> bool:
    """Return True for GPT-6 / reasoning-capable models that draw reasoning tokens from max_completion_tokens."""
    m = (model or "").lower()
    return any(k in m for k in ("luna", "sol", "terra", "astra", "gpt-5.6", "gpt-6", "o1", "o3", "o4"))


def normalize_slip_date(raw_date: Optional[str]) -> Optional[str]:
    """
    Normalize bank slip / POS / invoice dates to ISO 'YYYY-MM-DD'.
    Sri Lankan bank slips use DD/MM/YYYY or DD-MM-YYYY (e.g. '08/12/2026 05:55 PM'),
    POS settlements use YYYY/MM/DD (e.g. '2026/12/07 17:41:29'), and invoices use YYYY-MM-DD.
    Returns None if the value is empty or cannot be parsed.
    """
    if raw_date is None:
        return None
    s = str(raw_date).strip()
    if not s or s.lower() in ("null", "none", "n/a", "-"):
        return None

    # 1. Year-first: YYYY-MM-DD or YYYY/MM/DD (with optional trailing time)
    m_ymd = re.search(r"\b(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b", s)
    if m_ymd:
        y, mo, d = int(m_ymd.group(1)), int(m_ymd.group(2)), int(m_ymd.group(3))
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            pass

    # 2. Day-first (Sri Lanka standard): DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
    m_dmy = re.search(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b", s)
    if m_dmy:
        d, mo, y = int(m_dmy.group(1)), int(m_dmy.group(2)), int(m_dmy.group(3))
        try:
            return datetime(y, mo, d).strftime("%Y-%m-%d")
        except ValueError:
            # Fallback if source was MM/DD/YYYY (e.g. mo > 12)
            try:
                return datetime(y, d, mo).strftime("%Y-%m-%d")
            except ValueError:
                pass

    # 3. Named month formats (e.g. '08 Dec 2026', 'Dec 08, 2026')
    cleaned = re.sub(r"\s+", " ", s)
    for fmt in ("%d %b %Y", "%d %B %Y", "%b %d, %Y", "%B %d, %Y", "%d-%b-%Y", "%d-%B-%Y"):
        try:
            return datetime.strptime(cleaned[:20].strip(), fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue

    return None


def _clean_str(value) -> Optional[str]:
    if value is None:
        return None
    s = str(value).strip()
    if not s or s.lower() in ("null", "none", "n/a"):
        return None
    return s


def _clean_float(value) -> Optional[float]:
    if value is None:
        return None
    try:
        cleaned = re.sub(r"[^0-9.\-]", "", str(value).replace(",", ""))
        if not cleaned or cleaned in ("-", "."):
            return None
        return round(float(cleaned), 2)
    except (ValueError, TypeError):
        return None


def _normalize_line_items(raw_items) -> Optional[list]:
    """Normalize extracted credit/sales invoice line items into a clean list of dicts."""
    if not isinstance(raw_items, list) or not raw_items:
        return None
    normalized = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        desc = _clean_str(item.get("description") or item.get("name"))
        code = _clean_str(item.get("item_code") or item.get("stock_code") or item.get("code"))
        qty = _clean_float(item.get("qty") if item.get("qty") is not None else item.get("quantity"))
        unit_price = _clean_float(item.get("unit_price") if item.get("unit_price") is not None else item.get("unit"))
        amount = _clean_float(item.get("amount") if item.get("amount") is not None else item.get("total"))
        if not desc and not code and amount is None:
            continue
        normalized.append({
            "item_code": code,
            "description": desc,
            "qty": qty if qty is not None else 1.0,
            "unit_price": unit_price,
            "amount": amount,
        })
    return normalized or None

def _account_matches_allowed(
    account_no: Optional[str],
    expected_method: Optional[str],
    sbu: Optional[str],
    all_accounts_list: List[str],
) -> bool:
    """Check whether extracted account_no matches ALLOWED_ACCOUNTS (mirrors reconciliation.validate_account)."""
    if not account_no or not str(account_no).strip():
        return False
    clean_extracted = re.sub(r"[^a-zA-Z0-9]", "", str(account_no)).lower()
    if len(clean_extracted) < 5:
        return False

    norm_method = (expected_method or "").strip().lower()
    norm_sbu = (sbu or "").strip().lower()
    allowed: Optional[List[str]] = None
    if norm_sbu and norm_sbu in ALLOWED_ACCOUNTS and norm_method in ALLOWED_ACCOUNTS[norm_sbu]:
        allowed = ALLOWED_ACCOUNTS[norm_sbu][norm_method]
    elif norm_method in ("cash", "card", "amex"):
        allowed = [
            acc
            for branch_cfg in ALLOWED_ACCOUNTS.values()
            for acc in branch_cfg.get(norm_method, [])
        ]
    else:
        allowed = all_accounts_list

    if not allowed:
        return True

    for acc in allowed:
        clean_acc = re.sub(r"[^a-zA-Z0-9]", "", str(acc)).lower()
        if (
            clean_extracted == clean_acc
            or clean_extracted.endswith(clean_acc)
            or clean_acc.endswith(clean_extracted)
            or clean_extracted in clean_acc
            or clean_acc in clean_extracted
        ):
            return True
    return False


def _get_escalation_reasons(
    normalized: dict,
    expected_method: Optional[str],
    sbu: Optional[str],
    all_accounts_list: List[str],
) -> List[str]:
    """
    Evaluate whether Stage 1 (primary model) output should escalate to Stage 2 (Sol)
    for higher-accuracy extraction or fraud/seal second-opinion verification.
    """
    reasons: List[str] = []
    method = (expected_method or normalized.get("invoice_type") or "").strip().lower()
    if " - " in method:
        method = method.split(" - ")[0].strip()
    if method == "debit":
        method = "card"

    # 1. Missing or non-positive amount
    amt_val = _clean_float(normalized.get("amount"))
    if amt_val is None or amt_val <= 0:
        reasons.append("missing_or_zero_amount")

    # 2. Missing date
    if not normalized.get("slip_date") and not normalized.get("date"):
        reasons.append("missing_date")

    # 3. Missing/invalid account number for bank/POS payment methods
    if method in ("cash", "card", "amex"):
        if not _account_matches_allowed(normalized.get("account_no"), method, sbu, all_accounts_list):
            reasons.append("missing_or_invalid_account_no")

    # 4. Missing vehicle number on cancel / credit invoices
    if method in ("cancel", "credit") and not normalized.get("vehicle_no"):
        reasons.append("missing_vehicle_no")

    # 5. Credit line-item math check, customer_name sanity, & missing item_code check
    if method == "credit":
        _bare_branch_headers = frozenset({
            "borella", "maradana", "panchikawaththa", "panchikawatta", "spare parts", "spareparts",
        })
        cust_name = (normalized.get("customer_name") or "").strip().lower()
        if not cust_name or cust_name in _bare_branch_headers:
            reasons.append("credit_missing_or_branch_customer_name")

        line_items = normalized.get("line_items")
        if isinstance(line_items, list) and line_items:
            if any(isinstance(it, dict) and not it.get("item_code") for it in line_items):
                reasons.append("credit_missing_line_item_code")
            if amt_val and amt_val > 0:
                item_amounts = [
                    _clean_float(it.get("amount"))
                    for it in line_items
                    if isinstance(it, dict) and it.get("amount") is not None
                ]
                valid_item_amounts = [a for a in item_amounts if a is not None]
                if len(valid_item_amounts) == len(line_items):
                    items_sum = round(sum(valid_item_amounts), 2)
                    if abs(items_sum - amt_val) > 1.0:
                        reasons.append(f"credit_line_items_sum_mismatch({items_sum}!={amt_val})")

    # 6. Second-opinion verification before rejecting or queueing for fraud / missing credit seal
    if normalized.get("has_handwritten_critical_data"):
        reasons.append("fraud_second_opinion_handwriting")
    if normalized.get("has_digital_manipulation"):
        reasons.append("fraud_second_opinion_digital_manipulation")
    if method == "credit":
        if not normalized.get("has_credit_seal"):
            reasons.append("credit_second_opinion_missing_seal")
        elif not normalized.get("has_branch_manager_signature") or not normalized.get("has_technical_consultant_signature"):
            reasons.append("credit_second_opinion_missing_signature")

    return reasons


async def _call_vision_model(
    model: str,
    sys_prompt: str,
    mime_type: str,
    base64_image: str,
    max_retries: int = 3,
) -> dict:
    """Invoke an OpenAI vision model and return parsed JSON with rate-limit retries and empty-content guard."""
    max_tokens = 8000 if _is_reasoning_model(model) else 3000
    ai_client = _get_openai_client()
    for attempt in range(max_retries):
        try:
            response = await ai_client.chat.completions.create(
                model=model,
                messages=[
                    {
                        "role": "system",
                        "content": sys_prompt,
                    },
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": "Extract the date, total amount, payment method, account/merchant ID, reference/batch/terminal IDs, invoice/customer/debtor/line items (if credit or sales invoice), and run the fraud and credit seal audit.",
                            },
                            {
                                "type": "image_url",
                                "image_url": {
                                    "url": f"data:{mime_type};base64,{base64_image}",
                                    "detail": "high",
                                },
                            },
                        ],
                    },
                ],
                response_format={"type": "json_object"},
                max_completion_tokens=max_tokens,
            )

            result_text = (response.choices[0].message.content or "").strip()
            if not result_text:
                raise ValueError(f"Model '{model}' returned empty response content.")
            return json.loads(result_text)

        except Exception as e:
            if attempt < max_retries - 1 and ("rate limit" in str(e).lower() or "429" in str(e)):
                await asyncio.sleep(5)
                continue
            if attempt == max_retries - 1:
                raise RuntimeError(f"Model '{model}' OCR failed after retries: {str(e)}") from e
            raise


def _normalize_ocr_response(
    result_json: dict,
    all_accounts_list: List[str],
    slip_id: str,
    model_used: str,
    escalation_reasons: Optional[List[str]] = None,
) -> dict:
    """Normalize raw model JSON into the canonical Sales Summary OCR output dict."""
    extracted_method = str(result_json.get("payment_method") or result_json.get("Payment_Method") or "unknown").lower()
    if "debit" in extracted_method:
        extracted_method = "card"

    raw_date = result_json.get("date") or result_json.get("Date")
    normalized_date = normalize_slip_date(raw_date)
    terminal_id = _clean_str(result_json.get("terminal_id") or result_json.get("Terminal_ID") or result_json.get("tid"))
    batch_no = _clean_str(result_json.get("batch_no") or result_json.get("Batch_No"))
    invoice_no = _clean_str(result_json.get("invoice_no") or result_json.get("Invoice_No"))
    invoice_id = _clean_str(result_json.get("invoice_id") or result_json.get("Invoice_ID"))
    remarks = _clean_str(result_json.get("remarks") or result_json.get("Remarks"))
    description = _clean_str(result_json.get("description") or result_json.get("Description"))
    pos_ref = f"{terminal_id}-{batch_no}" if (terminal_id and batch_no) else None
    ref_no = _clean_str(
        result_json.get("reference_no")
        or result_json.get("Reference_No")
        or result_json.get("reference_number")
        or result_json.get("transaction_id")
        or invoice_id
        or invoice_no
        or pos_ref
    )
    account_no = _clean_str(
        result_json.get("account_no")
        or result_json.get("Account_No")
        or result_json.get("account_number")
        or result_json.get("destination_account_no")
        or result_json.get("merchant_id")
    )
    # Defensive guard: if an authorized account/MID (e.g. Panchikawaththa '3093739')
    # was printed under TID/Terminal ID and placed in terminal_id instead of account_no,
    # promote it to account_no so branch account validation never falsely rejects it.
    _clean_allowed = {re.sub(r"[^a-zA-Z0-9]", "", a).lower() for a in all_accounts_list}
    _acc_clean = re.sub(r"[^a-zA-Z0-9]", "", account_no or "").lower()
    _tid_clean = re.sub(r"[^a-zA-Z0-9]", "", terminal_id or "").lower()
    if _tid_clean and _tid_clean in _clean_allowed and _acc_clean not in _clean_allowed:
        account_no = terminal_id

    normalized_result = {
        "invoice_type": extracted_method,
        "date": normalized_date or _clean_str(raw_date),
        "slip_date": normalized_date,
        "amount": result_json.get("amount") or result_json.get("Amount"),
        "description": description,
        "remarks": remarks or description,
        "reference_no": ref_no,
        "account_no": account_no,
        "vehicle_no": _clean_str(result_json.get("vehicle_no") or result_json.get("Vehicle_No") or result_json.get("vehicle_number") or result_json.get("vehicle_reg")),
        "terminal_id": terminal_id,
        "batch_no": batch_no,
        "invoice_no": invoice_no,
        "invoice_id": invoice_id,
        "customer_name": _clean_str(result_json.get("customer_name") or result_json.get("Customer_Name")),
        "customer_phone": _clean_str(result_json.get("customer_phone") or result_json.get("Customer_Phone")),
        "debtor_code": _clean_str(result_json.get("debtor_code") or result_json.get("Debtor_Code")),
        "supervisor": _clean_str(result_json.get("supervisor") or result_json.get("Supervisor") or result_json.get("manager_name")),
        "po_ref": _clean_str(result_json.get("po_ref") or result_json.get("PO_Ref")),
        "line_items": _normalize_line_items(result_json.get("line_items") or result_json.get("Line_Items")),
        "slip_id": slip_id,
        # Handwriting fraud audit flags
        "has_handwritten_critical_data": bool(result_json.get("has_handwritten_critical_data", False)),
        "handwritten_fields": result_json.get("handwritten_fields") or [],
        # Digital manipulation fraud audit flags
        "has_digital_manipulation": bool(result_json.get("has_digital_manipulation", False)),
        "manipulated_fields": result_json.get("manipulated_fields") or [],
        # Credit bill seal & signature flags
        "has_credit_seal": bool(result_json.get("has_credit_seal", False)),
        "has_branch_manager_signature": bool(result_json.get("has_branch_manager_signature", False)),
        "has_technical_consultant_signature": bool(result_json.get("has_technical_consultant_signature", False)),
        # Telemetry (filtered out of session uploaded_slips; kept in ReconciliationSlip/queue logs)
        "ocr_model_used": model_used,
        "ocr_escalation_reasons": escalation_reasons or [],
    }

    # Always attempt to extract vehicle number from description to override placeholders like 'SSS'
    if normalized_result["description"]:
        desc = normalized_result["description"]
        pattern = r'\b([a-zA-Z]{1,3}[-–\s]*[a-zA-Z]{1,3}[-–\s]*\d{4})\b|\b([a-zA-Z]{1,3}[-–\s]*\d{4})\b|\b(\d{2,3}[-–\s]*\d{4})\b'
        matched_plate = None
        for match in re.finditer(pattern, str(desc), re.IGNORECASE):
            candidate = match.group(0).strip()
            # Never confuse the company name 'KANTOP 1977' with a vehicle registration plate
            if re.sub(r"[^a-zA-Z0-9]", "", candidate).lower() == "kantop1977":
                continue
            matched_plate = candidate
            break
        if matched_plate:
            # If a valid license plate is found in the description, prioritize it over the AI's header extraction.
            normalized_result["vehicle_no"] = matched_plate
        elif normalized_result["vehicle_no"] and len(str(normalized_result["vehicle_no"]).strip()) <= 3:
            # If regex fails but AI extracted a dummy value like 'SSS', 'NA', or '-', clear it to prevent mismatches.
            normalized_result["vehicle_no"] = None

    if normalized_result["vehicle_no"] and re.sub(r"[^a-zA-Z0-9]", "", str(normalized_result["vehicle_no"])).lower() == "kantop1977":
        normalized_result["vehicle_no"] = None

    return normalized_result


async def extract_invoice_data(
    file: UploadFile,
    payment_method: Optional[str] = None,
    sbu: Optional[str] = None,
) -> dict:
    """
    Extracts structured slip fields and runs fraud + credit-seal audits from an
    uploaded image or PDF using a 2-tier OpenAI vision pipeline:
      Stage 1: SALES_OCR_PRIMARY_MODEL  (default: gpt-6-luna)
      Stage 2: SALES_OCR_FALLBACK_MODEL (default: gpt-6-sol) on API error or
               missing/invalid critical fields / credit math / fraud-seal second opinion.
    """
    file_bytes = await file.read()
    filename = file.filename.lower()
    
    # Check if the file is a PDF
    if filename.endswith(".pdf"):
        # Convert first page of PDF to image using PyMuPDF
        pdf_document = fitz.open(stream=file_bytes, filetype="pdf")
        if pdf_document.page_count == 0:
            raise ValueError("The uploaded PDF has no pages.")
        
        # Load the first page
        page = pdf_document.load_page(0)
        # Render page to an image (pixmap) with adequate resolution (e.g., 200 DPI)
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
        
        # Convert pixmap to PNG bytes
        image_bytes = pix.tobytes("png")
        mime_type = "image/png"
        pdf_document.close()
    else:
        # Assume it's an image (JPEG, PNG, etc.)
        image_bytes = file_bytes
        if filename.endswith(".png"):
            mime_type = "image/png"
        elif filename.endswith(".webp"):
            mime_type = "image/webp"
        else:
            mime_type = "image/jpeg"
            
    # ── Image preprocessing pipeline ────────────────────────────────────────
    image_bytes = preprocess_invoice_image(image_bytes)
    mime_type   = "image/png"  # preprocessor always outputs PNG

    # Encode to base64
    base64_image = base64.b64encode(image_bytes).decode("utf-8")
    
    # Build the authorized account list dynamically from the central config so the AI prompt is always in sync
    _all_accounts_list = [
        acc
        for branch in ALLOWED_ACCOUNTS.values()
        for method_accounts in branch.values()
        for acc in method_accounts
    ]
    _all_accounts = ", ".join(_all_accounts_list)
    # Call OpenAI API with retry logic for rate limits
    sys_prompt = f"You are a precise invoice parsing assistant AND a document fraud auditor. Extract the Date (normalize to YYYY-MM-DD; remember Sri Lankan bank slips print day-first DD/MM/YYYY such as 08/12/2026 = 2026-12-08, POS slips print YYYY/MM/DD, and invoices print YYYY-MM-DD; on physical over-the-counter bank deposit slips always prioritize the dot-matrix computer validation line for Date, Amount, Account_No, and Reference_No), Amount (as a number), a Description (ensuring you preserve any vehicle numbers, codes, or telephone numbers printed at the end of the description text), the unique Reference_No (like trace number, RRN, retrieval reference number, auth code, approval code, receipt number, reference ID, transaction ID, REFNO, computer validation reference on physical bank deposit slips, sequence number, invoice ID / invoice number, etc. Extract null if not found), the Payment_Method (Look at the receipt to determine if it is: 'cash', 'card' (for debit/Visa/Master/UnionPay POS settlements), 'amex' (for AMEX / NTB_LKR POS settlements), 'credit', 'driver_commission', or 'cancel'), the Account_No (destination bank account number, merchant account number, merchant ID, MID, merchant number, terminal account number, or terminal ID (TID) if visible on the receipt/slip, or null if not found. NOTE: Pay extra attention to extract numbers matching the authorized accounts/merchant IDs like {_all_accounts} even if they are labeled 'Merchant ID', 'MID', 'TID', 'Merchant No', or printed inside grids, or not explicitly labeled 'account number'. On POS settlement reports extract the Merchant ID — or whichever number matches {_all_accounts} — into Account_No, and also extract Terminal ID separately into terminal_id. Do NOT extract handwritten account numbers), and the Vehicle_No (vehicle registration plate number or driver vehicle code if visible on the receipt, e.g. WP NB-1234, AB-2002, GN-7727, CAB-8280, KANTOP-B, 300-2436, or similar. Note that the vehicle number is often printed under the 'Vehicle' heading or at the end of the item/transaction description; look closely to extract it. Return null if not found). ALSO extract these category-specific structured fields (return null when not present on the document): For CASH slips (online transfers like Sampath Vishwa/HNB, ATM/CDM cardless deposits, and over-the-counter bank deposit slips): 'remarks' (Beneficiary Remarks, Receiver Reference, Remark, or Purpose and Source of Funds). For CARD and AMEX POS settlement reports: 'terminal_id' (TERMINAL ID / TID, e.g. '10002011', '93719698') and 'batch_no' (BATCH NO, e.g. '000968', '000081'). For CREDIT / sales invoices (e.g. Kantop computer-generated invoices): 'invoice_no' (the printed document number at top right labeled 'INVOICE No.', e.g. '14871', '8655'), 'invoice_id' (the internal ERP ID labeled 'Invoice ID:', e.g. '4246', '4283'), 'customer_name' (the customer/company name printed directly beneath the 'Customer' or 'Billed To' label — NEVER a bare branch/division heading above the items table like 'Borella', 'Maradana', or 'Spare Parts'; note inter-branch customer names directly under 'Customer' such as 'KANTOP LEGACY WORK SHOP BORELLA' ARE valid customer names), 'customer_phone' (phone number printed under customer name), 'debtor_code' (labeled 'Debtor:', e.g. 'KANTOP-B', '1-DC'), 'supervisor' (labeled 'Supervisor:', e.g. 'Manager_23', 'Manager_01'), 'po_ref' (labeled 'PO Ref:', e.g. 'PO-5959', '452465KM'), and 'line_items' (JSON array of objects with keys 'item_code' — read the ERP stock/part code printed in smaller text directly underneath each item description before the bullet separator e.g. 'TOYOTA-15W40-SP', 'BA21', or null if absent — 'description', 'qty' as number, 'unit_price' as number, and 'amount' as number; return null if the document is not an itemized invoice). For the 'amount', if there is a printed Total or Grand Total (or 'Sale' amount on a POS Settlement Report), extract that amount directly. If there is no explicit printed Total but individual line items, itemized prices, or multiple visible amounts are listed on the receipt, calculate the grand total by mathematically summing up those listed values and use that calculated sum as the 'amount'. FRAUD AUDIT INSTRUCTION — PART 1 (PHYSICAL HANDWRITING): After extracting all fields, carefully inspect the document image to detect FRAUDULENT handwriting. Your goal is to determine whether the actual DATA VALUES of critical fields — Date, Amount, Reference_No, Account_No, or Vehicle_No — have been written or altered by hand. Flag ONLY the following as handwriting fraud: 1. An entirely handwritten document (like a note on lined paper where the main content is not machine-printed). 2. A printed document where a critical field VALUE is filled in by hand instead of being machine-printed (e.g. the amount box is blank and filled in with a pen). 3. A printed document where a machine-printed number or date has been physically altered by hand (e.g. an extra digit written over or next to a printed digit, a number crossed out and rewritten, or digits modified with pen). CRITICAL — DO NOT FLAG THE FOLLOWING as handwriting (these are normal banking procedures and must be completely ignored): - Tick marks (checkmarks, single strokes, or V-shapes) drawn anywhere on the slip by bank staff to verify or confirm entries — these are standard bank verification marks. - Single lines, underlines, diagonal strokes, or pen marks used to cross-reference, bracket, or highlight a section. - Initials, countersignatures, or short pen marks in margins or corners added by bank tellers or cashiers for review purposes. - Bank stamps, seals, rubber-stamp impressions, or date-stamp ink marks. - On SALES INVOICES / credit bills containing the official Credit / Insurance rubber stamp: any handwritten words (e.g. 'Customer pay', 'Coustomer pay', insurance names), dashes ('-'), or notes written on the stamp's dotted lines ('Name of Insurance', 'Insurance Approvel Amount', 'Customer Paid Amount', 'Advance Received', 'Advance Date', 'Estimate Attached'), as well as the handwritten pen signatures at the bottom of the stamp ('Branch Manager', 'Bodyshop Manager', 'Technical Consultant'). These are mandatory credit authorization markings and must NEVER be flagged as handwriting fraud. - Any pen marks that do not substitute or replace the machine-printed DATA VALUES of the critical fields (date, amount, account number, reference number, vehicle number). The critical test to apply: Can the machine-printed value of a critical field still be clearly read as a machine-printed (typed/dot-matrix/thermal-printed) value? If YES — the data is machine-printed and intact, and any surrounding pen marks are routine verification marks — do NOT flag as handwriting. Only flag 'has_handwritten_critical_data' as true when a critical field value was NEVER machine-printed and is entirely handwritten, OR when a machine-printed value has had its digits overwritten, crossed out, or altered with a pen so the original printed value is ambiguous or changed. Do NOT flag based on poor scan quality, blurriness, smudges, or verification marks on the slip. Also output 'handwritten_fields' as a JSON array listing the names of any fields where fraudulent handwriting was detected (e.g. ['amount', 'account_no']); use an empty array if none. FRAUD AUDIT INSTRUCTION — PART 2 (DIGITAL MANIPULATION): Also inspect the document for signs of digital photo-editing or computer manipulation of critical field values (Date, Amount, Reference_No, Account_No). This is a distinct fraud type where someone scans a real bank slip and digitally overlays or pastes fake values using image-editing software before re-uploading. Look for these specific visual indicators: 1. OVERLAID TEXT BOXES — text that appears to sit inside a uniformly coloured rectangle (white, yellow, grey, or any flat colour) that is clearly distinct from the surrounding document background texture. The box edges are unnaturally straight and sharp compared to the organic texture of the physical paper. 2. FONT / TYPOGRAPHY INCONSISTENCY — digits or text in a critical field use a noticeably different typeface, font weight, letter-spacing, or rendering style compared to the bank-printed text elsewhere on the same document. Digitally inserted text often appears too smooth, too bold, or uses a generic computer font rather than a dot-matrix or thermal bank printer font. 3. PIXEL-LEVEL ANOMALIES — the area immediately surrounding certain digits shows digital artifacts: halos, blurred edges where pasted text meets the background, clone-stamp smearing, or unnaturally smooth patches in an otherwise grainy scanned document. 4. BACKGROUND INCONSISTENCY — a region containing a critical value has a background that is noticeably cleaner, whiter, or more uniformly coloured than the surrounding document, suggesting the original printed value was covered or erased and replaced. 5. FLOATING / DETACHED TEXT — numbers appear to sit above the document surface without the natural ink spread, dot-matrix dot pattern, or slight pressure indent expected from bank-printed text. 6. MISALIGNED BASELINE — digitally inserted text does not follow the slight natural rotation or skew of the physical document (the rest of the printed text is slightly tilted from scanning, but the inserted text is perfectly horizontal/vertical). Only set 'has_digital_manipulation' to true when you are CONFIDENT that a critical field value has been digitally inserted, overlaid, or replaced using image-editing software. Do NOT flag normal print quality variations, scan compression artefacts, or rubber-stamp ink overlaps. Also output 'manipulated_fields' as a JSON array listing the names of critical fields where digital manipulation was detected (e.g. ['amount', 'account_no']); use an empty array if none. CREDIT BILL SEAL & SIGNATURE AUDIT INSTRUCTION: Inspect the document for the official Credit / Insurance rubber stamp (seal) and its bottom signatures. The physical rubber stamp has dotted form lines ('Name of Insurance:...', 'Insurance Approvel Amount:...', 'Customer Paid Amount:...', 'Advance Received:...', 'Advance Date:...', 'Estimate Attached:...') and 3 bottom signature blocks arranged left-to-right: 'Branch Manager' (left), 'Bodyshop Manager' (middle), and 'Technical Consultant' (right). IMPORTANT: Because this rubber stamp is physically stamped directly over printed invoice table lines and footer text, parts of the stamp are often faint, faded, or overlapping with black printed text. Do NOT require 100% of the stamp text to be readable — set 'has_credit_seal' to true if the stamp impression looks approximately like this seal (e.g. even if only some dotted lines like 'Insurance Approvel Amount', 'Advance Received', 'Advance Date', or the bottom 'Branch Manager / Bodyshop Manager / Technical Consultant' labels are visible). Next, inspect the bottom of the seal for handwritten pen signatures over the signature slots: set 'has_branch_manager_signature' to true if there is a handwritten pen signature/stroke on or above the left 'Branch Manager' slot (even if the signature partially covers the faded 'Branch Manager' text), and set 'has_technical_consultant_signature' to true if there is a handwritten pen signature/stroke on or above the right 'Technical Consultant' slot (even if the signature partially covers the faded 'Technical Consultant' text). Respond only with valid JSON containing the keys 'date', 'amount', 'description', 'reference_no', 'payment_method', 'account_no', 'vehicle_no', 'remarks', 'terminal_id', 'batch_no', 'invoice_no', 'invoice_id', 'customer_name', 'customer_phone', 'debtor_code', 'supervisor', 'po_ref', 'line_items', 'has_handwritten_critical_data', 'handwritten_fields', 'has_digital_manipulation', 'manipulated_fields', 'has_credit_seal', 'has_branch_manager_signature', and 'has_technical_consultant_signature'."
    slip_id = str(uuid.uuid4())
    primary_model = SALES_OCR_PRIMARY_MODEL
    fallback_model = SALES_OCR_FALLBACK_MODEL
    can_escalate = bool(fallback_model and fallback_model != primary_model)

    stage1_result: Optional[dict] = None
    escalation_reasons: List[str] = []

    # ── Stage 1: Primary Vision Model (default: gpt-6-luna) ───────────────────
    try:
        raw_primary = await _call_vision_model(primary_model, sys_prompt, mime_type, base64_image)
        stage1_result = _normalize_ocr_response(
            raw_primary, _all_accounts_list, slip_id, model_used=primary_model
        )
        escalation_reasons = _get_escalation_reasons(
            stage1_result, payment_method, sbu, _all_accounts_list
        )
        if not escalation_reasons or not can_escalate:
            return stage1_result
        print(
            f"DEBUG: Sales OCR escalating '{file.filename}' from {primary_model} -> {fallback_model} "
            f"(reasons: {', '.join(escalation_reasons)})"
        )
    except Exception as primary_err:
        if not can_escalate:
            raise RuntimeError(f"Failed to process image with OCR after retries: {str(primary_err)}") from primary_err
        escalation_reasons = [f"primary_error:{type(primary_err).__name__}"]
        print(
            f"DEBUG: Sales OCR primary model '{primary_model}' failed for '{file.filename}' "
            f"({primary_err}); escalating to {fallback_model}"
        )

    # ── Stage 2: Fallback Escalation Model (default: gpt-6-sol) ───────────────
    try:
        raw_fallback = await _call_vision_model(fallback_model, sys_prompt, mime_type, base64_image)
        return _normalize_ocr_response(
            raw_fallback,
            _all_accounts_list,
            slip_id,
            model_used=fallback_model,
            escalation_reasons=escalation_reasons,
        )
    except Exception as fallback_err:
        if stage1_result is not None:
            print(
                f"WARNING: Sales OCR fallback model '{fallback_model}' failed ({fallback_err}); "
                f"returning Stage 1 ({primary_model}) result."
            )
            stage1_result["ocr_escalation_reasons"] = escalation_reasons + [f"fallback_failed:{type(fallback_err).__name__}"]
            return stage1_result
        raise RuntimeError(
            f"Failed to process image with OCR ({primary_model} and {fallback_model}): {str(fallback_err)}"
        ) from fallback_err
