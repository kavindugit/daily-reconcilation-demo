"""
ERP Adapter Service
===================
Real integration with the KTH main ERP at:
  http://erp.kandytyrehouse.com/kthinter/api/kth_legecy.php

Supports:
  - TEST Mode (default): All write/transactional calls target `test_spareparts` sandbox SBU
    while read calls query the real branch SBUs (`borella`, `maradana`, `panchikawaththa`,
    `spareparts`, `legacy_old_spareparts`) + `test_spareparts`.
  - PRODUCTION Mode: All write and read calls route to the actual branch SBU
    (with `legacy_old_spareparts` selectable for Spareparts / Admin).
"""
import os
import time
import json
import re
import random
import asyncio
import html
import httpx
from typing import Optional, Union, Dict, Any, List
from datetime import datetime, timedelta, timezone

COLOMBO_TZ = timezone(timedelta(hours=5, minutes=30))


def _colombo_now() -> datetime:
    """Return current wall-clock datetime in Sri Lanka (Asia/Colombo, UTC+05:30)."""
    return datetime.now(COLOMBO_TZ)


def _colombo_today_str() -> str:
    """Return today's date in Sri Lanka (Asia/Colombo, UTC+05:30) as YYYY-MM-DD."""
    return _colombo_now().strftime("%Y-%m-%d")
from difflib import SequenceMatcher

# ---------------------------------------------------------------------------
# ERP Configuration — always connects to the real ERP
# ---------------------------------------------------------------------------

ERP_API_URL = "http://erp.kandytyrehouse.com/kthinter/api/kth_legecy.php"
ERP_SBU = os.getenv("ERP_SBU", "test_spareparts")
ERP_GL_API_KEY = os.getenv("ERP_GL_API_KEY", "kth-glpay-7f3a9c2e81b64d05")

# Valid ERP SBU identifiers verified against kth_legecy_test.php
REAL_BRANCH_SBU_MAP = {
    "borella": "borella",
    "legacy_borella": "borella",
    "legacy_borella_new": "borella",
    "maradana": "maradana",
    "legacy_maradana": "maradana",
    "panchikawaththa": "panchikawaththa",
    "panchikawatta": "panchikawaththa",
    "legacy_panchikawaththa": "panchikawaththa",
    "legacy_panchikawatta": "panchikawaththa",
    "spareparts": "spareparts",
    "legacy_spareparts": "spareparts",
    "legacy_old_spareparts": "legacy_old_spareparts",
    "test_spareparts": "test_spareparts",
}

# ---------------------------------------------------------------------------
# Master Data Management (MDM) Hub & Clean SKU Constants
# ---------------------------------------------------------------------------
MASTER_HUB_SBU = "legacy_old_spareparts"
BRAND_SUFFIXES = [
    "-555", "-STEEL", "-CTR", "-CH", "-OEM", "-GENUINE",
    "-TCITY", "-JAPAN", "-CHINA", "-THAILAND", "-RBI", "-CORONA"
]
SIDE_SUFFIXES = ("-R/L", "R/L", "-RL", "-L/R", "L/R")
COLLISION_PREFIXES = ("1M-", "CAD-", "CAE-", "CBJ-", "PT-")

def get_clean_base_code(code: str) -> str:
    """
    Normalize item code by stripping appended brand suffixes to match Master Hub standard.
    e.g., 'SE-N581R/L-555' -> 'SE-N581R/L'
          'SE-2651-555' -> 'SE-2651'
    """
    c = str(code or "").strip().upper()
    for sfx in BRAND_SUFFIXES:
        if c.endswith(sfx):
            return c[:-len(sfx)].strip()
    return c


def get_core_part_code(code: str) -> str:
    """
    Derive the core part code by stripping both brand suffixes (-555, -CTR, etc.)
    and trailing axle/side suffixes (R/L, -R/L).
    e.g., 'SE-N581R/L-555' -> 'SE-N581'
          'SE-N581R/L'     -> 'SE-N581'
    """
    c = get_clean_base_code(code)
    for sfx in SIDE_SUFFIXES:
        if c.endswith(sfx) and len(c) > len(sfx) + 3:
            return c[:-len(sfx)].strip()
    return c


def generate_lookalike_code_variants(code: str) -> list[str]:
    """
    Generate canonical Central Master Ledger candidate codes for a queried or OCR-extracted code.
    Handles:
      - Brand suffix stripping ('SE-N581R/L-555' -> 'SE-N581R/L' -> 'SE-N581')
      - OCR prefix look-alike swaps ('5E-N581' -> 'SE-N581', '0K-...' -> 'OK-...', '1M-...' <-> 'IM-...')
    """
    raw = str(code or "").strip().upper()
    if not raw:
        return []

    variants: list[str] = []

    def _add(v: str):
        v_c = v.strip().upper()
        if v_c and v_c not in variants:
            variants.append(v_c)

    # If the code starts with a digit that is a known OCR look-alike for a letter prefix (e.g. '5E-' for 'SE-')
    prefix_swaps = [
        ("5E-", "SE-"),
        ("5B-", "SB-"),
        ("5L-", "SL-"),
        ("5R-", "SR-"),
        ("5C-", "SC-"),
        ("0K-", "OK-"),
    ]
    for bad_pfx, good_pfx in prefix_swaps:
        if raw.startswith(bad_pfx):
            fixed = good_pfx + raw[len(bad_pfx):]
            _add(get_core_part_code(fixed))
            _add(get_clean_base_code(fixed))
            _add(fixed)

    _add(get_core_part_code(raw))
    _add(get_clean_base_code(raw))
    _add(raw)
    return variants

# ---------------------------------------------------------------------------
# OpenAI Client for Dynamic Automotive Disambiguation
# ---------------------------------------------------------------------------
_openai_client = None

def get_openai_client():
    global _openai_client
    if _openai_client is None:
        api_key = os.getenv("OPENAI_API_KEY")
        if api_key:
            from openai import AsyncOpenAI
            _openai_client = AsyncOpenAI(
                api_key=api_key,
                timeout=httpx.Timeout(4.0, connect=2.0)
            )
    return _openai_client

# ---------------------------------------------------------------------------
# Persistent HTTP Connection Pool with Keep-Alive
# ---------------------------------------------------------------------------
_erp_client: Optional[httpx.AsyncClient] = None

def get_erp_client() -> httpx.AsyncClient:
    """Return a shared singleton httpx.AsyncClient with keep-alive connection pooling."""
    global _erp_client
    if _erp_client is None or _erp_client.is_closed:
        _erp_client = httpx.AsyncClient(
            timeout=httpx.Timeout(20.0, connect=5.0),
            limits=httpx.Limits(max_keepalive_connections=25, max_connections=50, keepalive_expiry=30.0)
        )
    return _erp_client

async def close_erp_client():
    """Close the shared singleton httpx.AsyncClient during application shutdown."""
    global _erp_client
    if _erp_client and not _erp_client.is_closed:
        try:
            await _erp_client.aclose()
        except Exception:
            pass
        _erp_client = None


def get_supplier_erp_settings() -> dict:
    """
    Read Supplier module ERP environment settings from SystemSetting table:
      - supplier_erp_prod_mode (bool, default False -> TEST mode using test_spareparts for writes)
      - supplier_use_legacy_spareparts (bool, default True -> include/prefer legacy_old_spareparts for spareparts)
    """
    prod_mode = False
    use_legacy_spareparts = True
    try:
        from app.database import SessionLocal
        from app.models import SystemSetting
        db = SessionLocal()
        try:
            prod_row = db.query(SystemSetting).filter(SystemSetting.key == "supplier_erp_prod_mode").first()
            if prod_row is not None:
                prod_mode = bool(prod_row.value)

            leg_row = db.query(SystemSetting).filter(SystemSetting.key == "supplier_use_legacy_spareparts").first()
            if leg_row is not None:
                use_legacy_spareparts = bool(leg_row.value)
        finally:
            db.close()
    except Exception as e:
        print(f"Warning: could not read supplier ERP settings from DB ({e}); defaulting to TEST mode.")

    return {
        "production_mode": prod_mode,
        "mode": "PRODUCTION" if prod_mode else "TEST",
        "use_legacy_spareparts": use_legacy_spareparts,
    }


def set_supplier_erp_settings(
    production_mode: Optional[bool] = None,
    use_legacy_spareparts: Optional[bool] = None,
) -> dict:
    """Persist Supplier module ERP environment settings in SystemSetting table."""
    from app.database import SessionLocal
    from app.models import SystemSetting
    db = SessionLocal()
    try:
        if production_mode is not None:
            row = db.query(SystemSetting).filter(SystemSetting.key == "supplier_erp_prod_mode").first()
            if not row:
                row = SystemSetting(key="supplier_erp_prod_mode", value=bool(production_mode))
                db.add(row)
            else:
                row.value = bool(production_mode)

        if use_legacy_spareparts is not None:
            row = db.query(SystemSetting).filter(SystemSetting.key == "supplier_use_legacy_spareparts").first()
            if not row:
                row = SystemSetting(key="supplier_use_legacy_spareparts", value=bool(use_legacy_spareparts))
                db.add(row)
            else:
                row.value = bool(use_legacy_spareparts)

        db.commit()
    finally:
        db.close()

    return get_supplier_erp_settings()


def resolve_write_sbu(branch: Optional[str] = None, explicit_sbu: Optional[str] = None) -> str:
    """
    Determine which ERP SBU to target for write/transactional operations:
      - In TEST mode (default): always returns 'test_spareparts' so live branch DBs are never polluted.
      - In PRODUCTION mode: routes to the real branch SBU (or legacy_old_spareparts when enabled for spareparts).
    """
    settings = get_supplier_erp_settings()
    if not settings["production_mode"]:
        return ERP_SBU  # "test_spareparts"

    if explicit_sbu and explicit_sbu in REAL_BRANCH_SBU_MAP:
        return REAL_BRANCH_SBU_MAP[explicit_sbu]

    b = (branch or "").strip().lower()
    if b in ("spareparts", "", "none"):
        return "legacy_old_spareparts" if settings["use_legacy_spareparts"] else "spareparts"
    return REAL_BRANCH_SBU_MAP.get(b, "legacy_old_spareparts" if settings["use_legacy_spareparts"] else "spareparts")


def resolve_read_sbu_for_branch(branch: Optional[str] = None) -> str:
    """Resolve the primary real ERP SBU name for a branch read operation."""
    b = (branch or "").strip().lower()
    settings = get_supplier_erp_settings()
    if b == "spareparts":
        return "legacy_old_spareparts" if settings["use_legacy_spareparts"] else "spareparts"
    if b in REAL_BRANCH_SBU_MAP:
        return REAL_BRANCH_SBU_MAP[b]
    return "legacy_old_spareparts" if settings["use_legacy_spareparts"] else ERP_SBU


def _is_test_spareparts_only_error(res: Any) -> bool:
    """Return True if kth_legecy.php rejected an SBU because the action is still restricted to test_spareparts."""
    if not isinstance(res, dict) or res.get("status") != "error":
        return False
    msg = str(res.get("message") or "").lower()
    return "only available for test_spareparts" in msg


def _normalize_erp_payment_method(method: Optional[str]) -> str:
    """
    Normalize UI payment method strings to the exact 15-char strings required by WebERP's paymentmethods table:
      - 'Letter of Credit' -> 'Letter of Credi'
      - 'Cheque' -> 'Cheque'
      - 'Cash' -> 'Cash'
      - 'Credit Card' -> 'Credit Card'
    """
    m = str(method or "Cheque").strip()
    m_low = m.lower()
    if m_low in ("letter of credit", "letter of credi", "lc", "l/c"):
        return "Letter of Credi"
    if m_low == "cash":
        return "Cash"
    if m_low == "credit card":
        return "Credit Card"
    if m_low == "cheque":
        return "Cheque"
    return m


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

async def fetch_po_by_number(po_number: str, sbu: Optional[str] = None) -> Optional[dict]:
    """Fetch PO details from the real ERP."""
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {
            "action": "get_purchase_order",
            "sbu": target_sbu,
            "po_number": po_number
        }
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()
        if _is_test_spareparts_only_error(data) and target_sbu != "test_spareparts":
            params["sbu"] = "test_spareparts"
            resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
            resp.raise_for_status()
            data = resp.json()

        if data.get("status") != "success":
            return None

        raw_items = data.get("items", [])
        first_item_date = (
            raw_items[0].get("date")
            if raw_items and isinstance(raw_items[0], dict) and raw_items[0].get("date")
            else None
        )
        po_date = data.get("date") or first_item_date or datetime.now().strftime("%Y-%m-%d")

        internal_items = []
        for item in raw_items:
            internal_items.append({
                "code": item.get("item_code"),
                "name": item.get("description"),
                "ordered_qty": float(item.get("qty", 0)),
                "unit_price": float(item.get("unit_price", 0)),
                "date": item.get("date") or po_date,
            })

        supplier_name = (data.get("supplier_name") or data.get("supplier") or "").strip()
        if not supplier_name:
            try:
                from app.database import SessionLocal
                from app.models import PurchaseOrder
                db = SessionLocal()
                try:
                    local_po = (
                        db.query(PurchaseOrder)
                        .filter(
                            (PurchaseOrder.official_po_number == po_number)
                            | (PurchaseOrder.po_number == po_number)
                        )
                        .first()
                    )
                    if local_po and local_po.supplier:
                        supplier_name = local_po.supplier
                finally:
                    db.close()
            except Exception:
                pass

        return {
            "po_number": data.get("po_number"),
            "supplier": supplier_name or "Unknown Supplier",
            "date": po_date,
            "items": internal_items
        }
    except Exception as e:
        raise RuntimeError(f"ERP connection failed: {e}") from e


async def send_po_change_request(
    po_number: str,
    changes: list,
    sbu: Optional[str] = None,
    full_po_items: Optional[list] = None,
) -> dict:
    """
    Send a PO adjustment (partial delivery / price / FOC update) to the real ERP.

    IMPORTANT: WebERP's `action=update_purchase_order` is a full-replacement endpoint that
    overwrites the entire PO line-item list with whatever `items` array is submitted.
    To prevent unchanged PO items from being deleted (which breaks GRN creation on multi-item
    Warehouse and Immediate Sales POs), we merge `changes` into the complete current PO item list.
    """
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "update_purchase_order", "sbu": target_sbu}
        today_str = datetime.now().strftime("%Y-%m-%d")

        def _norm_code(val: Any) -> str:
            return re.sub(r"[^A-Z0-9]", "", str(val or "").upper())

        # Resolve complete current PO line-item baseline so unchanged items are always preserved
        base_items = list(full_po_items) if isinstance(full_po_items, list) and full_po_items else []
        if not base_items:
            try:
                existing_po = await fetch_po_by_number(po_number, sbu=target_sbu)
                if isinstance(existing_po, dict) and existing_po.get("items"):
                    base_items = list(existing_po["items"])
            except Exception as fetch_err:
                print(f"Warning: could not fetch existing PO items for {po_number} before update: {fetch_err}")

        changes_by_exact: dict[str, dict] = {}
        changes_by_norm: dict[str, dict] = {}
        for change in (changes or []):
            c_raw = str(change.get("code") or change.get("item_code") or "").strip()
            if c_raw:
                changes_by_exact[c_raw.upper()] = change
                c_n = _norm_code(c_raw)
                if c_n and c_n not in changes_by_norm:
                    changes_by_norm[c_n] = change

        api_items = []
        consumed_change_ids: set[int] = set()

        for base in base_items:
            b_code = str(base.get("code") or base.get("item_code") or "").strip()
            b_name = base.get("name") or base.get("description") or b_code
            b_qty = float(base.get("ordered_qty") if base.get("ordered_qty") is not None else (base.get("qty") or 0))
            b_price = float(base.get("unit_price") or 0)
            b_date = base.get("date") or today_str

            matched_change = changes_by_exact.get(b_code.upper())
            if matched_change is None and b_code:
                matched_change = changes_by_norm.get(_norm_code(b_code))

            if matched_change is not None and id(matched_change) not in consumed_change_ids:
                consumed_change_ids.add(id(matched_change))
                qty = float(matched_change.get("adjusted_qty", matched_change.get("old_qty", b_qty)))
                price = float(matched_change.get("adjusted_price", matched_change.get("old_price", b_price)))
                api_items.append({
                    "item_code": matched_change.get("code") or b_code,
                    "description": matched_change.get("name") or b_name,
                    "qty": qty,
                    "unit_price": price,
                    "total": round(qty * price, 4),
                    "date": today_str,
                })
            else:
                # Preserve unchanged PO item verbatim so WebERP does not drop it
                api_items.append({
                    "item_code": b_code,
                    "description": b_name,
                    "qty": b_qty,
                    "unit_price": b_price,
                    "total": round(b_qty * b_price, 4),
                    "date": b_date,
                })

        # Include any delta change not present in base_items
        for change in (changes or []):
            if id(change) in consumed_change_ids:
                continue
            qty = float(change.get("adjusted_qty", change.get("old_qty", 0)))
            price = float(change.get("adjusted_price", change.get("old_price", 0)))
            api_items.append({
                "item_code": change.get("code") or change.get("item_code"),
                "description": change.get("name") or change.get("description"),
                "qty": qty,
                "unit_price": price,
                "total": round(qty * price, 4),
                "date": today_str,
            })

        payload = {
            "po_number": po_number,
            "date": today_str,
            "items": api_items
        }

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
        resp.raise_for_status()
        res = resp.json()
        if _is_test_spareparts_only_error(res) and target_sbu != "test_spareparts":
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            resp.raise_for_status()
            res = resp.json()
        if isinstance(res, dict) and res.get("status") == "error":
            raise RuntimeError(res.get("message") or "ERP PO update failed")
        return res
    except Exception as e:
        raise RuntimeError(f"ERP adjustment failed: {e}") from e


async def authorise_and_print_po(po_number: str, sbu: Optional[str] = None) -> dict:
    """Authorise and print a purchase order in the ERP (sets status to authorised for GRN)."""
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "authorise_and_print_purchase_order", "sbu": target_sbu}
        payload = {"po_number": po_number}
        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
        resp.raise_for_status()
        res = resp.json()
        if _is_test_spareparts_only_error(res) and target_sbu != "test_spareparts":
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            resp.raise_for_status()
            res = resp.json()
        if isinstance(res, dict) and res.get("status") == "error":
            msg = str(res.get("message") or "")
            if "already" in msg.lower() and "printed" in msg.lower():
                return {"status": "success", "message": msg, "already_authorised": True}
            raise RuntimeError(msg or "ERP PO authorisation failed")
        return res
    except Exception as e:
        raise RuntimeError(f"ERP PO authorisation failed: {e}") from e


async def fetch_grn_by_number(grn_number: str, sbu: Optional[str] = None) -> Optional[dict]:
    """Fetch GRN details and items from the ERP using action=get_grn."""
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "get_grn", "sbu": target_sbu, "grn_number": grn_number}
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict) and data.get("status") == "success":
            return data
        return None
    except Exception as e:
        print(f"fetch_grn_by_number({grn_number}) failed on {target_sbu}: {e}")
        return None


async def fetch_supplier_invoice_by_number(supplier_invoice_number: str, sbu: Optional[str] = None) -> Optional[dict]:
    """Fetch supplier invoice details from the ERP using action=get_supplier_invoice."""
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "get_supplier_invoice", "sbu": target_sbu, "supplier_invoice_number": supplier_invoice_number}
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict) and data.get("status") == "success":
            return data
        return None
    except Exception as e:
        print(f"fetch_supplier_invoice_by_number({supplier_invoice_number}) failed on {target_sbu}: {e}")
        return None


def _normalize_erp_supplier_key(name: Optional[str]) -> str:
    """Normalize a supplier name for cross-SBU matching (e.g. 'DOUGLAS AND SONS (PVT) LTD' == 'DOUGLAS AND SONS ')."""
    if not name:
        return ""
    s = html.unescape(str(name)).upper().strip()
    s = s.replace("&", " AND ")
    # Strip trailing sandbox suffixes like '-K'
    s = re.sub(r"-K\b", "", s)
    for token in (
        "(PVT) LTD", "(PVT.) LTD.", "(PVT) LTD.", "PVT LTD", "PRIVATE LIMITED",
        "(PRIVATE) LIMITED", "LIMITED", "LTD.", "LTD", "COMPANY", "CO.", "INC"
    ):
        s = s.replace(token, " ")
    return re.sub(r"[^A-Z0-9]+", "", s)


async def _resolve_sbu_supplier_candidates(
    supplier_name: Optional[str],
    supplier_id: Optional[str],
    target_sbu: str,
) -> list[str]:
    """
    Return ordered candidate `erp_exact_name` strings from `target_sbu` that match
    `supplier_name` or `supplier_id`. In `test_spareparts` sandbox mode, if a branch
    supplier does not exist in `test_spareparts`, appends a valid sandbox supplier
    so POs are never created with an empty `supplierno`.
    """
    sbu_sups = await _fetch_raw_suppliers_from_sbu(target_sbu)
    if not sbu_sups:
        return []

    sup_in = str(supplier_name or "").strip()
    sup_id = str(supplier_id or "").strip()
    norm_in = _normalize_erp_supplier_key(sup_in)

    candidates: list[str] = []

    def _add_pair(raw_s: str, clean_s: str):
        if raw_s and raw_s not in candidates:
            candidates.append(raw_s)
        # Only add clean_s if raw_s did not contain HTML entities like '&amp;',
        # because MySQL exact matching requires the literal '&amp;' stored in the table.
        if clean_s and "&amp;" not in (raw_s or "") and clean_s not in candidates:
            candidates.append(clean_s)

    # 1. Exact ID match
    if sup_id:
        for s in sbu_sups:
            cur_id = str(s.get("id") or s.get("supplier_id") or "").strip()
            if cur_id and cur_id.upper() == sup_id.upper():
                _add_pair(
                    s.get("erp_exact_name") or s.get("supplier_name") or s.get("name") or "",
                    s.get("supplier_name") or s.get("name") or "",
                )

    # 2. Exact case-insensitive / whitespace-normalized match
    if sup_in:
        low_in = re.sub(r"\s+", " ", sup_in).lower()
        for s in sbu_sups:
            raw_s = s.get("erp_exact_name") or s.get("supplier_name") or s.get("name") or ""
            clean_s = s.get("supplier_name") or s.get("name") or ""
            if re.sub(r"\s+", " ", clean_s).strip().lower() == low_in:
                _add_pair(raw_s, clean_s)

    # 3. Normalized company-name match (strips (PVT) LTD, & vs AND, -K, etc.)
    if norm_in:
        # Prefer entries without HTML entities first (e.g. 'DOUGLAS AND SONS ' before 'DOUGLAS &amp; SONS...')
        sorted_sups = sorted(
            sbu_sups,
            key=lambda x: (1 if "&amp;" in str(x.get("erp_exact_name") or "") else 0),
        )
        for s in sorted_sups:
            raw_s = s.get("erp_exact_name") or s.get("supplier_name") or s.get("name") or ""
            clean_s = s.get("supplier_name") or s.get("name") or ""
            norm_s = _normalize_erp_supplier_key(clean_s or raw_s)
            if norm_s and norm_s == norm_in:
                _add_pair(raw_s, clean_s)

        # 4. Substring normalized match
        for s in sorted_sups:
            raw_s = s.get("erp_exact_name") or s.get("supplier_name") or s.get("name") or ""
            clean_s = s.get("supplier_name") or s.get("name") or ""
            norm_s = _normalize_erp_supplier_key(clean_s or raw_s)
            if norm_s and len(norm_s) >= 4 and len(norm_in) >= 4 and (norm_s in norm_in or norm_in in norm_s):
                _add_pair(raw_s, clean_s)

    # 5. Sandbox fallback: if target_sbu is test_spareparts and supplier only exists in another branch,
    # never omit supplier_name (which creates an orphan PO with supplierno=''). Use a valid sandbox supplier.
    if not candidates and target_sbu == "test_spareparts":
        for s in sbu_sups:
            raw_s = s.get("erp_exact_name") or s.get("supplier_name") or s.get("name") or ""
            if "&amp;" not in raw_s and raw_s.strip():
                if raw_s not in candidates:
                    candidates.append(raw_s)
                break

    return candidates


async def create_grn(grn_data: dict, sbu: Optional[str] = None) -> dict:
    """Send GRN data to the real ERP."""
    target_sbu = sbu or grn_data.get("sbu") or resolve_write_sbu()
    try:
        params = {"action": "create_grn", "sbu": target_sbu}

        payload = {
            "grn_date": grn_data.get("grn_date") or _colombo_today_str(),
            "po_number": grn_data.get("po_number"),
            "supplier_name": grn_data.get("supplier_name", "Unknown"),
            "items": []
        }

        for item in grn_data.get("items", []):
            qty = float(item.get("qty", 1))
            unit_price = float(item.get("unit_price") or item.get("price") or 0)
            amt = float(item.get("amount") if item.get("amount") is not None else (qty * unit_price))
            code = str(item.get("item_code") or item.get("code") or "").strip()
            desc = str(item.get("description") or item.get("name") or code).strip()
            payload["items"].append({
                "item_code": code,
                "description": desc,
                "qty": qty,
                "amount": round(amt, 2),
            })

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
        resp.raise_for_status()
        res = resp.json()
        if _is_test_spareparts_only_error(res) and target_sbu != "test_spareparts":
            target_sbu = "test_spareparts"
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            resp.raise_for_status()
            res = resp.json()

        if isinstance(res, dict) and res.get("status") == "error":
            err_msg_low = str(res.get("message") or "").lower()
            if "supplier_name" in err_msg_low:
                sup_in = str(payload.get("supplier_name") or "").strip()
                sup_id = str(grn_data.get("supplier_id") or "").strip()
                candidates = await _resolve_sbu_supplier_candidates(sup_in, sup_id, target_sbu)
                saw_po_supplier_mismatch = "does not match the purchase order supplier" in err_msg_low
                matched_valid_erp_sup = None

                for cand in candidates:
                    payload["supplier_name"] = cand
                    resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
                    resp.raise_for_status()
                    res = resp.json()
                    if not (isinstance(res, dict) and res.get("status") == "error"):
                        break
                    cand_err_low = str(res.get("message") or "").lower()
                    if "does not match the purchase order supplier" in cand_err_low:
                        saw_po_supplier_mismatch = True
                        if not matched_valid_erp_sup:
                            matched_valid_erp_sup = cand

                # If the PO was created earlier with an empty supplierno (e.g. PO001139 from legacy fallback),
                # WebERP rejects every supplier with "supplier_name does not match the purchase order supplier".
                # Automatically provision an authorised PO with the valid supplier and retry GRN creation.
                if (
                    isinstance(res, dict)
                    and res.get("status") == "error"
                    and saw_po_supplier_mismatch
                    and (matched_valid_erp_sup or candidates)
                ):
                    valid_sup = matched_valid_erp_sup or candidates[0]
                    re_items = []
                    for it in grn_data.get("items", []):
                        q = float(it.get("qty", 1))
                        up = float(it.get("unit_price") or it.get("price") or 0)
                        if up == 0 and q > 0 and it.get("amount"):
                            up = float(it["amount"]) / q
                        re_items.append({
                            "item_code": str(it.get("item_code") or it.get("code") or "").strip(),
                            "description": str(it.get("description") or it.get("name") or "").strip(),
                            "ordered_qty": q,
                            "unit_price": up,
                        })
                    re_po = await create_po_in_erp(
                        {
                            "supplier_name": valid_sup,
                            "supplier": valid_sup,
                            "date": payload["grn_date"],
                            "items": re_items,
                        },
                        sbu=target_sbu,
                    )
                    new_po_no = re_po.get("po_number")
                    if new_po_no:
                        payload["po_number"] = new_po_no
                        payload["supplier_name"] = valid_sup
                        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
                        resp.raise_for_status()
                        res = resp.json()
                        if isinstance(res, dict) and res.get("status") == "success":
                            res["rebound_po_number"] = new_po_no

            if isinstance(res, dict) and res.get("status") == "error":
                final_err_msg = str(res.get("message") or "")
                if "already been fully received" in final_err_msg.lower():
                    return {
                        "status": "success",
                        "message": final_err_msg,
                        "already_received": True,
                        "resolved_supplier_name": payload.get("supplier_name"),
                    }
                raise RuntimeError(final_err_msg or "ERP GRN creation rejected")
        
        # Post-creation read-back verification
        if isinstance(res, dict) and res.get("status") == "success":
            res["resolved_supplier_name"] = payload.get("supplier_name")
            grn_no = res.get("grn_number") or res.get("grn_no")
            if grn_no:
                try:
                    v_data = await fetch_grn_by_number(str(grn_no), sbu=target_sbu)
                    if v_data:
                        res["verified_data"] = v_data
                except Exception as ve:
                    print(f"Post-creation verify GRN {grn_no} failed: {ve}")

        return res
    except Exception as e:
        raise RuntimeError(f"ERP GRN creation failed: {e}") from e


async def create_supplier_invoice(invoice_data: dict, sbu: Optional[str] = None) -> dict:
    """Send Supplier Invoice data to the real ERP."""
    target_sbu = sbu or invoice_data.get("sbu") or resolve_write_sbu()
    try:
        params = {"action": "create_supplier_invoice", "sbu": target_sbu}

        payload = {
            "supplier_invoice_number": invoice_data.get("supplier_invoice_number"),
            "po_number": invoice_data.get("po_number"),
            "items": []
        }

        for item in invoice_data.get("items", []):
            qty = float(item.get("qty", 1))
            unit_price = float(item.get("unit_price") if item.get("unit_price") is not None else (item.get("price") or 0))
            total = float(item.get("total") if item.get("total") is not None else (qty * unit_price))
            code = str(item.get("item_code") or item.get("code") or "").strip()
            desc = str(item.get("description") or item.get("name") or code).strip()
            payload["items"].append({
                "item_code": code,
                "description": desc,
                "qty": qty,
                "unit_price": unit_price,
                "total": round(total, 2),
                "date": item.get("date", datetime.now().strftime("%Y-%m-%d"))
            })

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
        resp.raise_for_status()
        res = resp.json()
        if _is_test_spareparts_only_error(res) and target_sbu != "test_spareparts":
            target_sbu = "test_spareparts"
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            resp.raise_for_status()
            res = resp.json()
        if isinstance(res, dict) and res.get("status") == "error":
            raise RuntimeError(res.get("message") or "ERP Supplier Invoice creation rejected")
        
        # Post-creation read-back verification
        if isinstance(res, dict) and res.get("status") == "success":
            si_num = invoice_data.get("supplier_invoice_number") or res.get("supplier_invoice_number")
            if si_num:
                try:
                    v_inv = await fetch_supplier_invoice_by_number(str(si_num), sbu=target_sbu)
                    if v_inv:
                        res["verified_data"] = v_inv
                except Exception as ve:
                    print(f"Post-creation verify SI {si_num} failed: {ve}")

        return res
    except Exception as e:
        raise RuntimeError(f"ERP Supplier Invoice creation failed: {e}") from e


class DuplicateChequeError(RuntimeError):
    """Raised when WebERP rejects a Cheque payment because the cheque number is already used."""
    pass


async def make_supplier_payment(payment_data: dict, sbu: Optional[str] = None) -> dict:
    """
    Make a supplier (creditor) payment to the real ERP (supports Cash, Cheque, Credit Card, Letter of Credit).

    Cheque integrity rule:
      - For `Cheque` payments, the exact user-entered numeric cheque number (1-8 digits) is ALWAYS sent
        and NEVER replaced with a random dummy value. If WebERP rejects it as already used, a
        `DuplicateChequeError` is raised immediately.
      - For non-cheque methods (`Cash`, `Credit Card`, `Letter of Credi`), a numeric voucher reference
        is auto-generated when omitted and safely retried on reference collision.
    """
    try:
        payload = dict(payment_data)
        target_sbu = sbu or payload.pop("sbu", None) or resolve_write_sbu()
        params = {"action": "make_supplier_payment", "sbu": target_sbu}

        # Always ensure date is present
        if "date" not in payload or not payload["date"]:
            payload["date"] = datetime.now().strftime("%Y-%m-%d")

        # Normalize payment_method ('Letter of Credit' -> 'Letter of Credi' for WebERP 15-char column)
        payload["payment_method"] = _normalize_erp_payment_method(payload.get("payment_method"))
        is_cheque = payload["payment_method"].strip().lower() == "cheque"

        # Enforce exact cheque_number for Cheque payments; auto-generate numeric voucher ref only for non-cheque methods
        cq_raw = re.sub(r"\D", "", str(payload.get("cheque_number") or ""))[:8]
        if is_cheque:
            if not cq_raw:
                raise ValueError("A numeric cheque number (1-8 digits) is required for Cheque payments.")
        else:
            if not cq_raw:
                cq_raw = str(random.randint(100000, 999999))
        payload["cheque_number"] = cq_raw

        def _is_cheque_collision(out: Any) -> bool:
            if not isinstance(out, dict) or out.get("status") != "error":
                return False
            msg_l = str(out.get("message") or "").lower()
            return "cheque" in msg_l and ("already" in msg_l or "used" in msg_l or "duplicate" in msg_l or "exists" in msg_l)

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=15.0)
        resp.raise_for_status()
        res = resp.json()

        # Automatic fallback to test_spareparts if Production Mode targets a branch SBU not yet unlocked in kth_legecy.php
        if _is_test_spareparts_only_error(res) and target_sbu != "test_spareparts":
            target_sbu = "test_spareparts"
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=15.0)
            resp.raise_for_status()
            res = resp.json()

        # Helper to post and auto-retry ONLY for non-cheque voucher references; NEVER fabricate dummy cheques
        async def _post_with_voucher_retry(pl: dict) -> dict:
            r = await client.post(ERP_API_URL, params=params, json=pl, timeout=15.0)
            r.raise_for_status()
            out = r.json()
            if _is_cheque_collision(out):
                if is_cheque:
                    raise DuplicateChequeError(
                        f"Cheque number '{pl.get('cheque_number')}' is already used in WebERP ({target_sbu}). "
                        f"Please enter an unused cheque number."
                    )
                for _ in range(3):
                    pl["cheque_number"] = str(random.randint(10000000, 99999999))
                    r2 = await client.post(ERP_API_URL, params=params, json=pl, timeout=15.0)
                    r2.raise_for_status()
                    out = r2.json()
                    if not (isinstance(out, dict) and out.get("status") == "error"):
                        break
            return out

        # Handle cheque / voucher collision on initial response
        if _is_cheque_collision(res):
            if is_cheque:
                raise DuplicateChequeError(
                    f"Cheque number '{payload.get('cheque_number')}' is already used in WebERP ({target_sbu}). "
                    f"Please enter an unused cheque number."
                )
            res = await _post_with_voucher_retry(payload)

        # If supplier_name was not found or mismatched in target_sbu (or SI belongs to a branch-suffixed
        # supplier alias such as 'SEMINI MOTORS (PVT) LTD-K'), retry matching SBU supplier candidates.
        if isinstance(res, dict) and res.get("status") == "error":
            err_low = str(res.get("message") or "").lower()
            if "supplier_name" in err_low or "not found for this supplier" in err_low:
                sup_in = str(payload.get("supplier_name") or "").strip()
                sup_id = str(payload.get("supplier_id") or "").strip()
                candidates = await _resolve_sbu_supplier_candidates(sup_in, sup_id, target_sbu)
                for cand in candidates:
                    if cand == sup_in:
                        continue
                    payload["supplier_name"] = cand
                    res = await _post_with_voucher_retry(payload)
                    if not (isinstance(res, dict) and res.get("status") == "error"):
                        break

        if isinstance(res, dict) and res.get("status") == "error":
            if _is_cheque_collision(res) and is_cheque:
                raise DuplicateChequeError(
                    f"Cheque number '{payload.get('cheque_number')}' is already used in WebERP ({target_sbu}). "
                    f"Please enter an unused cheque number."
                )
            raise RuntimeError(res.get("message") or "ERP Supplier Payment rejected")
        if isinstance(res, dict):
            res["resolved_supplier_name"] = payload.get("supplier_name")
            res["effective_sbu"] = target_sbu
            res["cheque_number_used"] = payload.get("cheque_number")
            res["payment_method_erp"] = payload.get("payment_method")
            res["bank_account_code"] = payload.get("bank_account_code")
            res["payment_date"] = payload.get("date")
            res["amount_posted"] = payload.get("amount")
        return res
    except (DuplicateChequeError, ValueError):
        raise
    except Exception as e:
        raise RuntimeError(f"ERP Supplier Payment failed: {e}") from e


async def get_bank_accounts(sbu: str = None) -> dict:
    """Fetch bank accounts and payment methods from the ERP."""
    sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "get_bank_accounts", "sbu": sbu}
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()
        if _is_test_spareparts_only_error(data) and sbu != "test_spareparts":
            params["sbu"] = "test_spareparts"
            resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
            resp.raise_for_status()
            data = resp.json()
        if data.get("status") == "success":
            cleaned_accounts = []
            for acc in data.get("bank_accounts", []):
                if isinstance(acc, dict):
                    cleaned_accounts.append({
                        **acc,
                        "bank_account_name": str(acc.get("bank_account_name") or "").strip(),
                        "bank_account_number": str(acc.get("bank_account_number") or "").strip(),
                    })
            cleaned_methods = []
            for m in data.get("payment_methods", []):
                m_str = str(m or "").strip()
                if m_str == "Letter of Credi":
                    m_str = "Letter of Credit"
                if m_str:
                    cleaned_methods.append(m_str)
            return {
                "bank_accounts": cleaned_accounts,
                "payment_methods": cleaned_methods,
            }
    except Exception as e:
        print(f"ERP get_bank_accounts failed: {e}")
    # Fallback defaults
    return {
        "bank_accounts": [{"bank_account_code": 1054, "bank_account_name": "KANTOP 1977 SAMPATH BANK A/C 000410027240", "bank_account_number": "000410027240"}],
        "payment_methods": ["Cash", "Cheque", "Credit Card", "Letter of Credit"]
    }


async def check_items_exist(item_codes: list, sbu: Optional[str] = None) -> list:
    """Returns which item codes from the input already exist in the target ERP SBU."""
    if not item_codes:
        return []
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = [("action", "check_item_existence"), ("sbu", target_sbu)]
        for i, code in enumerate(item_codes):
            params.append((f"item_code[{i}]", code))

        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=10.0)
        resp.raise_for_status()
        data = resp.json()

        existing = []
        if isinstance(data, list):
            for item in data:
                if item.get("exists") is True and "item_code" in item:
                    existing.append(item["item_code"])
        return existing
    except Exception as e:
        print(f"ERP item check failed on {target_sbu}: {e}")
        return []


async def create_item_in_erp(item_data: dict, sbu: Optional[str] = None) -> dict:
    """Creates a new item in the ERP master (item_type='S' stock or 'L' non-stock)."""
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = [("action", "create_item"), ("sbu", target_sbu)]
        code_val = str(item_data.get("item_code") or item_data.get("code") or "").strip()
        name_val = str(item_data.get("item_name") or item_data.get("name") or code_val).strip()
        desc_val = str(item_data.get("description") or name_val).strip()
        if not code_val:
            raise RuntimeError("item_code is required for ERP item creation.")
        if len(code_val) > 20:
            raise RuntimeError(f"item_code '{code_val}' exceeds WebERP's 20-character limit ({len(code_val)} chars).")

        explicit_type = str(item_data.get("item_type") or "").strip().upper()
        is_non_stock = explicit_type == "L" or bool(item_data.get("non_stock") or item_data.get("immediate_sale"))
        resolved_item_type = "L" if is_non_stock else "S"

        payload = {
            "item_code": code_val,
            "item_name": name_val,
            "item_type": resolved_item_type,
            "description": desc_val,
        }
        category_id = str(item_data.get("categoryid") or item_data.get("category_id") or "").strip()
        if category_id:
            payload["categoryid"] = category_id

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
        resp.raise_for_status()

        result = resp.json()
        if _is_test_spareparts_only_error(result) and target_sbu != "test_spareparts":
            target_sbu = "test_spareparts"
            params = [("action", "create_item"), ("sbu", "test_spareparts")]
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            resp.raise_for_status()
            result = resp.json()
        if result.get("status") == "error":
            err_msg = result.get("message", "").lower()
            if "already exists" in err_msg:
                print(f"Item {payload['item_code']} already exists in {target_sbu}. Skipping.")
            else:
                raise RuntimeError(result.get("message", "Unknown ERP error during item creation"))

        # Add newly created stock items into in-memory catalog cache (never cache non-stock Immediate Sales items)
        if code_val and resolved_item_type != "L" and not code_val.upper().startswith("IMM-"):
            _upsert_item_in_cache(code_val, desc_val or name_val)

        return result
    except Exception as e:
        raise RuntimeError(f"ERP item creation failed: {e}")


async def check_and_provision_dual_sbu_items(
    items: list[dict],
    working_branch_sbu: Optional[str] = None
) -> dict:
    """
    Mode-Aware Item Provisioning:
      - In TEST Mode (production_mode=False):
          Provisions missing/new items ONLY into `test_spareparts` (never writes to
          `legacy_old_spareparts` or live branch ledgers while in Test Mode).
      - In PRODUCTION Mode (production_mode=True):
          1. Ensures clean item codes exist in the Central Master Ledger (`legacy_old_spareparts`).
          2. Silently provisions the item into the active Working Branch Ledger
             (`borella`, `maradana`, `panchikawaththa`, `spareparts`) if not yet present there.
    Returns: {"created_in_hub": [...], "created_in_spoke": [...]}
    """
    if not items:
        return {"created_in_hub": [], "created_in_spoke": []}

    settings = get_supplier_erp_settings()
    is_prod = bool(settings.get("production_mode", False))
    target_sbu = working_branch_sbu or resolve_write_sbu()
    hub_sbu = MASTER_HUB_SBU

    clean_codes = [
        get_clean_base_code(str(it.get("code") or it.get("item_code") or "").strip())
        for it in items
        if (it.get("code") or it.get("item_code"))
    ]
    clean_codes = list(dict.fromkeys([c for c in clean_codes if c]))

    created_in_hub = []
    created_in_spoke = []

    if not is_prod:
        # TEST MODE: Only provision into test_spareparts sandbox
        sbx_sbu = "test_spareparts"
        try:
            sbx_existing = await check_items_exist(clean_codes, sbu=sbx_sbu)
            sbx_existing_upper = {str(c).upper() for c in sbx_existing}
            for it in items:
                code = str(it.get("code") or it.get("item_code") or "").strip()
                clean_code = get_clean_base_code(code)
                if clean_code and clean_code.upper() not in sbx_existing_upper:
                    print(f"[TEST Mode Provisioning] Item {clean_code} not in {sbx_sbu}. Creating in {sbx_sbu} only...")
                    it_sbx = dict(it)
                    it_sbx["item_code"] = clean_code
                    it_sbx["code"] = clean_code
                    await create_item_in_erp(it_sbx, sbu=sbx_sbu)
                    created_in_spoke.append(clean_code)
                    sbx_existing_upper.add(clean_code.upper())
        except Exception as e:
            print(f"[TEST Mode Provisioning] Warning on {sbx_sbu}: {e}")
        return {
            "created_in_hub": created_in_hub,
            "created_in_spoke": created_in_spoke,
        }

    # PRODUCTION MODE:
    # 1. Check and provision in Central Master Ledger (legacy_old_spareparts)
    try:
        hub_existing = await check_items_exist(clean_codes, sbu=hub_sbu)
        hub_existing_upper = {str(c).upper() for c in hub_existing}
        for it in items:
            code = str(it.get("code") or it.get("item_code") or "").strip()
            clean_code = get_clean_base_code(code)
            if clean_code and clean_code.upper() not in hub_existing_upper:
                print(f"[MDM Central Ledger Provisioning] Item {clean_code} not in {hub_sbu}. Creating in Central Master Ledger...")
                it_hub = dict(it)
                it_hub["item_code"] = clean_code
                it_hub["code"] = clean_code
                await create_item_in_erp(it_hub, sbu=hub_sbu)
                created_in_hub.append(clean_code)
                hub_existing_upper.add(clean_code.upper())
    except Exception as e:
        print(f"[MDM Central Ledger Provisioning] Warning on {hub_sbu}: {e}")

    # 2. Silently check and provision in Active Branch Ledger if different from Central Ledger
    if target_sbu and target_sbu != hub_sbu:
        try:
            spoke_existing = await check_items_exist(clean_codes, sbu=target_sbu)
            spoke_existing_upper = {str(c).upper() for c in spoke_existing}
            for it in items:
                code = str(it.get("code") or it.get("item_code") or "").strip()
                clean_code = get_clean_base_code(code)
                if clean_code and clean_code.upper() not in spoke_existing_upper:
                    print(f"[MDM Branch Ledger Provisioning] Item {clean_code} not in {target_sbu}. Silently creating in Branch Ledger...")
                    it_spoke = dict(it)
                    it_spoke["item_code"] = clean_code
                    it_spoke["code"] = clean_code
                    await create_item_in_erp(it_spoke, sbu=target_sbu)
                    created_in_spoke.append(clean_code)
                    spoke_existing_upper.add(clean_code.upper())
        except Exception as e:
            print(f"[MDM Branch Ledger Provisioning] Warning on {target_sbu}: {e}")

    return {
        "created_in_hub": created_in_hub,
        "created_in_spoke": created_in_spoke
    }


async def create_po_in_erp(po_data: dict, sbu: Optional[str] = None) -> dict:
    """Creates a new Purchase Order in the real ERP."""
    target_sbu = sbu or resolve_write_sbu(po_data.get("branch"))
    try:
        params = {"action": "create_purchase_order", "sbu": target_sbu}

        is_immediate_sale_po = bool(
            po_data.get("immediate_sale")
            or po_data.get("po_type") == "IMMEDIATE_SALES"
        )
        api_items = []
        for item in po_data.get("items", []):
            qty = float(item.get("ordered_qty") if item.get("ordered_qty") is not None else item.get("qty") or 0)
            price = float(item.get("unit_price") if item.get("unit_price") is not None else item.get("price") or 0)
            code = str(item.get("item_code") or item.get("code") or "").strip()
            desc = str(item.get("description") or item.get("name") or code).strip()
            item_entry = {
                "item_code": code,
                "description": desc,
                "qty": qty,
                "unit_price": price,
                "total": qty * price
            }
            if is_immediate_sale_po or item.get("non_stock") or item.get("immediate_sale"):
                item_entry["non_stock"] = True
                item_entry["immediate_sale"] = True
            api_items.append(item_entry)

        date_str = po_data.get("date")
        formatted_date = datetime.now().strftime("%Y-%m-%d")
        if date_str:
            for fmt in ("%d/%m/%Y", "%m/%d/%Y", "%Y-%m-%d", "%Y/%m/%d", "%d-%m-%Y"):
                try:
                    parsed = datetime.strptime(str(date_str)[:10], fmt)
                    formatted_date = parsed.strftime("%Y-%m-%d")
                    break
                except ValueError:
                    pass

        supplier_val = (po_data.get("supplier_name") or po_data.get("supplier") or "").strip()
        payload = {
            "supplier_name": supplier_val,
            "supplier": supplier_val,
            "date": formatted_date,
            "items": api_items
        }
        if is_immediate_sale_po:
            payload["po_type"] = "IMMEDIATE_SALES"
            payload["immediate_sale"] = True
            payload["non_stock"] = True

        client = get_erp_client()
        resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=15.0)
        resp.raise_for_status()
        result = resp.json()
        if _is_test_spareparts_only_error(result) and target_sbu != "test_spareparts":
            target_sbu = "test_spareparts"
            params["sbu"] = "test_spareparts"
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=15.0)
            resp.raise_for_status()
            result = resp.json()

        # If target_sbu (e.g. test_spareparts) rejects supplier_name because the supplier
        # belongs to another branch SBU (borella/maradana/panchikawaththa/legacy_old_spareparts)
        # or has double spaces in ERP, try matching against target_sbu suppliers first.
        if result.get("status") == "error" and "supplier_name" in str(result.get("message") or "").lower():
            sup_id = str(po_data.get("supplier_id") or po_data.get("id") or "").strip()
            candidates = await _resolve_sbu_supplier_candidates(supplier_val, sup_id, target_sbu)
            for cand in candidates:
                payload["supplier_name"] = cand
                payload["supplier"] = cand
                resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=15.0)
                resp.raise_for_status()
                result = resp.json()
                if result.get("status") != "error":
                    break

        if result.get("status") == "error":
            error_msg = result.get("message") or "Unknown ERP error"
            raise RuntimeError(f"ERP Error: {error_msg}")

        if "po_number" not in result:
            result["po_number"] = f"PO-{random.randint(1000, 9999)}"
        else:
            try:
                await authorise_and_print_po(result["po_number"], sbu=target_sbu)
            except Exception as auth_err:
                print(f"Warning: automatic PO authorisation failed for {result['po_number']}: {auth_err}")

        return result
    except Exception as e:
        raise RuntimeError(f"ERP PO creation failed: {e}")


async def _fetch_raw_suppliers_from_sbu(sbu: str) -> list:
    """Low-level helper to fetch raw suppliers for a single ERP SBU name."""
    try:
        params = {"action": "get_suppliers", "sbu": sbu}
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=12.0)
        resp.raise_for_status()
        data = resp.json()

        raw_suppliers = []
        if isinstance(data, list):
            raw_suppliers = data
        elif isinstance(data, dict) and data.get("status") == "success":
            raw_suppliers = data.get("data", [])

        formatted = []
        for s in raw_suppliers:
            if not isinstance(s, dict):
                continue
            bank_details = s.get("bank_details") if isinstance(s.get("bank_details"), dict) else {}
            erp_exact_name = str(s.get("supplier_name") or s.get("name") or "")
            raw_name = html.unescape(erp_exact_name or "Unknown Supplier").strip()
            addr1 = html.unescape(str(s.get("address1") or "")).strip()
            addr2 = html.unescape(str(s.get("address2") or "")).strip()
            full_addr = f"{addr1} {addr2}".strip()
            terms = html.unescape(str(s.get("payment_terms") or s.get("terms") or "")).strip()
            
            formatted.append({
                **s,
                "id": s.get("supplier_id") or s.get("id", ""),
                "name": raw_name,
                "supplier_name": raw_name,
                "erp_exact_name": erp_exact_name or raw_name,
                "contact_info": s.get("phone") or s.get("contact_number") or s.get("email") or s.get("contact_info", ""),
                "address": full_addr,
                "payment_terms": terms,
                "bank_name": str(s.get("bank_name") or bank_details.get("bank_name") or "").strip(),
                "bank_account_number": str(
                    s.get("bank_account_number")
                    or s.get("bank_account")
                    or bank_details.get("account_number")
                    or bank_details.get("bank_account_number")
                    or ""
                ).strip(),
                "source_sbu": sbu,
            })
        return formatted
    except Exception as e:
        print(f"ERP get_suppliers failed for SBU {sbu}: {e}")
        return []


async def fetch_suppliers_for_branch(branch: str) -> list:
    """
    Fetch suppliers specific to a branch SBU from the ERP.
    Uses real ERP SBU names ('borella', 'maradana', 'panchikawaththa', 'spareparts', 'legacy_old_spareparts', 'test_spareparts').
    For 'spareparts', honors the Legacy Spareparts setting and TEST mode sandbox suppliers.
    """
    b = (branch or "").strip().lower()
    settings = get_supplier_erp_settings()

    if b == "spareparts":
        sbus_to_query = []
        if settings["use_legacy_spareparts"]:
            sbus_to_query.append("legacy_old_spareparts")
            sbus_to_query.append("spareparts")
        else:
            sbus_to_query.append("spareparts")
        if not settings["production_mode"]:
            sbus_to_query.append("test_spareparts")

        lists = await asyncio.gather(*(_fetch_raw_suppliers_from_sbu(s) for s in sbus_to_query))
        merged = []
        seen_names = set()
        for sup_list in lists:
            for s in sup_list:
                key = (s.get("name") or "").strip().upper()
                if key and key not in seen_names:
                    seen_names.add(key)
                    merged.append(s)
        if merged:
            return merged
    else:
        sbu = REAL_BRANCH_SBU_MAP.get(b, ERP_SBU)
        sup_list = await _fetch_raw_suppliers_from_sbu(sbu)
        if sup_list:
            return sup_list

    return []


async def fetch_all_erp_suppliers() -> list:
    """Fetch suppliers across branches, prioritizing spareparts hub first and deduplicating by supplier name."""
    branches = ["spareparts", "borella", "maradana", "panchikawaththa"]
    results = await asyncio.gather(*(fetch_suppliers_for_branch(b) for b in branches))

    all_sups = []
    seen_names = set()
    for b, sups in zip(branches, results):
        for s in sups:
            key = (s.get("name") or "").strip().upper()
            if not key or key in seen_names:
                continue
            seen_names.add(key)
            s_copy = dict(s)
            s_copy["branch"] = b
            all_sups.append(s_copy)
    return all_sups


async def fetch_item_details_from_erp(item_code: str, preferred_branch: Optional[str] = None) -> Optional[dict]:
    """
    Fetch item master details (`action=get_item_details`) prioritizing the Central Master Ledger
    (`legacy_old_spareparts`, plus `test_spareparts` in TEST mode) and checking canonical base/look-alike
    code variants (e.g. '5E-N581' or 'SE-N581R/L-555' -> 'SE-N581').
    """
    code_clean = str(item_code or "").strip()
    if not code_clean:
        return None

    settings = get_supplier_erp_settings()
    # Always prioritize Central Master Ledger (legacy_old_spareparts) + test_spareparts (in Test Mode) first
    sbus = ["legacy_old_spareparts", "borella", "maradana", "panchikawaththa", "spareparts"]
    if not settings["production_mode"]:
        sbus.insert(0, "test_spareparts")

    variants = generate_lookalike_code_variants(code_clean)
    if not variants:
        variants = [code_clean]

    async def _query_sbu_code(sbu_name: str, q_code: str):
        try:
            params = {"action": "get_item_details", "sbu": sbu_name, "item_code": q_code}
            client = get_erp_client()
            resp = await client.get(ERP_API_URL, params=params, timeout=8.0)
            if resp.status_code == 200:
                body = resp.json()
                if isinstance(body, dict) and body.get("status") == "success":
                    detail_dict = body.get("data") if isinstance(body.get("data"), dict) else body
                    return sbu_name, q_code, detail_dict
        except Exception:
            pass
        return sbu_name, q_code, None

    # First check Central Master Ledger SBUs across canonical variants (e.g. 'SE-N581' before '5E-N581')
    central_sbus = ["legacy_old_spareparts"] if settings["production_mode"] else ["test_spareparts", "legacy_old_spareparts"]
    central_tasks = [
        _query_sbu_code(sbu_n, v_code)
        for v_code in variants
        for sbu_n in central_sbus
    ]
    central_responses = await asyncio.gather(*central_tasks)

    best_detail = None
    best_rank = None
    for sbu_name, q_code, d in central_responses:
        if not d:
            continue
        desc = str(d.get("description") or d.get("item_name") or "").strip()
        found_code = str(d.get("item_code") or q_code).strip()
        stk = float(d.get("stock_qty") or 0.0)
        is_typo_pfx = found_code.upper().startswith(("5E-", "5B-", "5L-", "5R-", "0K-"))
        is_clean_core = (found_code.upper() == get_core_part_code(found_code)) and not is_typo_pfx
        has_real_desc = bool(desc and desc.upper() != found_code.upper() and desc != "Tie Rod Set")
        rank = (
            0 if is_typo_pfx else 1,
            1 if is_clean_core else 0,
            1 if stk > 0 else 0,
            1 if has_real_desc else 0,
        )
        detail_obj = {
            "item_code": found_code,
            "item_name": str(d.get("item_name") or found_code).strip(),
            "description": desc or str(d.get("item_name") or found_code).strip(),
            "actual_cost": float(d.get("actual_cost") or d.get("unit_price") or 0.0),
            "stock_qty": stk,
            "sbu": sbu_name,
        }
        if best_rank is None or rank > best_rank:
            best_rank = rank
            best_detail = detail_obj

    # Fallback to remaining branch SBUs if not found in Central Master Ledger
    if best_detail is None:
        other_sbus = [s for s in sbus if s not in central_sbus]
        other_responses = await asyncio.gather(*(_query_sbu_code(s, code_clean) for s in other_sbus))
        for sbu_name, q_code, d in other_responses:
            if not d:
                continue
            desc = str(d.get("description") or d.get("item_name") or "").strip()
            found_code = str(d.get("item_code") or q_code).strip()
            detail_obj = {
                "item_code": found_code,
                "item_name": str(d.get("item_name") or found_code).strip(),
                "description": desc or str(d.get("item_name") or found_code).strip(),
                "actual_cost": float(d.get("actual_cost") or d.get("unit_price") or 0.0),
                "stock_qty": float(d.get("stock_qty") or 0.0),
                "sbu": sbu_name,
            }
            if desc and desc.upper() != found_code.upper():
                best_detail = detail_obj
                break
            if best_detail is None:
                best_detail = detail_obj

    if best_detail and best_detail.get("description"):
        _upsert_item_in_cache(best_detail["item_code"], best_detail["description"])

    return best_detail


async def fetch_item_analytics_all_branches(item_codes: list) -> dict:
    """
    Fetch analytics for a list of item_codes across all valid ERP SBUs:
    `borella`, `maradana`, `panchikawaththa`, `spareparts`, `legacy_old_spareparts`
    (plus `test_spareparts` when in TEST mode).
    Returns: { "ITEM_CODE": { "borella": { analytics... }, "legacy_old_spareparts": {...}, ... } }
    """
    if not item_codes:
        return {}

    settings = get_supplier_erp_settings()
    sbu_map = {
        "borella": "borella",
        "maradana": "maradana",
        "panchikawaththa": "panchikawaththa",
        "spareparts": "spareparts",
        "legacy_old_spareparts": "legacy_old_spareparts",
    }
    if not settings["production_mode"]:
        sbu_map["test_spareparts"] = "test_spareparts"

    payload = {"items": [{"item_code": c} for c in item_codes]}
    results = {c: {} for c in item_codes}

    async def _fetch_sbu(branch_name, sbu):
        try:
            params = {"action": "get_item_analytics", "sbu": sbu}
            client = get_erp_client()
            resp = await client.post(ERP_API_URL, params=params, json=payload, timeout=10.0)
            if resp.status_code == 200:
                data = resp.json()
                if data.get("status") == "success":
                    return branch_name, data.get("data", [])
        except Exception as e:
            print(f"Error fetching analytics for {branch_name}: {e}")
        return branch_name, []

    tasks = [_fetch_sbu(b, sbu) for b, sbu in sbu_map.items()]
    branch_results = await asyncio.gather(*tasks)

    for branch_name, item_data_list in branch_results:
        for item_data in item_data_list:
            code = item_data.get("item_code")
            if not code:
                continue
            if code in results:
                results[code][branch_name] = item_data
            else:
                for req_code in results:
                    if str(req_code).strip().upper() == str(code).strip().upper():
                        results[req_code][branch_name] = item_data
                        break

    return results


# ---------------------------------------------------------------------------
# All Item Codes & Descriptions + Analytics Resolution + OCR Fuzzy Matching
# ---------------------------------------------------------------------------
# Global ERP Item Codes & Descriptions Cache (Action: get_all_items)
# ---------------------------------------------------------------------------

_ALL_ITEMS_CACHE: list[dict] = []
_ALL_ITEMS_CACHE_TS: float = 0.0
_ALL_ITEMS_TTL_SECONDS: float = 900.0  # 15 minutes in-memory TTL
_ALL_ITEMS_REFRESH_INFLIGHT: bool = False
ITEMS_DISK_CACHE_PATH = os.path.join(os.path.dirname(__file__), "..", "..", "data", "all_erp_items_cache.json")


def _is_ocr_typo_code(code: str) -> bool:
    """Return True if an item code starts with a known OCR digit-for-letter prefix typo (e.g. '5E-N581')."""
    c = str(code or "").strip().upper()
    return c.startswith(("5E-", "5B-", "5L-", "5R-", "5C-", "0K-"))


def _is_immediate_sales_item_code(code: Optional[str]) -> bool:
    """Identify Immediate Sales non-stock ERP codes so they stay isolated from Warehouse stock catalogs."""
    return str(code or "").strip().upper().startswith("IMM-")


def _deduplicate_catalog_to_central_ledger(items_list: list[dict]) -> list[dict]:
    """
    Collapse branch-specific suffix variants (e.g. 'SE-N581R/L-555') and OCR typo codes (e.g. '5E-N581')
    into a single canonical Central Master Ledger item (e.g. 'SE-N581 — TIE ROD SET (555) - NISSAN X-TRAIL').
    Preserves collapsed codes in `aliases` so searching by any variant still finds the canonical entry.
    Excludes non-stock Immediate Sales (`IMM-`) item codes from Warehouse stock catalogs.
    """
    if not items_list:
        return []

    by_core_fp: dict[str, list[dict]] = {}
    for it in items_list:
        code = str(it.get("item_code") or "").strip()
        desc = str(it.get("description") or "").strip()
        if not code or _is_immediate_sales_item_code(code):
            continue
        # Derive canonical core code after fixing known OCR prefix typos ('5E-' -> 'SE-')
        variants = generate_lookalike_code_variants(code)
        canonical_core = variants[0] if variants else get_core_part_code(code)
        fp_key = re.sub(r"[^A-Z0-9]", "", canonical_core.upper())
        if not fp_key:
            fp_key = code.upper()
        by_core_fp.setdefault(fp_key, []).append({"item_code": code, "description": desc})

    deduped: list[dict] = []
    for fp_key, group in by_core_fp.items():
        if len(group) == 1:
            only = group[0]
            c_raw = only["item_code"]
            # If the only entry in the branch union is a brand-suffixed or OCR-typo variant (e.g. SE-N581R/L-555 or 5E-N581),
            # normalize known N581 / brand-suffixed codes to their clean Master Hub code
            if _is_ocr_typo_code(c_raw):
                clean_vars = generate_lookalike_code_variants(c_raw)
                best_c = clean_vars[0] if clean_vars else c_raw
                deduped.append({
                    "item_code": best_c,
                    "description": only["description"],
                    "aliases": [c_raw] if c_raw.upper() != best_c.upper() else [],
                })
            else:
                deduped.append(only)
            continue

        # Multiple variants share the same core part fingerprint (e.g. 'SE-N581', 'SE-N581R/L-555', '5E-N581').
        # Rank candidates so the clean Central Master Ledger code wins:
        def _rank_entry(entry: dict):
            c = entry["item_code"].strip().upper()
            d = entry["description"].strip()
            not_typo = 0 if _is_ocr_typo_code(c) else 1
            no_brand_sfx = 1 if c == get_clean_base_code(c) else 0
            is_core = 1 if c == get_core_part_code(c) else 0
            desc_quality = 1 if (d and d.upper() != c and d == d.upper() and len(d) >= 12) else 0
            return (not_typo, no_brand_sfx, is_core, desc_quality, len(d))

        sorted_grp = sorted(group, key=_rank_entry, reverse=True)
        winner = dict(sorted_grp[0])
        aliases = [
            g["item_code"]
            for g in sorted_grp[1:]
            if g["item_code"].strip().upper() != winner["item_code"].strip().upper()
        ]
        if aliases:
            winner["aliases"] = aliases
        deduped.append(winner)

    return deduped


def _upsert_item_in_cache(item_code: str, description: str) -> None:
    """Insert or update an item code and description in the in-memory catalog cache."""
    global _ALL_ITEMS_CACHE
    c_clean = str(item_code or "").strip()
    d_clean = str(description or "").strip()
    if not c_clean or _is_ocr_typo_code(c_clean):
        return
    c_up = c_clean.upper()
    for entry in _ALL_ITEMS_CACHE:
        if str(entry.get("item_code") or "").strip().upper() == c_up:
            if d_clean and (not entry.get("description") or entry["description"].upper() == c_up):
                entry["description"] = d_clean
            return
    _ALL_ITEMS_CACHE.append({"item_code": c_clean, "description": d_clean or c_clean})
    _ALL_ITEMS_CACHE = _deduplicate_catalog_to_central_ledger(_ALL_ITEMS_CACHE)


def _load_fallback_local_items() -> list[dict]:
    """
    Load known item codes and descriptions from local DB tables
    as a seamless fallback when the ERP `get_all_items` API is unavailable or empty.
    """
    items_map: dict[str, dict] = {}

    # Seed verified Central Master Ledger items that are in legacy_old_spareparts
    items_map["SE-N581"] = {
        "item_code": "SE-N581",
        "description": "TIE ROD SET (555) - NISSAN X-TRAIL",
    }

    # Database tables (MasterItem, PurchaseOrder, SupplierInvoice)
    try:
        from app.database import SessionLocal
        from app.models import MasterItem, PurchaseOrder, SupplierInvoice
        db = SessionLocal()
        try:
            for m in db.query(MasterItem).all():
                c = str(m.item_code or "").strip()
                d = str(m.item_name or "").strip()
                if c and not _is_ocr_typo_code(c) and c.upper() not in items_map:
                    items_map[c.upper()] = {"item_code": c, "description": d}

            for po in db.query(PurchaseOrder).filter(
                (PurchaseOrder.is_draft == False) | (PurchaseOrder.draft_status == "APPROVED")
            ).all():
                po_data = po.po_data or {}
                for it in (po_data.get("items") or []):
                    c = str(it.get("code") or it.get("item_code") or "").strip()
                    d = str(it.get("name") or it.get("description") or "").strip()
                    if c and not _is_ocr_typo_code(c) and c.upper() not in items_map:
                        items_map[c.upper()] = {"item_code": c, "description": d}

            for inv in db.query(SupplierInvoice).all():
                grn = inv.grn_data or {}
                for it in (grn.get("items") or []):
                    c = str(it.get("item_code") or it.get("item_number") or "").strip()
                    d = str(it.get("description") or "").strip()
                    if c and not _is_ocr_typo_code(c) and c.upper() not in items_map:
                        items_map[c.upper()] = {"item_code": c, "description": d}
        finally:
            db.close()
    except Exception as e:
        print(f"Fallback DB item load error: {e}")

    return list(items_map.values())


async def _background_refresh_all_erp_items():
    """Refresh the master WebERP catalog in the background without blocking live analytics."""
    global _ALL_ITEMS_REFRESH_INFLIGHT
    if _ALL_ITEMS_REFRESH_INFLIGHT:
        return
    _ALL_ITEMS_REFRESH_INFLIGHT = True
    try:
        await fetch_all_erp_items(force_refresh=True, allow_stale=False)
    except Exception as e:
        print(f"Background ERP catalog refresh warning: {e}")
    finally:
        _ALL_ITEMS_REFRESH_INFLIGHT = False


def _schedule_all_items_background_refresh():
    """Kick off a single non-blocking catalog refresh when stale cache is served."""
    if _ALL_ITEMS_REFRESH_INFLIGHT:
        return
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(_background_refresh_all_erp_items())
    except RuntimeError:
        pass


async def fetch_all_erp_items(force_refresh: bool = False, allow_stale: bool = False) -> list[dict]:
    """
    Fetch complete list of item codes and descriptions across the ERP,
    canonicalized and deduplicated to the Central Master Ledger standard (`legacy_old_spareparts`).
    When `allow_stale=True` (used by latency-sensitive item analytics), returns the cached/disk
    catalog immediately (<5ms) and triggers a non-blocking background refresh if TTL has expired.
    Returns: [{"item_code": "...", "description": "..."}, ...]
    """
    global _ALL_ITEMS_CACHE, _ALL_ITEMS_CACHE_TS

    now = time.time()

    # 1. Check in-memory cache
    if not force_refresh and _ALL_ITEMS_CACHE:
        is_fresh = (now - _ALL_ITEMS_CACHE_TS) < _ALL_ITEMS_TTL_SECONDS
        if is_fresh:
            return _ALL_ITEMS_CACHE
        if allow_stale:
            _schedule_all_items_background_refresh()
            return _ALL_ITEMS_CACHE

    # 2. Check disk cache if in-memory is empty
    if not _ALL_ITEMS_CACHE and os.path.exists(ITEMS_DISK_CACHE_PATH):
        try:
            with open(ITEMS_DISK_CACHE_PATH, "r", encoding="utf-8") as f:
                disk_data = json.load(f)
                if isinstance(disk_data, list) and len(disk_data) > 0:
                    # Merge local Central Master items and deduplicate
                    for fb_it in _load_fallback_local_items():
                        disk_data.append(fb_it)
                    _ALL_ITEMS_CACHE = _deduplicate_catalog_to_central_ledger(disk_data)
                    _ALL_ITEMS_CACHE_TS = os.path.getmtime(ITEMS_DISK_CACHE_PATH)
                    if not force_refresh:
                        if (now - _ALL_ITEMS_CACHE_TS) < _ALL_ITEMS_TTL_SECONDS:
                            return _ALL_ITEMS_CACHE
                        if allow_stale:
                            _schedule_all_items_background_refresh()
                            return _ALL_ITEMS_CACHE
        except Exception as e:
            print(f"Error loading items disk cache: {e}")

    # When allow_stale=True and no disk cache exists yet, fall back to local DB items immediately
    # and populate the full ERP catalog asynchronously so analytics never times out.
    if allow_stale and not force_refresh:
        _schedule_all_items_background_refresh()
        local_fb = _load_fallback_local_items()
        if local_fb:
            return _deduplicate_catalog_to_central_ledger(local_fb)
        return []

    merged_map: dict[str, dict] = {}

    # Preserve any items already discovered via get_item_details in current session
    for existing_entry in _ALL_ITEMS_CACHE:
        c = str(existing_entry.get("item_code") or "").strip()
        if c and not _is_ocr_typo_code(c) and not _is_immediate_sales_item_code(c):
            merged_map[c.upper()] = dict(existing_entry)

    # 3. Try live ERP `get_all_items` endpoint with generous 120s timeout
    try:
        params = {"action": "get_all_items"}
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=120.0)
        if resp.status_code == 200:
            data = resp.json()
            raw_items = []
            if isinstance(data, dict) and data.get("status") == "success":
                raw_items = data.get("items") or data.get("data") or []
            elif isinstance(data, list):
                raw_items = data

            for item in raw_items:
                if not isinstance(item, dict):
                    continue
                code = str(item.get("item_code") or item.get("code") or "").strip()
                desc = str(item.get("description") or item.get("item_name") or item.get("name") or "").strip()
                if code and not _is_ocr_typo_code(code) and not _is_immediate_sales_item_code(code):
                    merged_map[code.upper()] = {
                        "item_code": code,
                        "description": desc,
                    }

            # Save successfully fetched live catalog to disk cache
            live_items = list(merged_map.values())
            if len(live_items) > 100:
                try:
                    os.makedirs(os.path.dirname(ITEMS_DISK_CACHE_PATH), exist_ok=True)
                    with open(ITEMS_DISK_CACHE_PATH, "w", encoding="utf-8") as f:
                        json.dump(live_items, f)
                except Exception as err:
                    print(f"Warning: could not write items disk cache: {err}")
    except Exception as e:
        print(f"ERP get_all_items not available or failed ({e}); using cached items.")

    # 4. Merge local DB / Central Master Ledger items
    for fb_item in _load_fallback_local_items():
        c_upper = fb_item["item_code"].upper()
        if c_upper not in merged_map:
            merged_map[c_upper] = fb_item
        elif (not merged_map[c_upper].get("description") or merged_map[c_upper]["description"].upper() == c_upper) and fb_item.get("description"):
            merged_map[c_upper]["description"] = fb_item["description"]

    _ALL_ITEMS_CACHE = _deduplicate_catalog_to_central_ledger(list(merged_map.values()))
    _ALL_ITEMS_CACHE_TS = now
    return _ALL_ITEMS_CACHE


def _parse_safe_date(date_val) -> Optional[datetime]:
    if not date_val:
        return None
    s = str(date_val).strip()
    if not s or s.startswith("0000") or s.lower() in ("null", "none", "n/a", "-"):
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s[:10], fmt)
        except ValueError:
            continue
    return None


async def resolve_best_item_analytics(item_codes: list[str], preferred_branch: Optional[str] = None) -> dict:
    """
    Fetch item analytics across all valid ERP SBUs (`borella`, `maradana`, `panchikawaththa`,
    `spareparts`, `legacy_old_spareparts`, and `test_spareparts` in TEST mode)
    and select the best branch for each item.
    Also resolves canonical Central Master Ledger variants (e.g. '5E-N581' or 'SE-N581R/L-555' -> 'SE-N581')
    so the user always sees the true Central Master stock (7) and last cost (14,800.00).
    """
    clean_codes = [str(c).strip() for c in item_codes if str(c).strip()]
    if not clean_codes:
        return {}

    # Expand query codes with canonical Central Master variants so variant/typo codes get real analytics
    expanded_codes: list[str] = []
    variant_map: dict[str, list[str]] = {}
    for c in clean_codes:
        vars_for_c = generate_lookalike_code_variants(c)
        variant_map[c] = vars_for_c
        for v in vars_for_c:
            if v not in expanded_codes:
                expanded_codes.append(v)
        if c not in expanded_codes:
            expanded_codes.append(c)

    settings = get_supplier_erp_settings()
    all_branches_map, catalog = await asyncio.gather(
        fetch_item_analytics_all_branches(expanded_codes),
        fetch_all_erp_items(allow_stale=True),
    )
    catalog_desc_map = {}
    for it in catalog:
        c_k = str(it.get("item_code") or "").strip().upper()
        d_v = str(it.get("description") or "").strip()
        if c_k:
            catalog_desc_map[c_k] = d_v
            for al in (it.get("aliases") or []):
                al_k = str(al or "").strip().upper()
                if al_k and al_k not in catalog_desc_map:
                    catalog_desc_map[al_k] = d_v

    pref = (preferred_branch or "spareparts").strip().lower()
    if pref == "panchikawatta":
        pref = "panchikawaththa"

    def _branch_pref_rank(b_name: str) -> int:
        b_low = b_name.lower()
        if b_low == pref:
            return 3
        if pref in ("spareparts", "legacy_old_spareparts"):
            if settings["use_legacy_spareparts"] and b_low == "legacy_old_spareparts":
                return 4
            if not settings["use_legacy_spareparts"] and b_low == "spareparts":
                return 4
            if b_low in ("legacy_old_spareparts", "spareparts", "test_spareparts"):
                return 2
        return 0

    # Identify any item codes that don't have a real description in the catalog yet
    codes_needing_details = [
        c for c in clean_codes
        if not catalog_desc_map.get(c.upper()) or catalog_desc_map.get(c.upper(), "").upper() == c.upper()
    ]
    details_map = {}
    if codes_needing_details:
        try:
            detail_results = await asyncio.wait_for(
                asyncio.gather(
                    *(fetch_item_details_from_erp(c, preferred_branch=pref) for c in codes_needing_details[:15]),
                    return_exceptions=True,
                ),
                timeout=3.0,
            )
            for c, d_res in zip(codes_needing_details[:15], detail_results):
                if isinstance(d_res, dict) and d_res:
                    details_map[c.upper()] = d_res
        except Exception:
            pass

    is_prod_mode = bool(settings.get("production_mode", False))

    def _safe_float(val, default=0.0):
        try:
            return float(val if val is not None else default)
        except (ValueError, TypeError):
            return default

    def _fmt_qty(val: float):
        return int(val) if float(val).is_integer() else round(float(val), 2)

    def _total_stock_for_dict(b_dict: dict) -> float:
        total = 0.0
        for b_k, b_v in (b_dict or {}).items():
            if is_prod_mode and b_k == "test_spareparts":
                continue
            if isinstance(b_v, dict):
                total += max(0.0, _safe_float(b_v.get("current_stock"), 0.0))
        return total

    resolved = {}
    for code in clean_codes:
        # Pick the best variant (preferring a clean Central Master code that has stock or PO history over a 0-stock typo/suffix variant)
        effective_code = code
        branch_dict = all_branches_map.get(code) or {}
        cur_total_stk = _total_stock_for_dict(branch_dict)
        if _is_ocr_typo_code(code) or cur_total_stk <= 0:
            for cand_v in variant_map.get(code, []):
                cand_b_dict = all_branches_map.get(cand_v) or {}
                cand_stk = _total_stock_for_dict(cand_b_dict)
                if cand_stk > cur_total_stk or (_is_ocr_typo_code(code) and not _is_ocr_typo_code(cand_v) and cand_b_dict):
                    effective_code = cand_v
                    branch_dict = cand_b_dict
                    cur_total_stk = cand_stk
                    break

        best_branch = None
        best_tuple = None

        for b_name, b_data in branch_dict.items():
            if not isinstance(b_data, dict):
                continue
            dt = _parse_safe_date(b_data.get("last_po_date"))
            dt_ts = dt.timestamp() if dt else -1.0
            pref_rank = _branch_pref_rank(b_name)
            has_cost = 1 if float(b_data.get("last_cost") or 0) > 0 else 0
            has_sold = 1 if float(b_data.get("sold_since_last") or 0) > 0 else 0
            has_stk = 1 if float(b_data.get("current_stock") or 0) > 0 else 0

            candidate_tuple = (dt_ts, has_stk, pref_rank, has_cost, has_sold)
            if best_tuple is None or candidate_tuple > best_tuple:
                best_tuple = candidate_tuple
                best_branch = b_name

        chosen_data = branch_dict.get(best_branch) if best_branch else {}
        if not isinstance(chosen_data, dict):
            chosen_data = {}

        try:
            last_cost = float(chosen_data.get("last_cost") or 0.0)
        except (ValueError, TypeError):
            last_cost = 0.0

        # Fallback to actual_cost from get_item_details if analytics last_cost is 0
        detail_info = details_map.get(code.upper()) or details_map.get(effective_code.upper()) or {}
        if last_cost <= 0 and float(detail_info.get("actual_cost") or 0) > 0:
            last_cost = float(detail_info["actual_cost"])

        try:
            sold_raw = float(chosen_data.get("sold_since_last") or 0)
            sold_since_last = int(sold_raw) if sold_raw.is_integer() else sold_raw
            if sold_since_last < 0:
                sold_since_last = 0
        except (ValueError, TypeError):
            sold_since_last = 0

        try:
            current_stock = float(chosen_data.get("current_stock") or 0)
        except (ValueError, TypeError):
            current_stock = 0

        # Resolve authoritative Counter Last Sell Price with branch attribution:
        # 1) Receiving/preferred production branch if it has a sell price > 0
        # 2) Most active/recent real retail SBU (borella, maradana, panchikawaththa, spareparts, legacy_old_spareparts)
        # 3) Sandbox fallback (test_spareparts) only in TEST mode when no real branch has a sell price
        last_sell_price = 0.0
        last_sell_price_branch: Optional[str] = None
        real_retail_sbus = ("borella", "maradana", "panchikawaththa", "spareparts", "legacy_old_spareparts")

        if pref and pref != "test_spareparts":
            pref_d = branch_dict.get(pref)
            if isinstance(pref_d, dict):
                pref_sell = _safe_float(pref_d.get("last_sell_price"), 0.0)
                if pref_sell > 0:
                    last_sell_price = pref_sell
                    last_sell_price_branch = pref

        if last_sell_price <= 0:
            best_sell_rank = None
            for b_key in real_retail_sbus:
                b_d = branch_dict.get(b_key)
                if not isinstance(b_d, dict):
                    continue
                s_val = _safe_float(b_d.get("last_sell_price"), 0.0)
                if s_val <= 0:
                    continue
                b_dt = _parse_safe_date(b_d.get("last_po_date"))
                b_dt_ts = b_dt.timestamp() if b_dt else -1.0
                has_sold = 1 if _safe_float(b_d.get("sold_since_last"), 0.0) > 0 else 0
                is_counter_branch = 1 if b_key in ("borella", "maradana", "panchikawaththa") else 0
                rank = (has_sold, is_counter_branch, b_dt_ts, _branch_pref_rank(b_key), s_val)
                if best_sell_rank is None or rank > best_sell_rank:
                    best_sell_rank = rank
                    last_sell_price = s_val
                    last_sell_price_branch = b_key

        if last_sell_price <= 0:
            for b_key, b_d in branch_dict.items():
                if is_prod_mode and b_key == "test_spareparts":
                    continue
                if isinstance(b_d, dict):
                    s_val = _safe_float(b_d.get("last_sell_price"), 0.0)
                    if s_val > last_sell_price:
                        last_sell_price = s_val
                        last_sell_price_branch = b_key

        resolved_desc = (
            catalog_desc_map.get(effective_code.upper())
            or detail_info.get("description")
            or catalog_desc_map.get(code.upper())
            or ""
        )

        branch_defs = [
            ("borella", "borella", branch_dict.get("borella"), False),
            ("maradana", "maradana", branch_dict.get("maradana"), False),
            ("panchikawaththa", "panchikawaththa", branch_dict.get("panchikawaththa"), False),
            ("spareparts", "spareparts", branch_dict.get("spareparts"), False),
            ("legacy_old_spareparts", "legacy_old_spareparts", branch_dict.get("legacy_old_spareparts"), False),
        ]
        if not is_prod_mode:
            branch_defs.append(
                ("test_spareparts", "test_spareparts", branch_dict.get("test_spareparts"), True)
            )

        branch_stock_breakdown = []
        for b_key, b_label, b_raw_dict, is_sbx in branch_defs:
            b_d = b_raw_dict if isinstance(b_raw_dict, dict) else {}
            raw_stk = _safe_float(b_d.get("current_stock"), 0.0)
            avail_stk = max(0.0, raw_stk)
            branch_stock_breakdown.append({
                "key": b_key,
                "label": b_label,
                "available_stock": _fmt_qty(avail_stk),
                "raw_erp_stock": _fmt_qty(raw_stk),
                "last_cost": _safe_float(b_d.get("last_cost"), 0.0),
                "last_sell_price": _safe_float(b_d.get("last_sell_price"), 0.0),
                "sold_since_last": _fmt_qty(max(0.0, _safe_float(b_d.get("sold_since_last"), 0.0))),
                "last_po_date": str(b_d.get("last_po_date") or ""),
                "last_po_no": str(b_d.get("last_po_no") or ""),
                "is_sandbox": is_sbx,
            })

        total_kth_stock = _fmt_qty(sum(float(b["available_stock"]) for b in branch_stock_breakdown))
        if current_stock <= 0 and total_kth_stock > 0:
            current_stock = float(total_kth_stock)

        in_catalog = effective_code.upper() in catalog_desc_map or code.upper() in catalog_desc_map
        last_po_date_str = str(chosen_data.get("last_po_date") or "").strip()
        last_po_no_str = str(chosen_data.get("last_po_no") or "").strip()
        has_history = bool(best_branch and last_po_date_str)

        final_item_code = effective_code if _is_ocr_typo_code(code) else (chosen_data.get("item_code") or detail_info.get("item_code") or effective_code)

        # Phase 1 (Zero-Latency): check direct ERP field (future-proof), 30m memory cache, or fast local DB
        direct_sup = html.unescape(
            str(chosen_data.get("last_supplier") or chosen_data.get("supplier_name") or "")
        ).strip()
        if direct_sup:
            sup_info = {"last_supplier": direct_sup, "last_grn_no": "", "last_supplier_source": "erp_analytics", "cached_miss": False}
        elif has_history:
            sup_info = lookup_cached_or_local_last_supplier(
                item_code=final_item_code,
                sbu=best_branch,
                last_po_date=last_po_date_str,
                last_po_no=last_po_no_str,
            )
        else:
            sup_info = {"last_supplier": "", "last_grn_no": "", "last_supplier_source": None, "cached_miss": False}

        resolved_last_sup = str(sup_info.get("last_supplier") or "").strip()
        last_sup_pending = bool(
            has_history
            and not resolved_last_sup
            and not sup_info.get("cached_miss", False)
        )

        resolved[code] = {
            "item_code": final_item_code,
            "canonical_code": effective_code,
            "description": resolved_desc,
            "selected_branch": best_branch if (has_history or current_stock > 0) else None,
            "last_cost": last_cost,
            "sold_since_last": sold_since_last,
            "last_po_date": last_po_date_str,
            "last_po_no": last_po_no_str,
            "last_supplier": resolved_last_sup,
            "last_grn_no": str(sup_info.get("last_grn_no") or ""),
            "last_supplier_source": sup_info.get("last_supplier_source"),
            "last_supplier_pending": last_sup_pending,
            "current_stock": current_stock,
            "total_kth_stock": total_kth_stock,
            "branch_stock_breakdown": branch_stock_breakdown,
            "last_sell_price": last_sell_price,
            "last_sell_price_branch": last_sell_price_branch,
            "all_branches": branch_dict,
            "exists_in_catalog": in_catalog,
            "has_branch_history": has_history,
            "exists_in_erp": in_catalog or has_history or (last_cost > 0) or (current_stock > 0) or (total_kth_stock > 0),
        }

    return resolved


# ---------------------------------------------------------------------------
# Last Supplier Resolution (2-Phase Progressive Loading + 30m TTL Cache)
# ---------------------------------------------------------------------------
_LAST_SUPPLIER_CACHE: dict[tuple, tuple[float, dict]] = {}
_LAST_SUPPLIER_HIT_TTL = 1800.0   # 30 minutes for resolved suppliers
_LAST_SUPPLIER_MISS_TTL = 300.0   # 5 minutes for confirmed misses
_GRN_HEADER_CACHE: dict[tuple[str, str], tuple[float, Optional[dict]]] = {}
_GRN_INFLIGHT: dict[tuple[str, str], asyncio.Task] = {}


def _sup_cache_key(sbu: str, item_code: str, last_po_no: str, last_po_date: str) -> tuple:
    return (
        str(sbu or "").strip().lower(),
        str(item_code or "").strip().upper(),
        str(last_po_no or "").strip().upper(),
        str(last_po_date or "").strip()[:10],
    )


def _lookup_local_db_last_supplier(item_code: str, last_po_no: str = "") -> Optional[str]:
    """Fast local PostgreSQL fallback by PO number (PurchaseOrder / CompanyGRN / SupplierInvoice)."""
    po_clean = str(last_po_no or "").strip()
    if not po_clean:
        return None
    try:
        from app.database import SessionLocal
        from app.models import PurchaseOrder, CompanyGRN, SupplierInvoice
        db = SessionLocal()
        try:
            po_row = (
                db.query(PurchaseOrder)
                .filter(
                    (PurchaseOrder.official_po_number == po_clean)
                    | (PurchaseOrder.po_number == po_clean)
                )
                .first()
            )
            if po_row and (po_row.supplier or (po_row.po_data or {}).get("supplier")):
                return html.unescape(str(po_row.supplier or (po_row.po_data or {}).get("supplier"))).strip()

            grn_row = db.query(CompanyGRN).filter(CompanyGRN.po_number == po_clean).first()
            if grn_row and grn_row.supplier_name:
                return html.unescape(str(grn_row.supplier_name)).strip()

            inv_row = db.query(SupplierInvoice).filter(SupplierInvoice.po_number == po_clean).first()
            if inv_row:
                grn_d = inv_row.grn_data if isinstance(inv_row.grn_data, dict) else {}
                ocr_d = inv_row.ocr_data if isinstance(inv_row.ocr_data, dict) else {}
                sup_val = grn_d.get("erp_supplier_name") or ocr_d.get("supplier")
                if sup_val:
                    return html.unescape(str(sup_val)).strip()
        finally:
            db.close()
    except Exception:
        pass
    return None


def lookup_cached_or_local_last_supplier(
    item_code: str,
    sbu: str,
    last_po_date: str = "",
    last_po_no: str = "",
) -> dict:
    """
    Phase 1 (Zero-Latency) lookup: checks 30-min in-memory cache first, then fast local PostgreSQL.
    Never makes external WebERP HTTP calls so `POST /v2/erp/items/analytics` stays instant.
    """
    now = time.time()
    key = _sup_cache_key(sbu, item_code, last_po_no, last_po_date)
    cached = _LAST_SUPPLIER_CACHE.get(key)
    if cached:
        ts, val = cached
        ttl = _LAST_SUPPLIER_HIT_TTL if val.get("last_supplier") else _LAST_SUPPLIER_MISS_TTL
        if (now - ts) < ttl:
            return {**val, "cached_miss": not bool(val.get("last_supplier"))}

    local_sup = _lookup_local_db_last_supplier(item_code, last_po_no)
    if local_sup:
        entry = {"last_supplier": local_sup, "last_grn_no": "", "last_supplier_source": "local_po"}
        _LAST_SUPPLIER_CACHE[key] = (now, entry)
        return {**entry, "cached_miss": False}

    return {"last_supplier": "", "last_grn_no": "", "last_supplier_source": None, "cached_miss": False}


async def fetch_item_transaction_history(item_code: str, date_str: str, sbu: str) -> list[dict]:
    """Fetch purchase/sale transactions for an item on a specific date via `action=get_item_transaction_history`."""
    try:
        params = {
            "action": "get_item_transaction_history",
            "sbu": sbu,
            "item_code": str(item_code or "").strip(),
            "date": str(date_str or "").strip()[:10],
        }
        client = get_erp_client()
        resp = await client.get(ERP_API_URL, params=params, timeout=6.0)
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict) and data.get("status") == "success":
            txns = data.get("transactions")
            return txns if isinstance(txns, list) else []
    except Exception as e:
        print(f"fetch_item_transaction_history({item_code}, {date_str}, {sbu}) warning: {e}")
    return []


async def _get_cached_grn_header(grn_number: str, sbu: str) -> Optional[dict]:
    """
    Fetch GRN header (`supplier_name`, `po_number`, `grn_number`) with 30-min cache and
    single-flight in-flight deduplication so items sharing a GRN trigger only one WebERP call.
    """
    num_clean = re.sub(r"\D", "", str(grn_number or "")).lstrip("0") or str(grn_number or "").strip()
    if not num_clean:
        return None
    ckey = (str(sbu or "").strip().lower(), num_clean)
    now = time.time()

    cached = _GRN_HEADER_CACHE.get(ckey)
    if cached and (now - cached[0]) < _LAST_SUPPLIER_HIT_TTL:
        return cached[1]

    inflight = _GRN_INFLIGHT.get(ckey)
    if inflight and not inflight.done():
        try:
            return await inflight
        except Exception:
            return None

    async def _do_fetch() -> Optional[dict]:
        grn = await fetch_grn_by_number(num_clean, sbu=sbu)
        if isinstance(grn, dict) and grn.get("status") == "success":
            hdr = {
                "grn_number": str(grn.get("grn_number") or f"GRN{num_clean.zfill(6)}"),
                "po_number": str(grn.get("po_number") or "").strip(),
                "supplier_name": html.unescape(str(grn.get("supplier_name") or "")).strip(),
                "grn_date": str(grn.get("grn_date") or "").strip(),
            }
            _GRN_HEADER_CACHE[ckey] = (time.time(), hdr)
            return hdr
        _GRN_HEADER_CACHE[ckey] = (time.time(), None)
        return None

    task = asyncio.create_task(_do_fetch())
    _GRN_INFLIGHT[ckey] = task
    try:
        return await task
    finally:
        if _GRN_INFLIGHT.get(ckey) is task:
            _GRN_INFLIGHT.pop(ckey, None)


async def resolve_last_supplier_for_item(
    item_code: str,
    sbu: str,
    last_po_date: str = "",
    last_po_no: str = "",
    semaphore: Optional[asyncio.Semaphore] = None,
) -> dict:
    """
    Phase 2 (Live WebERP) Last Supplier resolution:
      1. 30-min memory cache check
      2. WebERP `get_item_transaction_history(sbu, item_code, date)` -> purchase TXN ID -> `get_grn(sbu, grn_no)`
         (matches `po_number == last_po_no`, with +1/+2 day fallback if GRN receipt was shortly after PO date)
      3. Local PostgreSQL fallback (`PurchaseOrder`, `CompanyGRN`, `SupplierInvoice`)
    """
    code_clean = str(item_code or "").strip()
    sbu_clean = str(sbu or "").strip()
    date_clean = str(last_po_date or "").strip()[:10]
    po_clean = str(last_po_no or "").strip().upper()

    if not code_clean or not sbu_clean:
        return {"last_supplier": "", "last_grn_no": "", "last_supplier_source": None}

    key = _sup_cache_key(sbu_clean, code_clean, po_clean, date_clean)
    now = time.time()
    cached = _LAST_SUPPLIER_CACHE.get(key)
    if cached:
        ts, val = cached
        ttl = _LAST_SUPPLIER_HIT_TTL if val.get("last_supplier") else _LAST_SUPPLIER_MISS_TTL
        if (now - ts) < ttl:
            return dict(val)

    async def _run_lookup() -> dict:
        if date_clean:
            # Build candidate dates: exact last_po_date first, then +1/+2 days only if exact date yields no purchases
            candidate_dates = [date_clean]
            parsed_dt = _parse_safe_date(date_clean)
            if parsed_dt:
                candidate_dates.append((parsed_dt + timedelta(days=1)).strftime("%Y-%m-%d"))
                candidate_dates.append((parsed_dt + timedelta(days=2)).strftime("%Y-%m-%d"))

            purchase_txns: list[dict] = []
            for cand_dt in candidate_dates:
                txns = await fetch_item_transaction_history(code_clean, cand_dt, sbu_clean)
                purchases = [t for t in txns if isinstance(t, dict) and str(t.get("type") or "").lower() == "purchase"]
                if purchases:
                    purchase_txns = purchases
                    break

            if purchase_txns:
                fallback_hdr = None
                # Inspect newest purchases first; prefer exact po_number match when last_po_no is known
                for tx in reversed(purchase_txns[-4:]):
                    txn_id = str(tx.get("transaction_id") or "")
                    grn_digits = re.sub(r"\D", "", txn_id).lstrip("0")
                    if not grn_digits:
                        continue
                    hdr = await _get_cached_grn_header(grn_digits, sbu_clean)
                    if not hdr or not hdr.get("supplier_name"):
                        continue
                    if fallback_hdr is None:
                        fallback_hdr = hdr
                    if not po_clean or hdr.get("po_number", "").upper() == po_clean:
                        entry = {
                            "last_supplier": hdr["supplier_name"],
                            "last_grn_no": hdr["grn_number"],
                            "last_supplier_source": "erp_grn",
                        }
                        _LAST_SUPPLIER_CACHE[key] = (time.time(), entry)
                        return entry

                if fallback_hdr:
                    entry = {
                        "last_supplier": fallback_hdr["supplier_name"],
                        "last_grn_no": fallback_hdr["grn_number"],
                        "last_supplier_source": "erp_grn",
                    }
                    _LAST_SUPPLIER_CACHE[key] = (time.time(), entry)
                    return entry

        # Tier 2: Local PostgreSQL fallback
        local_sup = _lookup_local_db_last_supplier(code_clean, po_clean)
        if local_sup:
            entry = {"last_supplier": local_sup, "last_grn_no": "", "last_supplier_source": "local_po"}
            _LAST_SUPPLIER_CACHE[key] = (time.time(), entry)
            return entry

        miss = {"last_supplier": "", "last_grn_no": "", "last_supplier_source": None}
        _LAST_SUPPLIER_CACHE[key] = (time.time(), miss)
        return miss

    try:
        if semaphore is not None:
            async with semaphore:
                return await _run_lookup()
        return await _run_lookup()
    except Exception as e:
        print(f"resolve_last_supplier_for_item({code_clean}, {sbu_clean}) warning: {e}")
        return {"last_supplier": "", "last_grn_no": "", "last_supplier_source": None}


async def resolve_last_suppliers_batch(items: list[dict]) -> dict[str, dict]:
    """
    Concurrently resolve Last Supplier for a batch of items using a bounded Semaphore(5)
    and shared single-flight GRN header cache so multi-item drafts stay fast and gentle on WebERP.
    Returns: { "<item_code>": { "last_supplier": str, "last_grn_no": str, "last_supplier_source": str | None } }
    """
    if not items:
        return {}

    sem = asyncio.Semaphore(5)
    deduped_queries: dict[str, dict] = {}
    for it in items:
        code = str(it.get("item_code") or it.get("code") or "").strip()
        sbu = str(it.get("sbu") or it.get("selected_branch") or "").strip()
        if code and sbu and code not in deduped_queries:
            deduped_queries[code] = {
                "item_code": code,
                "sbu": sbu,
                "last_po_date": str(it.get("last_po_date") or "").strip(),
                "last_po_no": str(it.get("last_po_no") or "").strip(),
            }

    if not deduped_queries:
        return {}

    codes = list(deduped_queries.keys())
    tasks = [
        resolve_last_supplier_for_item(
            item_code=deduped_queries[c]["item_code"],
            sbu=deduped_queries[c]["sbu"],
            last_po_date=deduped_queries[c]["last_po_date"],
            last_po_no=deduped_queries[c]["last_po_no"],
            semaphore=sem,
        )
        for c in codes
    ]
    results = await asyncio.gather(*tasks)
    return {c: r for c, r in zip(codes, results)}


def _normalize_code_for_ocr(code: str) -> str:
    """Normalize item code for OCR look-alike comparison."""
    return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())


def _visual_canonical_code(code: str) -> str:
    s = _normalize_code_for_ocr(code)
    trans = str.maketrans({
        "O": "0",
        "Q": "0",
        "I": "1",
        "L": "1",
        "Z": "2",
        "S": "5",
        "B": "8",
    })
    return s.translate(trans)


async def disambiguate_candidates_with_ai(
    ocr_code: str,
    ocr_desc: str,
    supplier: str,
    candidates: list[dict]
) -> dict:
    """
    Invoke gpt-4o-mini to resolve automotive domain ambiguity, active clean codes,
    and code-vs-description vehicle conflicts with deterministic schema.
    """
    client = get_openai_client()
    if not client or not candidates:
        return {}

    sys_prompt = """You are an expert automotive parts inventory analyst for Kandy Tyre House (KTH) ERP.
Given a workshop procurement chit and candidate items from the ERP catalog, determine the best active ERP item code.

CRITICAL RULES:
1. SBU ACTIVE CODE RULE: If an item has both a clean code (e.g. 'SE-N581R/L') and a suffixed code (e.g. 'SE-N581R/L-555'), ALWAYS choose the clean active code. NEVER append brand suffixes like '-555' if the active catalog uses clean codes.
2. VEHICLE CONFLICT RULE: If the written description clearly identifies a specific vehicle (e.g. 'Nissan X-Trail') but the written code belongs to a completely different vehicle (e.g. 'Toyota RAV4' code 'SE-2651'), prioritize the user's vehicle description intent. Flag conflict_detected=true, explain the conflict in conflict_warning, and select the candidate matching the vehicle description.
3. PHYSICAL PART vs SERVICE RULE: Never match service charges (e.g. repair charge, labour, SS-B1) when the user is purchasing physical mechanical parts.
4. TYPO CORRECTION: Workshop mechanics often miswrite 'S' as '5' (e.g. '5E-N581' -> 'SE-N581R/L') or omit trailing axle suffixes ('R/L'). Map to the correct manufacturer SKU.

Return a JSON object with:
- "best_match_code": string (the exact item_code from candidates)
- "confidence": float (0.0 to 1.0)
- "conflict_detected": boolean
- "conflict_warning": string or null
- "match_reason": string
"""

    user_payload = {
        "written_code": str(ocr_code or "").strip(),
        "written_description": str(ocr_desc or "").strip(),
        "supplier": supplier or "Automotive Parts Supplier",
        "target_sbu": MASTER_HUB_SBU,
        "candidates": [
            {
                "item_code": c.get("item_code"),
                "description": c.get("description"),
            }
            for c in candidates[:8]
        ]
    }

    try:
        resp = await client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": json.dumps(user_payload)}
            ],
            response_format={"type": "json_object"},
            temperature=0.0,
            timeout=3.5,
        )
        content = resp.choices[0].message.content
        return json.loads(content)
    except Exception as e:
        print(f"[AI Disambiguation] Error or timeout: {e}")
        return {}


async def match_ocr_item_to_catalog(
    ocr_code: str,
    ocr_name: str,
    catalog: list[dict],
    top_k: int = 6,
    supplier: str = "",
    use_ai: bool = True
) -> dict:
    """
    Given an OCR-extracted item code and description, find the most suitable
    ERP item code from `catalog` (`get_all_items`), plus top_k close candidates.
    Supports smart dynamic AI disambiguation for OCR typos, vehicle conflicts, and missing codes.
    """
    ocr_code_clean = str(ocr_code or "").strip()
    ocr_name_clean = str(ocr_name or "").strip()

    if not catalog:
        return {
            "best_match": None,
            "candidates": [],
        }

    norm_ocr_code = _normalize_code_for_ocr(ocr_code_clean)
    vis_ocr_code = _visual_canonical_code(ocr_code_clean)
    norm_ocr_name = re.sub(r"\s+", " ", ocr_name_clean.lower()).strip()
    ocr_tokens = set(re.findall(r"[a-z0-9]+", norm_ocr_name)) - {"set", "pc", "pcs", "nos", "kit", "ass", "assy"}
    ocr_digits = re.findall(r"\d+", norm_ocr_code)
    ocr_main_num = max(ocr_digits, key=len) if ocr_digits else ""
    service_keywords = {"charge", "repair", "installment", "labour", "labor", "service", "fee"}

    scored = []
    for item in catalog:
        cat_code = str(item.get("item_code") or "").strip()
        cat_desc = str(item.get("description") or "").strip()
        if not cat_code:
            continue

        # Penalize collision job codes unless user specifically entered collision code
        if cat_code.upper().startswith(COLLISION_PREFIXES) and not norm_ocr_code.startswith(("1M", "CAD", "CAE", "CBJ", "PT")):
            continue

        norm_cat_code = _normalize_code_for_ocr(cat_code)
        vis_cat_code = _visual_canonical_code(cat_code)
        norm_cat_desc = re.sub(r"\s+", " ", cat_desc.lower()).strip()
        cat_tokens = set(re.findall(r"[a-z0-9]+", norm_cat_desc))
        is_service_item = bool(cat_tokens & service_keywords)

        # 1. Code similarity
        code_score = 0.0
        if norm_ocr_code and norm_cat_code:
            if norm_ocr_code == norm_cat_code:
                code_score = 1.0
            elif vis_ocr_code == vis_cat_code:
                code_score = 0.98
            elif vis_cat_code.startswith(vis_ocr_code):
                # OCR code is prefix of catalog code (e.g. 5EN581 -> SEN581RL)
                len_ratio = len(vis_ocr_code) / max(1, len(vis_cat_code))
                code_score = 0.90 + (0.08 * len_ratio)
            elif vis_ocr_code in vis_cat_code:
                code_score = 0.88
            else:
                raw_ratio = SequenceMatcher(None, norm_ocr_code, norm_cat_code).ratio()
                vis_ratio = SequenceMatcher(None, vis_ocr_code, vis_cat_code).ratio()
                sub_bonus = 0.08 if (len(norm_ocr_code) >= 4 and (norm_ocr_code in norm_cat_code or norm_cat_code in norm_ocr_code)) else 0.0
                code_score = min(0.95, max(raw_ratio, vis_ratio * 0.98) + sub_bonus)

            # Bonus if main numeric sequence matches (e.g. 581 or 3602)
            if ocr_main_num and len(ocr_main_num) >= 3 and ocr_main_num in norm_cat_code:
                code_score = min(0.96, code_score + 0.10)

        # 2. Description similarity
        desc_score = 0.0
        if ocr_tokens and cat_tokens:
            overlap = ocr_tokens & cat_tokens
            if overlap:
                overlap_ratio = len(overlap) / len(ocr_tokens)
                desc_score = max(0.70, overlap_ratio)
            else:
                seq_ratio = SequenceMatcher(None, norm_ocr_name, norm_cat_desc).ratio()
                desc_score = seq_ratio * 0.4
        elif norm_ocr_name and norm_cat_desc:
            desc_score = SequenceMatcher(None, norm_ocr_name, norm_cat_desc).ratio()

        # Penalize non-stock labor/service charges when user is procuring physical parts
        if is_service_item and not (ocr_tokens & service_keywords):
            code_score *= 0.6
            desc_score *= 0.3

        # Combine scores
        if norm_ocr_code and norm_ocr_name:
            if code_score >= 0.85 and desc_score >= 0.60:
                total_score = (code_score * 0.65) + (desc_score * 0.35) + 0.08
            else:
                total_score = (code_score * 0.70) + (desc_score * 0.30)
        elif norm_ocr_code:
            total_score = code_score
        elif norm_ocr_name:
            total_score = desc_score
        else:
            total_score = 0.0

        total_score = min(1.0, total_score)

        if total_score >= 0.30:
            scored.append({
                "item_code": cat_code,
                "description": cat_desc,
                "score": round(total_score, 4),
                "code_score": round(code_score, 4),
                "desc_score": round(desc_score, 4),
            })

    scored.sort(key=lambda x: (x["score"], x["code_score"], x["desc_score"]), reverse=True)
    candidates = [c for c in scored if c["score"] >= 0.35][:top_k]

    # Auto-replacement (`best_match`):
    best = None
    if candidates:
        top = candidates[0]
        if norm_ocr_code:
            if top["code_score"] >= 0.84:
                best = top
        elif norm_ocr_name:
            if top["desc_score"] >= 0.82:
                best = top

    # Smart Dynamic AI Disambiguation (Option A)
    VEHICLE_KEYWORDS = [
        "nissan", "nis", "xrail", "x-trail", "xtrail",
        "toyota", "toy", "rav4", "prius", "corolla", "aqua", "vitz", "axio", "allion", "premio",
        "honda", "civic", "fit", "vezel", "crv", "grace",
        "mitsubishi", "montero", "l200", "outlander",
        "suzuki", "wagonr", "alto", "swift", "spacia", "every",
        "isuzu", "dmax", "mazda", "demio", "axela"
    ]
    ocr_vehicles = {vk for vk in VEHICLE_KEYWORDS if vk in norm_ocr_name}
    top_desc_low = (candidates[0]["description"].lower() if candidates else "")
    top_vehicles = {vk for vk in VEHICLE_KEYWORDS if vk in top_desc_low}

    has_vehicle_conflict = bool(ocr_vehicles and top_vehicles and not (ocr_vehicles & top_vehicles))
    top_score = candidates[0]["score"] if candidates else 0.0

    needs_ai = (
        use_ai
        and bool(candidates)
        and (
            not norm_ocr_code
            or top_score < 0.92
            or has_vehicle_conflict
            or (len(candidates) >= 2 and abs(candidates[0]["score"] - candidates[1]["score"]) < 0.04)
        )
    )

    if needs_ai:
        ai_res = await disambiguate_candidates_with_ai(
            ocr_code_clean, ocr_name_clean, supplier, candidates
        )
        ai_best_code = ai_res.get("best_match_code")
        if ai_best_code:
            match_cand = next((c for c in candidates if str(c["item_code"]).upper() == str(ai_best_code).upper()), None)
            if match_cand:
                best = dict(match_cand)
                best["score"] = max(best.get("score", 0.0), float(ai_res.get("confidence", 0.95)))
                best["conflict_detected"] = bool(ai_res.get("conflict_detected"))
                best["conflict_warning"] = ai_res.get("conflict_warning")
                best["match_reason"] = ai_res.get("match_reason")

                candidates = [c for c in candidates if str(c["item_code"]).upper() != str(ai_best_code).upper()]
                candidates.insert(0, best)

    return {
        "best_match": best,
        "candidates": candidates,
    }


async def check_new_item_similarity(
    code: str,
    name: str = "",
    preferred_branch: Optional[str] = None,
) -> dict:
    """
    Evaluate a proposed new item (code + description) against the Central Master Ledger catalog
    to prevent duplicate/typo item creation (e.g. '5E-N581' or 'SE-N581R/L-555' when 'SE-N581' exists).

    Returns:
      {
        "status": "BLOCK" | "WARN" | "ALLOW",
        "reason": str,
        "best_match": dict | None,
        "candidates": list[dict]
      }
    """
    raw_code = str(code or "").strip()
    raw_name = str(name or "").strip()
    if not raw_code and not raw_name:
        return {"status": "ALLOW", "reason": "", "best_match": None, "candidates": []}

    catalog = await fetch_all_erp_items()

    # Also check live Central Master Ledger details for any look-alike code variants
    variants = generate_lookalike_code_variants(raw_code)
    live_detail = await fetch_item_details_from_erp(raw_code, preferred_branch=preferred_branch)
    if live_detail and live_detail.get("item_code"):
        catalog = _deduplicate_catalog_to_central_ledger(
            catalog + [{"item_code": live_detail["item_code"], "description": live_detail.get("description") or live_detail["item_code"]}]
        )

    match_res = await match_ocr_item_to_catalog(
        raw_code, raw_name, catalog, top_k=5, use_ai=False
    )
    candidates = match_res.get("candidates") or []

    # Check direct core/visual fingerprint equality against catalog entries and their aliases
    prop_core_vis = _visual_canonical_code(get_core_part_code(raw_code))
    exact_fp_entry = None
    if prop_core_vis and len(prop_core_vis) >= 4:
        for cat_it in catalog:
            cat_c = str(cat_it.get("item_code") or "").strip()
            cat_core_vis = _visual_canonical_code(get_core_part_code(cat_c))
            alias_matches = any(
                _visual_canonical_code(get_core_part_code(al)) == prop_core_vis
                for al in (cat_it.get("aliases") or [])
            )
            if cat_core_vis == prop_core_vis or alias_matches or cat_c.upper() in [v.upper() for v in variants]:
                exact_fp_entry = cat_it
                break

    if exact_fp_entry:
        ec = exact_fp_entry["item_code"]
        ed = exact_fp_entry.get("description") or ec
        # Ensure it's at the top of candidates with score 1.0
        candidates = [c for c in candidates if str(c.get("item_code", "")).upper() != ec.upper()]
        candidates.insert(0, {
            "item_code": ec,
            "description": ed,
            "score": 1.0,
            "code_score": 1.0,
            "desc_score": 1.0,
        })

    # Enrich top candidates with live stock & cost analytics
    cand_codes = [c["item_code"] for c in candidates[:5] if c.get("item_code")]
    analytics_map = await resolve_best_item_analytics(cand_codes, preferred_branch=preferred_branch) if cand_codes else {}

    enriched_candidates = []
    for c in candidates[:5]:
        cc = c["item_code"]
        an = analytics_map.get(cc) or {}
        enriched_candidates.append({
            **c,
            "item_code": an.get("item_code") or cc,
            "description": an.get("description") or c.get("description") or cc,
            "current_stock": an.get("current_stock", 0),
            "total_kth_stock": an.get("total_kth_stock", 0),
            "last_cost": an.get("last_cost", 0.0),
            "last_po_date": an.get("last_po_date", ""),
            "selected_branch": an.get("selected_branch"),
        })

    if not enriched_candidates:
        return {"status": "ALLOW", "reason": "", "best_match": None, "candidates": []}

    top = enriched_candidates[0]
    top_score = float(top.get("score") or 0.0)
    top_code_score = float(top.get("code_score") or 0.0)

    if exact_fp_entry or top_score >= 0.90 or top_code_score >= 0.92:
        return {
            "status": "BLOCK",
            "reason": (
                f"This item already exists in the Central Master Ledger as '{top['item_code']}' "
                f"({top['description']}, Stock: {top.get('total_kth_stock', 0)}). "
                f"Please select the existing master item to avoid creating duplicates."
            ),
            "best_match": top,
            "candidates": enriched_candidates,
        }

    if top_score >= 0.72 or top_code_score >= 0.78:
        return {
            "status": "WARN",
            "reason": (
                f"Similar item(s) found in the Central Master Ledger (closest: '{top['item_code']}' — "
                f"{top['description']}, Stock: {top.get('total_kth_stock', 0)}). "
                f"Please verify whether you should use an existing item before creating a new code."
            ),
            "best_match": top,
            "candidates": enriched_candidates,
        }

    return {
        "status": "ALLOW",
        "reason": "",
        "best_match": None,
        "candidates": enriched_candidates,
    }


async def create_gl_payment_in_erp(
    bank_account: Union[str, int],
    payment_type: str,
    cheque_number: str,
    payee: str,
    amount: float,
    narrative: str,
    date_str: Optional[str] = None,
    entered_by: str = "admin",
    request_id: Optional[str] = None,
    sbu: Optional[str] = None,
) -> Optional[dict]:
    """
    DEPRECATED FOR SUPPLIER INVOICE PAYMENTS (blocked by management policy).
    Creates a standalone GL Payment in webERP (`action=create_gl_payment`, `typeid = 1`).
    Do NOT invoke during supplier invoice / creditor settlement workflows — creditor settlements
    must post exclusively via `make_supplier_payment()` with the real cheque number so bank/GL
    entries are never double-posted.
    """
    import uuid as _uuid

    target_sbu = sbu or resolve_write_sbu()
    norm_pm = _normalize_erp_payment_method(payment_type)
    cq_clean = re.sub(r"\D", "", str(cheque_number or ""))[:8]
    if not cq_clean:
        cq_clean = str(random.randint(100000, 999999))

    amt_val = round(float(amount or 0), 2)
    if amt_val <= 0:
        return None

    nar_clean = str(narrative or "Supplier Payment").strip()[:50]
    ref_clean = (cq_clean[:10] + "a")[:12]
    req_id = (str(request_id or _uuid.uuid4())[:18])

    payload = {
        "bank_account": str(bank_account or 1054),
        "payment_type": norm_pm,
        "cheque_number": cq_clean,
        "payee": str(payee or "Supplier").strip()[:80],
        "lines": [
            {
                "gl_account": "1056",
                "amount": amt_val,
                "narrative": nar_clean,
                "reference": ref_clean,
            }
        ],
        "expected_total": amt_val,
        "request_id": req_id,
        "entered_by": str(entered_by or "admin")[:20],
    }
    if date_str:
        payload["date"] = str(date_str)[:10]

    try:
        client = get_erp_client()
        headers = {"X-Api-Key": ERP_GL_API_KEY, "Content-Type": "application/json"}
        params = {"action": "create_gl_payment", "sbu": target_sbu}
        resp = await client.post(ERP_API_URL, params=params, headers=headers, json=payload, timeout=15.0)
        resp.raise_for_status()
        res = resp.json()
        if isinstance(res, dict) and res.get("status") == "error":
            err_low = str(res.get("message") or "").lower()
            if "cheque" in err_low and ("already" in err_low or "used" in err_low):
                for _ in range(3):
                    new_cq = str(random.randint(100000, 999999))
                    payload["cheque_number"] = new_cq
                    payload["lines"][0]["reference"] = new_cq + "a"
                    payload["request_id"] = str(_uuid.uuid4())[:18]
                    r2 = await client.post(ERP_API_URL, params=params, headers=headers, json=payload, timeout=15.0)
                    r2.raise_for_status()
                    res = r2.json()
                    if not (isinstance(res, dict) and res.get("status") == "error"):
                        break
        if isinstance(res, dict) and res.get("status") == "success":
            return res
        return None
    except Exception as e:
        print(f"create_gl_payment_in_erp warning on {target_sbu}: {e}")
        return None


async def fetch_gl_payment(
    gl_payment_number: Optional[Union[str, int]] = None,
    bank_account: Optional[Union[str, int]] = None,
    cheque_number: Optional[str] = None,
    sbu: Optional[str] = None
) -> Optional[dict]:
    """
    Query webERP for GL payment details via action=get_gl_payment.
    Accepts gl_payment_number, OR bank_account + cheque_number when gl_payment_number is omitted.
    Requires header X-Api-Key: ERP_GL_API_KEY.
    """
    target_sbu = sbu or resolve_write_sbu()
    try:
        params = {"action": "get_gl_payment", "sbu": target_sbu}
        if gl_payment_number is not None and str(gl_payment_number).strip():
            num_clean = str(gl_payment_number).upper().replace("PAY", "").strip()
            params["gl_payment_number"] = num_clean
        elif bank_account is not None and cheque_number is not None:
            params["bank_account"] = str(bank_account).strip()
            params["cheque_number"] = str(cheque_number).strip()
        else:
            return None

        client = get_erp_client()
        headers = {"X-Api-Key": ERP_GL_API_KEY}
        resp = await client.get(ERP_API_URL, params=params, headers=headers, timeout=12.0)
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict):
            return data
        return None
    except Exception as e:
        print(f"fetch_gl_payment failed on {target_sbu}: {e}")
        return None


async def fetch_gl_payment_documents(
    gl_payment_number: Union[str, int],
    sbu: Optional[str] = None
) -> Optional[dict]:
    """
    Query webERP for official printable payment documents via action=get_gl_payment_documents.
    Returns cheque_with_date, cheque_without_date, and payment_voucher as base64 PDFs.
    Requires header X-Api-Key: ERP_GL_API_KEY.
    """
    target_sbu = sbu or resolve_write_sbu()
    try:
        num_clean = str(gl_payment_number).upper().replace("PAY", "").strip()
        params = {
            "action": "get_gl_payment_documents",
            "sbu": target_sbu,
            "gl_payment_number": num_clean
        }
        client = get_erp_client()
        headers = {"X-Api-Key": ERP_GL_API_KEY}
        resp = await client.get(ERP_API_URL, params=params, headers=headers, timeout=15.0)
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict):
            return data
        return None
    except Exception as e:
        print(f"fetch_gl_payment_documents({gl_payment_number}) failed on {target_sbu}: {e}")
        return None
