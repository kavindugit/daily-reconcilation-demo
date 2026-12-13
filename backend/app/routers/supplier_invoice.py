"""
Supplier Invoice V2 — Router
=============================
Data stores:
  supplier_invoices_v2.json     — uploaded supplier invoice records (OCR data)
  company_purchase_orders.json  — company's own POs (separate registry)

Endpoints:
  GET    /api/v2/supplier-invoices              List all V2 invoice records
  POST   /api/v2/supplier-invoices/upload       Upload + OCR a supplier invoice
  GET    /api/v2/supplier-invoices/{id}         Get full detail of one record
  GET    /api/v2/supplier-invoices/{id}/erp-po  Fetch matching PO from ERP (always fresh)
  POST   /api/v2/supplier-invoices/{id}/adjust-po  Send PO adjustment to ERP
  DELETE /api/v2/supplier-invoices/{id}         Delete a record

  GET    /api/v2/company-pos                    List all company purchase orders
  GET    /api/v2/company-pos/{po_number}        Get one company PO by number
"""
from fastapi import APIRouter, HTTPException, UploadFile, File, BackgroundTasks, Request, Body, Response, Query, Header, Depends
from pydantic import BaseModel
from typing import Optional
from jose import JWTError, jwt
from sqlalchemy.orm import Session
from app import auth, models
from app.models import User
from app.database import get_db, SessionLocal
import json
import os
import base64
from app.config import BASE_UPLOADS_DIR
import uuid
import shutil
import random
from datetime import datetime, timezone, timedelta, date
import asyncio
import re
from app.services.supplier_invoice_ocr_service import extract_v2_ocr_data, extract_draft_po_ocr_data
from app.services.erp_adapter import (
    fetch_po_by_number, send_po_change_request, create_grn,
    create_po_in_erp, create_item_in_erp, check_items_exist,
    get_bank_accounts, fetch_suppliers_for_branch,
    fetch_all_erp_items, resolve_best_item_analytics, match_ocr_item_to_catalog,
    get_supplier_erp_settings, set_supplier_erp_settings,
    resolve_write_sbu, resolve_read_sbu_for_branch, fetch_item_details_from_erp,
    check_and_provision_dual_sbu_items, MASTER_HUB_SBU, _visual_canonical_code,
    fetch_gl_payment, fetch_gl_payment_documents, fetch_supplier_invoice_by_number,
    DuplicateChequeError, resolve_last_suppliers_batch,
)
from app.services.payment_pdf_service import (
    build_local_cheque_pdf,
    build_creditor_payment_voucher_pdf,
)
from app.database import SessionLocal
from app.models import CompanyGRN, SystemSupplierInvoice
from app.routers.auth import get_current_user, FULL_ACCESS_ROLES, INVOICE_APPROVER_ROLES
from fastapi import Depends

def get_branch_from_username(username: str) -> str | None:
    if not username: return None
    u = username.lower()
    if "borella" in u: return "borella"
    if "maradana" in u: return "maradana"
    if "panchikawatta" in u or "panchikawaththa" in u: return "panchikawaththa"
    if "spareparts" in u: return "spareparts"
    return None

router = APIRouter()

PAYMENT_ACCESS_ROLES = ["admin", "accountant", "accountant_higher", "superadmin", "account"]

def require_payment_role(current_user: User = Depends(get_current_user)) -> User:
    """Enforce that only accountants and administrators can access supplier payment queues and execution."""
    role = (getattr(current_user, "role", "") or "").lower().strip()
    if role not in PAYMENT_ACCESS_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Access denied. Accountant or Admin privileges required."
        )
    return current_user

def get_payment_document_user(
    token: Optional[str] = Query(None),
    auth_header: Optional[str] = Header(None, alias="Authorization"),
    db: Session = Depends(get_db)
) -> User:
    """
    Authenticate payment document download/stream requests.
    Supports both Authorization: Bearer <token> header and ?token=<token> query parameter
    so that browser window.open() / direct download links authenticate seamlessly without 401s.
    """
    jwt_token = None
    if auth_header and auth_header.strip().lower().startswith("bearer "):
        jwt_token = auth_header.split(" ", 1)[1].strip()
    elif token:
        jwt_token = token.strip()

    if not jwt_token:
        raise HTTPException(status_code=401, detail="Not authenticated")

    try:
        payload = jwt.decode(jwt_token, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
        username = payload.get("sub")
        if not username:
            raise HTTPException(status_code=401, detail="Could not validate credentials")
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")

    role = (getattr(user, "role", "") or "").lower().strip()
    if role not in PAYMENT_ACCESS_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Access denied. Accountant or Admin privileges required to view/download payment documents."
        )

    return user

DB_PATH = os.path.join(
    os.path.dirname(__file__), "..", "..", "data", "supplier_invoices_v2.json"
)
UPLOADS_DIR = BASE_UPLOADS_DIR / "supplier_invoices_v2"
COMPANY_PO_PATH = os.path.join(
    os.path.dirname(__file__), "..", "..", "data", "company_purchase_orders.json"
)
DRAFT_PO_PATH = os.path.join(
    os.path.dirname(__file__), "..", "..", "data", "draft_purchase_orders.json"
)
ERP_MASTER_PATH = os.path.join(
    os.path.dirname(__file__), "..", "..", "data", "comprehensive_erp_items.json"
)


from app.database import SessionLocal
from app.models import SupplierInvoice, PurchaseOrder, MasterItem, User

def _load_db() -> list:
    db = SessionLocal()
    try:
        invoices = db.query(SupplierInvoice).order_by(SupplierInvoice.uploaded_at.desc()).all()
        result = []
        for inv in invoices:
            result.append({
                "id": str(inv.id),
                "uploaded_at": inv.uploaded_at.isoformat() if inv.uploaded_at else None,
                "invoice_file": inv.invoice_file,
                "ocr_status": inv.ocr_status,
                "ocr_data": inv.ocr_data,
                "erp_po": inv.erp_po,
                "adjustment_status": inv.adjustment_status,
                "adjustment_history": inv.adjustment_history,
                "grn_data": inv.grn_data,
                "ocr_error": inv.ocr_error,
                "payment_status": inv.status,
                "supplier_id": str(inv.supplier_id) if inv.supplier_id else None,
                "erp_supplier_invoice_data": inv.erp_supplier_invoice_data,
                "branch": inv.branch,
                "erp_supplier_id": inv.erp_supplier_id,
                "approval_status": inv.approval_status,
                "analytics_snapshot": inv.analytics_snapshot,
                "analytics_generated_at": inv.analytics_generated_at.isoformat() if inv.analytics_generated_at else None,
            })
        return result
    finally:
        db.close()

def _save_single_record(record: dict, db=None) -> None:
    """Targeted O(1) single-row update to eliminate O(N) full-table loop updates."""
    if not record or "id" not in record:
        return
    should_close = False
    if db is None:
        db = SessionLocal()
        should_close = True
    try:
        from uuid import UUID
        from datetime import datetime

        raw_id = record["id"]
        try:
            inv_uuid = UUID(str(raw_id))
        except ValueError:
            inv_uuid = raw_id

        inv = db.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
        if not inv:
            inv = SupplierInvoice(id=inv_uuid)
            inv.invoice_no = f"INV-{str(raw_id)[:8]}"
            db.add(inv)

        dt = record.get("uploaded_at")
        if isinstance(dt, str):
            try:
                dt = datetime.fromisoformat(dt.replace("Z", "+00:00"))
            except ValueError:
                dt = datetime.now()
        elif dt is None:
            dt = datetime.now()

        inv.uploaded_at = dt
        inv.invoice_file = record.get("invoice_file")
        inv.ocr_status = record.get("ocr_status")
        inv.ocr_data = record.get("ocr_data")
        inv.erp_po = record.get("erp_po")
        inv.adjustment_status = record.get("adjustment_status")
        inv.adjustment_history = record.get("adjustment_history")
        inv.grn_data = record.get("grn_data")
        inv.ocr_error = record.get("ocr_error")
        inv.erp_supplier_invoice_data = record.get("erp_supplier_invoice_data")
        inv.status = record.get("payment_status") or record.get("status") or "UNPAID"
        inv.branch = record.get("branch")
        inv.erp_supplier_id = record.get("erp_supplier_id")
        inv.approval_status = record.get("approval_status") or "DRAFT"
        if record.get("approved_by"):
            inv.approved_by = record.get("approved_by")
        if record.get("analytics_snapshot") is not None:
            inv.analytics_snapshot = record.get("analytics_snapshot")
            gen_at = record.get("analytics_generated_at")
            if isinstance(gen_at, str):
                try:
                    inv.analytics_generated_at = datetime.fromisoformat(gen_at.replace("Z", "+00:00"))
                except ValueError:
                    inv.analytics_generated_at = datetime.now(timezone.utc)
            elif isinstance(gen_at, datetime):
                inv.analytics_generated_at = gen_at
            elif inv.analytics_generated_at is None:
                inv.analytics_generated_at = datetime.now(timezone.utc)

        # Keep relational invoice_no, po_number, subtotal, and grand_total synchronized
        ocr_dict = record.get("ocr_data") if isinstance(record.get("ocr_data"), dict) else {}
        grn_dict = record.get("grn_data") if isinstance(record.get("grn_data"), dict) else {}
        si_dict = record.get("erp_supplier_invoice_data") if isinstance(record.get("erp_supplier_invoice_data"), dict) else {}

        si_num = str(si_dict.get("supplier_invoice_number") or "").strip()
        if si_num:
            inv.invoice_no = si_num
        elif (not inv.invoice_no or str(inv.invoice_no).startswith("INV-")) and ocr_dict.get("invoice_number"):
            inv.invoice_no = str(ocr_dict.get("invoice_number")).strip()

        if "po_number" in ocr_dict and not grn_dict and not si_dict:
            resolved_po = str(ocr_dict.get("po_number") or "").strip()
            inv.po_number = resolved_po or None
        else:
            resolved_po = str(
                ocr_dict.get("po_number")
                or record.get("po_number")
                or grn_dict.get("po_number")
                or si_dict.get("po_number")
                or ""
            ).strip()
            if resolved_po:
                inv.po_number = resolved_po

        if ocr_dict.get("grand_total") is not None:
            try:
                inv.grand_total = float(ocr_dict.get("grand_total") or 0.0)
            except (ValueError, TypeError):
                pass
        if ocr_dict.get("subtotal") is not None:
            try:
                inv.subtotal = float(ocr_dict.get("subtotal") or 0.0)
            except (ValueError, TypeError):
                pass

        supplier_id_str = record.get("supplier_id")
        if supplier_id_str:
            try:
                inv.supplier_id = UUID(str(supplier_id_str))
            except ValueError:
                pass
        db.commit()
    finally:
        if should_close:
            db.close()


def _save_db(data, changed_id: Optional[str] = None) -> None:
    """Save updated invoice record(s). If a single dict or single record is provided, executes targeted O(1) update."""
    if isinstance(data, dict):
        _save_single_record(data)
        return
    if isinstance(data, list):
        if changed_id:
            for r in data:
                if str(r.get("id")) == str(changed_id):
                    _save_single_record(r)
                    return
        if len(data) == 1:
            _save_single_record(data[0])
            return

        db = SessionLocal()
        try:
            for record in data:
                _save_single_record(record, db=db)
        finally:
            db.close()

def _load_erp_master() -> list:
    db = SessionLocal()
    try:
        items = db.query(MasterItem).all()
        result = []
        for it in items:
            result.append({
                "item_code": it.item_code,
                "item_name": it.item_name,
                "category": it.category,
                "abc_class": it.abc_class,
                "reorder_level": it.reorder_level,
                "supplier_lead_time_days": it.supplier_lead_time_days,
                "average_monthly_sales": it.avg_monthly_sales
            })
        return result
    finally:
        db.close()

def _find_record(db: list, invoice_id: str) -> tuple[dict | None, int]:
    for idx, r in enumerate(db):
        if str(r.get("id")) == str(invoice_id):
            return r, idx
    return None, -1


COLOMBO_TZ = timezone(timedelta(hours=5, minutes=30))


def _colombo_now() -> datetime:
    """Return current wall-clock datetime in Sri Lanka (Asia/Colombo, UTC+05:30)."""
    return datetime.now(COLOMBO_TZ)


def _colombo_today_str() -> str:
    """Return today's date in Sri Lanka (Asia/Colombo, UTC+05:30) as YYYY-MM-DD."""
    return _colombo_now().strftime("%Y-%m-%d")


def _extract_optional_username(request: Optional[Request]) -> str:
    """Extract authenticated username from Bearer token if present (never raises)."""
    if request is None:
        return ""
    try:
        auth_header = request.headers.get("Authorization") or ""
        if auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
            from app.auth import SECRET_KEY, ALGORITHM
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            return str(payload.get("name") or payload.get("sub") or "").strip()
    except Exception:
        pass
    return ""


def _assert_branch_access(record_branch: Optional[str], current_user: Optional[User]) -> None:
    """Enforce branch isolation for non-HQ users on state-changing endpoints."""
    if current_user is None:
        return
    role_low = str(getattr(current_user, "role", "") or "").strip().lower()
    if role_low in FULL_ACCESS_ROLES:
        return
    user_branch = get_branch_from_username(getattr(current_user, "username", ""))
    rec_branch = (record_branch or "").strip().lower() or None
    if user_branch and rec_branch and rec_branch != user_branch:
        raise HTTPException(
            status_code=403,
            detail="Not authorized to modify records belonging to another branch.",
        )


def _normalize_date_str(date_str: str | None) -> str:
    """Normalize various date formats to YYYY-MM-DD, defaulting to today's Sri Lanka date."""
    today_str = _colombo_today_str()
    if not date_str:
        return today_str
    s = str(date_str).strip()
    if not s:
        return today_str
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(s[:10], fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return today_str


def _calculate_due_date_and_status(invoice_date_val, payment_terms_str: Optional[str] = None):
    """
    Compute due date and overdue status based on invoice date and supplier payment terms.
    Terms patterns supported:
      - 'Due 20th Of the Following Month': 20th day of the month after invoice date
      - 'N Days' (e.g. '30 Days', '15 Days', '45 Days'): invoice_date + N days
      - 'Cash' / 'Immediate': invoice_date
      - Default: 30 days credit from invoice date
    """
    if not invoice_date_val:
        return None, False, 0, 0

    inv_date = None
    if isinstance(invoice_date_val, (date, datetime)):
        inv_date = invoice_date_val if isinstance(invoice_date_val, date) else invoice_date_val.date()
    elif isinstance(invoice_date_val, str):
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%d-%m-%Y"):
            try:
                inv_date = datetime.strptime(invoice_date_val[:10], fmt).date()
                break
            except Exception:
                pass

    if not inv_date:
        return None, False, 0, 0

    terms_lower = str(payment_terms_str or "").strip().lower()
    is_payment_method_legend = (
        "cash" in terms_lower
        and sum(1 for kw in ("cheque", "bank", "card", "credit", "transfer") if kw in terms_lower) >= 2
    )

    if "20th" in terms_lower or "following month" in terms_lower:
        year = inv_date.year
        month = inv_date.month + 1
        if month > 12:
            month = 1
            year += 1
        due_date = date(year, month, 20)
    elif "day" in terms_lower:
        m = re.search(r"(\d+)\s*day", terms_lower) or re.search(r"day[s]?\s*[:\-]?\s*(\d+)", terms_lower)
        days = int(m.group(1)) if m else 30
        due_date = inv_date + timedelta(days=days)
    elif "month" in terms_lower:
        m = re.search(r"(\d+)\s*month", terms_lower)
        months = int(m.group(1)) if m else 1
        due_date = inv_date + timedelta(days=months * 30)
    elif (not is_payment_method_legend) and ("cash" in terms_lower or "immediate" in terms_lower):
        due_date = inv_date
    else:
        # Default credit term: 30 days
        due_date = inv_date + timedelta(days=30)

    today = _colombo_now().date()
    is_overdue = today > due_date
    days_overdue = (today - due_date).days if is_overdue else 0
    days_until_due = (due_date - today).days if not is_overdue else 0

    return due_date.strftime("%Y-%m-%d"), is_overdue, days_overdue, days_until_due


def _get_learned_mappings(supplier_name: Optional[str] = None) -> dict:
    """Return dictionary of {normalized_supplier_part_no: erp_item_code} for a supplier."""
    if not supplier_name:
        return {}
    db = SessionLocal()
    try:
        from app.models import SupplierItemMapping
        mappings = db.query(SupplierItemMapping).filter(
            SupplierItemMapping.supplier_name.ilike(supplier_name.strip())
        ).all()
        return {
            m.supplier_part_no.strip().upper(): m.erp_item_code.strip()
            for m in mappings if m.supplier_part_no and m.erp_item_code
        }
    except Exception as e:
        print(f"Error loading learned mappings for {supplier_name}: {e}")
        return {}
    finally:
        db.close()


def _save_learned_mapping(
    supplier_name: str,
    supplier_part_no: str,
    erp_item_code: str,
    description: Optional[str] = None,
    supplier_id: Optional[str] = None,
):
    """Save or update learned mapping in supplier_item_mappings table."""
    if not supplier_name or not supplier_part_no or not erp_item_code:
        return
    db = SessionLocal()
    try:
        from app.models import SupplierItemMapping
        norm_part = supplier_part_no.strip().upper()
        norm_code = erp_item_code.strip()
        existing = db.query(SupplierItemMapping).filter(
            SupplierItemMapping.supplier_name.ilike(supplier_name.strip()),
            SupplierItemMapping.supplier_part_no == norm_part,
        ).first()
        if existing:
            existing.erp_item_code = norm_code
            if description:
                existing.description = description
            if supplier_id:
                existing.supplier_id = supplier_id
        else:
            new_map = SupplierItemMapping(
                supplier_name=supplier_name.strip(),
                supplier_id=supplier_id,
                supplier_part_no=norm_part,
                erp_item_code=norm_code,
                description=description,
            )
            db.add(new_map)
        db.commit()
    except Exception as e:
        print(f"Error saving learned mapping ({supplier_name}, {supplier_part_no} -> {erp_item_code}): {e}")
        db.rollback()
    finally:
        db.close()


def _normalize_supplier_name_for_match(name: Optional[str]) -> str:
    """Normalize supplier name for fuzzy matching ('&' -> 'AND', strip punctuation, uppercase)."""
    if not name:
        return ""
    s = str(name).upper()
    s = s.replace("&", " AND ")
    s = re.sub(r"[^A-Z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _strip_supplier_corp_suffix(norm_name: str) -> str:
    """Strip common corporate suffixes (PVT LTD, PRIVATE LIMITED, LIMITED, LTD, CO) for base-name comparison."""
    s = norm_name
    for suffix in (
        " PRIVATE LIMITED",
        " PVT LIMITED",
        " PRIVATE LTD",
        " PVT LTD",
        " LIMITED",
        " LTD",
        " COMPANY",
        " CORP",
        " INC",
        " CO",
    ):
        if s.endswith(suffix):
            s = s[: -len(suffix)].strip()
    return s


async def _auto_match_system_supplier(
    ocr_supplier_name: Optional[str], branch: Optional[str] = None
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """
    Match OCR-detected supplier name against Official System Suppliers.
    Returns (supplier_uuid_str, erp_supplier_id_str, canonical_supplier_name) if matched,
    or (None, None, None) if not found in the system supplier list.
    """
    raw = str(ocr_supplier_name or "").strip()
    if not raw or raw.upper() in ("UNKNOWN", "UNKNOWN SUPPLIER", "N/A", "NONE", "NULL", "-"):
        return None, None, None

    target_norm = _normalize_supplier_name_for_match(raw)
    target_base = _strip_supplier_corp_suffix(target_norm)
    if not target_norm or len(target_norm) < 3:
        return None, None, None

    try:
        from app.routers.suppliers import list_suppliers
        all_sups = await list_suppliers(branch=None)
    except Exception as e:
        print(f"Warning: could not fetch system suppliers for auto-match ({e})")
        all_sups = []

    if not all_sups:
        db = SessionLocal()
        try:
            from app.models import Supplier
            rows = db.query(Supplier).all()
            all_sups = [
                type("SupObj", (), {
                    "id": r.id,
                    "name": r.name,
                    "erp_id": None,
                    "branch": None,
                })()
                for r in rows if r.name
            ]
        finally:
            db.close()

    pref_branch = (branch or "").strip().lower()

    def _branch_score(sup_obj) -> int:
        sb = str(getattr(sup_obj, "branch", "") or "").strip().lower()
        if pref_branch and sb == pref_branch:
            return 2
        if sb in ("spareparts", "legacy_old_spareparts"):
            return 1
        return 0

    exact_matches = []
    base_matches = []

    for sup in all_sups:
        s_name = str(getattr(sup, "name", "") or "").strip()
        if not s_name:
            continue
        s_norm = _normalize_supplier_name_for_match(s_name)
        s_base = _strip_supplier_corp_suffix(s_norm)

        if s_norm == target_norm:
            exact_matches.append(sup)
        elif target_base and len(target_base) >= 4 and s_base == target_base:
            base_matches.append(sup)

    candidates = exact_matches if exact_matches else base_matches
    if not candidates:
        return None, None, None

    candidates.sort(key=lambda x: (_branch_score(x), bool(getattr(x, "erp_id", None))), reverse=True)
    best = candidates[0]
    return (
        str(best.id),
        str(getattr(best, "erp_id", "") or "") or None,
        str(best.name).strip(),
    )


def _get_local_po_record(po_number: Optional[str]) -> Optional[dict]:
    """Fetch local Postgres PurchaseOrder metadata (po_data, po_type) by official_po_number or po_number."""
    po_num = str(po_number or "").strip()
    if not po_num:
        return None
    pg_db = SessionLocal()
    try:
        from app.models import PurchaseOrder as PG_PO
        local_po = pg_db.query(PG_PO).filter(
            (PG_PO.official_po_number == po_num) | (PG_PO.po_number == po_num)
        ).first()
        if not local_po or not isinstance(local_po.po_data, dict):
            return None
        return {
            "id": local_po.id,
            "po_data": local_po.po_data,
            "po_type": local_po.po_data.get("po_type") or local_po.po_data.get("mode") or "",
        }
    except Exception:
        return None
    finally:
        pg_db.close()


def _is_immediate_sales_po_data(po_data: Optional[dict]) -> bool:
    if not isinstance(po_data, dict):
        return False
    return po_data.get("po_type") == "IMMEDIATE_SALES" or po_data.get("mode") == "IMMEDIATE_SALES"


def _load_immediate_sales_po_numbers(db_session=None) -> set[str]:
    """Return uppercase set of PO numbers belonging to Immediate Sales POs in PostgreSQL."""
    should_close = db_session is None
    sess = db_session or SessionLocal()
    po_nums: set[str] = set()
    try:
        from app.models import PurchaseOrder as PG_PO
        rows = sess.query(PG_PO.po_number, PG_PO.official_po_number, PG_PO.po_data).all()
        for pn, opn, pd in rows:
            if _is_immediate_sales_po_data(pd):
                for val in (pn, opn):
                    s = str(val or "").strip().upper()
                    if s:
                        po_nums.add(s)
    except Exception:
        pass
    finally:
        if should_close:
            sess.close()
    return po_nums


def _is_immediate_sales_invoice(
    record: Optional[dict],
    erp_po: Optional[dict] = None,
    immediate_po_numbers: Optional[set[str]] = None,
) -> bool:
    """
    Identify whether an invoice belongs to an Immediate Sales PO (excluded from Item Analytics).
    Checks ERP PO flags, stamped GRN metadata, local PurchaseOrder records, and IMM- item codes.
    """
    if isinstance(erp_po, dict) and (erp_po.get("is_immediate_sales") or _is_immediate_sales_po_data(erp_po)):
        return True
    if not isinstance(record, dict):
        return False

    grn = record.get("grn_data") if isinstance(record.get("grn_data"), dict) else {}
    if grn.get("is_immediate_sales") or _is_immediate_sales_po_data(grn):
        return True

    ocr = record.get("ocr_data") if isinstance(record.get("ocr_data"), dict) else {}
    po_num = str(record.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
    if po_num:
        if immediate_po_numbers is not None:
            if po_num.upper() in immediate_po_numbers:
                return True
        else:
            local_po = _get_local_po_record(po_num)
            if local_po and _is_immediate_sales_po_data(local_po.get("po_data")):
                return True

    si = record.get("erp_supplier_invoice_data") if isinstance(record.get("erp_supplier_invoice_data"), dict) else {}
    for item_list in (grn.get("items") or [], si.get("items") or []):
        if isinstance(item_list, list):
            for it in item_list:
                if isinstance(it, dict):
                    c = str(it.get("item_code") or it.get("code") or "").strip().upper()
                    if c.startswith("IMM-"):
                        return True
    return False


def _enrich_erp_po_for_immediate_sales(erp_po: Optional[dict], po_number: Optional[str]) -> Optional[dict]:
    """Attach po_type and structured Immediate Sales fields (part_number, manager_number, vehicle_number, vehicle_model) to an ERP PO payload."""
    if not isinstance(erp_po, dict):
        return erp_po
    local_info = _get_local_po_record(po_number or erp_po.get("po_number"))
    if not local_info:
        return erp_po
    po_data = local_info["po_data"]
    if not _is_immediate_sales_po_data(po_data):
        return erp_po

    erp_po["po_type"] = "IMMEDIATE_SALES"
    erp_po["is_immediate_sales"] = True
    local_items = po_data.get("items") or []

    def _norm_txt(v) -> str:
        return re.sub(r"[^A-Z0-9]", "", str(v or "").upper())

    local_by_code = {}
    for lit in local_items:
        if isinstance(lit, dict) and lit.get("code"):
            local_by_code[_norm_txt(lit.get("code"))] = lit

    erp_items = erp_po.get("items") or []
    for idx, erp_it in enumerate(erp_items):
        if not isinstance(erp_it, dict):
            continue
        ec_norm = _norm_txt(erp_it.get("code"))
        matched_lit = local_by_code.get(ec_norm) if ec_norm else None
        if not matched_lit and len(ec_norm) >= 4:
            for lc_norm, lit in local_by_code.items():
                if lc_norm.startswith(ec_norm) or ec_norm.startswith(lc_norm):
                    matched_lit = lit
                    break
        if not matched_lit and len(erp_items) == len(local_items) and idx < len(local_items) and isinstance(local_items[idx], dict):
            matched_lit = local_items[idx]
        if matched_lit:
            for field in ("part_number", "manager_number", "vehicle_number", "vehicle_model", "item_name", "item", "item_date"):
                if matched_lit.get(field) and not erp_it.get(field):
                    erp_it[field] = matched_lit[field]
            erp_it["po_type"] = "IMMEDIATE_SALES"

    return erp_po


def _build_immediate_sales_erp_code(
    manager_no: str,
    vehicle_no: str,
    item_name: str,
    part_number: str = "",
    used_codes: Optional[set[str]] = None,
) -> str:
    """
    Build a deterministic WebERP-compliant (<=20 char) non-stock item_code for Immediate Sales POs.
    Prefers `IMM-<PART_NUMBER>` when part_number is provided (enables seamless invoice matching and
    clean reuse across repeat orders), falling back to compact `IMM-<MGR>-<VEH>` when blank.
    Guarantees uniqueness within a PO via `-2`, `-3` suffixes while staying strictly <=20 chars.
    """
    def _clean_seg(val: str) -> str:
        s = re.sub(r"[^A-Z0-9-]+", "-", str(val or "").upper()).strip("-")
        return re.sub(r"-{2,}", "-", s)

    clean_part = _clean_seg(part_number)
    if clean_part:
        base = f"IMM-{clean_part}"[:20].rstrip("-")
    else:
        mgr = re.sub(r"[^A-Z0-9]", "", str(manager_no or "").upper())[:7]
        veh = re.sub(r"[^A-Z0-9]", "", str(vehicle_no or "").upper())[:8]
        parts = [p for p in ("IMM", mgr, veh) if p]
        base = "-".join(parts)[:20].rstrip("-")
        if len(base) <= 4:
            item_seg = re.sub(r"[^A-Z0-9]", "", str(item_name or "").upper())[:15]
            base = f"IMM-{item_seg or 'ITEM'}"[:20].rstrip("-")

    if used_codes is None:
        return base

    candidate = base
    suffix_num = 2
    while candidate.upper() in used_codes:
        suf = f"-{suffix_num}"
        candidate = f"{base[: 20 - len(suf)].rstrip('-')}{suf}"
        suffix_num += 1
    used_codes.add(candidate.upper())
    return candidate


def _format_immediate_sales_item(
    raw_item: dict,
    default_date: str,
    used_codes: Optional[set[str]] = None,
) -> dict:
    """Validate and format a single Immediate Sales PO line item with a <=20-char non-stock IMM- code."""
    manager_no = str(raw_item.get("manager_number") or "").strip()
    vehicle_no = str(raw_item.get("vehicle_number") or "").strip()
    item_name = str(raw_item.get("item_name") or raw_item.get("item") or "").strip()
    item_label = str(raw_item.get("item") or item_name).strip()
    part_number = str(raw_item.get("part_number") or "").strip()
    vehicle_model = str(raw_item.get("vehicle_model") or "").strip()
    raw_item_date = str(raw_item.get("item_date") or "").strip()
    item_date = _normalize_date_str(raw_item_date or default_date)

    if not manager_no or not vehicle_no or not item_name:
        raise HTTPException(
            status_code=400,
            detail="Each Immediate Sales item requires Manager Number, Vehicle Number, and Item Name.",
        )

    qty = float(raw_item.get("ordered_qty") if raw_item.get("ordered_qty") is not None else raw_item.get("qty") or 0)
    unit_price = float(raw_item.get("unit_price") if raw_item.get("unit_price") is not None else raw_item.get("price") or 0)
    if qty <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be greater than 0 for every Immediate Sales line item.")
    if unit_price < 0:
        raise HTTPException(status_code=400, detail="Unit price cannot be negative.")

    code_val = _build_immediate_sales_erp_code(
        manager_no, vehicle_no, item_label, part_number, used_codes=used_codes
    )
    job_ref = f"{manager_no} / {vehicle_no} / {item_label}"
    desc_parts = [job_ref]
    if part_number:
        desc_parts.append(f"Part: {part_number}")
    if vehicle_model:
        desc_parts.append(f"Model: {vehicle_model}")
    if item_date:
        desc_parts.append(item_date)
    description_val = " | ".join(desc_parts)

    return {
        "code": code_val,
        "name": description_val,
        "manager_number": manager_no,
        "vehicle_number": vehicle_no,
        "item_name": item_name,
        "item": item_label,
        "part_number": part_number,
        "vehicle_model": vehicle_model,
        "item_date": item_date,
        "ordered_qty": int(qty) if qty.is_integer() else qty,
        "unit_price": unit_price,
        "item_type": "L",
        "is_new_item": False,
        "non_stock": True,
        "immediate_sale": True,
    }


def _format_immediate_sales_items(raw_items: list, default_date: str) -> list[dict]:
    """Format all Immediate Sales PO items together so every line receives a unique <=20-char IMM- code."""
    used_codes: set[str] = set()
    return [
        _format_immediate_sales_item(
            it.model_dump() if hasattr(it, "model_dump") else dict(it),
            default_date,
            used_codes=used_codes,
        )
        for it in (raw_items or [])
    ]


def _get_learned_mappings_for_invoice(
    record: Optional[dict], erp_po: Optional[dict] = None
) -> dict:
    """Merge learned supplier_part_no -> erp_item_code mappings for an invoice's supplier."""
    ocr_data = (record or {}).get("ocr_data") or {}
    candidates = []
    for raw_name in (
        ocr_data.get("supplier"),
        (erp_po or {}).get("supplier"),
        (erp_po or {}).get("supplier_name"),
    ):
        name = str(raw_name or "").strip()
        if name and name.lower() not in {c.lower() for c in candidates}:
            candidates.append(name)

    merged: dict = {}
    for sup_name in candidates:
        merged.update(_get_learned_mappings(sup_name))
    return merged


def _visual_canonical_text(val: str) -> str:
    """Map OCR look-alike letters/digits while preserving spaces and punctuation for boundary regexes."""
    trans = str.maketrans({"O": "0", "I": "1", "L": "1", "S": "5", "B": "8", "Z": "2"})
    return str(val or "").upper().translate(trans)


def _contains_code_bounded(haystack: Optional[str], po_code: Optional[str], visual: bool = False) -> bool:
    """
    Check whether a KTH PO item code appears as a standalone token inside plain free text
    (no brackets required). Supports separator variations (-, /, ., _, (, ), =, [, ], spaces)
    and optional R/L suffix, while preventing partial collisions like 'C-110' matching 'C-1100' or 'XC-110'.
    """
    code_norm = re.sub(r"[^A-Z0-9]", "", str(po_code or "").upper())
    min_len = 4 if visual else 3
    if len(code_norm) < min_len:
        return False

    text_up = str(haystack or "").upper()
    if not text_up.strip():
        return False

    # Direct boundary-safe literal check for verbatim ERP stock codes containing punctuation
    # (e.g. 'TOYOTA10W30(1L)', '00803-(555)', '1M=CAK4553')
    if not visual:
        raw_trimmed = str(po_code or "").strip().upper()
        if raw_trimmed and re.search(r"[^A-Z0-9\s\-/._]", raw_trimmed):
            raw_pat = rf"(?<![A-Z0-9]){re.escape(raw_trimmed)}(?![A-Z0-9]|\.\d)"
            if re.search(raw_pat, text_up):
                return True

    if visual:
        code_norm = _visual_canonical_text(code_norm)
        text_up = _visual_canonical_text(text_up)
        rl_suffix = r"(?:[\s\-/._]{0,2}(?:R\s*/?\s*1|1\s*/?\s*R))?" if len(code_norm) >= 4 else ""
    else:
        rl_suffix = r"(?:[\s\-/._]{0,2}(?:R\s*/?\s*L|L\s*/?\s*R))?" if len(code_norm) >= 4 else ""

    sep_pat = r"[\s\-/._()=\[\]]{0,3}".join(re.escape(ch) for ch in code_norm)
    pattern = rf"(?<![A-Z0-9]){sep_pat}{rl_suffix}(?![A-Z0-9]|\.\d|[\)\]][A-Z0-9])"
    return bool(re.search(pattern, text_up))


def _is_numeric_or_serial_header(header_lower: str) -> bool:
    """Identify numeric/index columns that should NOT be scanned for embedded KTH item codes."""
    h = str(header_lower or "").strip().lower()
    if not h:
        return False
    if h in ("#", "no", "no.", "sr", "sr.", "s.no", "s/n", "sl", "sl.", "line", "ln", "qty", "quantity", "uom", "unit", "units", "pcs", "cts", "cts.", "cents", "rs", "rs.", "lkr", "@", "dis", "disc", "disc%"):
        return True
    if any(
        kw in h
        for kw in (
            "qty",
            "quantity",
            "price",
            "rate",
            "cost",
            "disc",
            "dis.%",
            "dis%",
            "amount",
            "total",
            "value",
            "tax",
            "vat",
            "net",
            "gross",
            "subtotal",
        )
    ):
        return True
    if h.startswith("rs.") or h.startswith("rs ") or h.startswith("@"):
        return True
    return False


def _detect_invoice_table_columns(headers: list) -> dict:
    """Consistent column detection across matching, validation, and sync."""
    h_low = [str(h or "").lower().strip() for h in headers]
    code_idx = next((i for i, h in enumerate(h_low) if "part" in h or "code" in h or "sku" in h), -1)
    if code_idx == -1:
        code_idx = next((i for i, h in enumerate(h_low) if ("item" in h and "desc" not in h) or "ref" in h), -1)
    desc_idx = next((i for i, h in enumerate(h_low) if "desc" in h or "name" in h or "particular" in h), -1)
    qty_idx = next((i for i, h in enumerate(h_low) if h == "qty" or "qty" in h or "quantity" in h), -1)
    price_idx = next((i for i, h in enumerate(h_low) if "discounted" in h or "net price" in h or "net rate" in h), -1)
    if price_idx == -1:
        price_idx = next(
            (
                i for i, h in enumerate(h_low)
                if ("price" in h or "rate" in h or "unit price" in h or "unit rate" in h or "unit cost" in h or h == "@" or h.startswith("@"))
                and "discounted" not in h
            ),
            -1,
        )
    amount_idx = next(
        (i for i, h in enumerate(h_low) if "amount" in h or "total" in h or "value" in h or h in ("rs", "rs.", "lkr") or h.startswith("rs.") or h.startswith("rs ")),
        -1,
    )
    cts_idx = next((i for i, h in enumerate(h_low) if h in ("cts", "cts.", "cents")), -1)
    disc_idx = next(
        (
            i for i, h in enumerate(h_low)
            if ("disc" in h or "dis%" in h or "dis.%" in h or h == "dis") and "discounted" not in h
        ),
        -1,
    )
    text_indices = [
        i for i, h in enumerate(h_low)
        if not _is_numeric_or_serial_header(h)
    ]
    return {
        "headers_lower": h_low,
        "code_idx": code_idx,
        "desc_idx": desc_idx,
        "qty_idx": qty_idx,
        "price_idx": price_idx,
        "amount_idx": amount_idx,
        "cts_idx": cts_idx,
        "disc_idx": disc_idx,
        "text_indices": text_indices,
    }


def _match_invoice_item_to_erp_po(
    inv_code: Optional[str],
    inv_desc: Optional[str],
    erp_po_items: list,
    learned_mappings: Optional[dict] = None,
    extra_texts: Optional[list] = None,
) -> Optional[dict]:
    """
    Unified Tier 0-3 linker between an invoice line item and ERP PO items (all PO types:
    Warehouse, Immediate Sales, etc.).
      Tier 0: Learned supplier part_no -> KTH PO code mapping
      Tier 1: Exact normalized or OCR visual look-alike code match
      Tier 2: Word/token-bounded PO code search across Description & all non-numeric row text cells
              (plain free text — no brackets required; prevents 'C-110' matching 'C-1100'; supports 3-char codes)
      Tier 3: Safe fallbacks (R/L base equality, glued brand prefix >=5 chars, Immediate Sales PO desc/single-item)
    """
    if not erp_po_items:
        return None

    def _norm(val) -> str:
        return re.sub(r"[^A-Z0-9]", "", str(val or "").upper())

    def _strip_rl_suffix(norm_c: str) -> str:
        if len(norm_c) > 5 and norm_c.endswith("RL"):
            return norm_c[:-2]
        return norm_c

    raw_code_str = str(inv_code or "").strip()
    c_norm = _norm(raw_code_str)

    # Ignore 1-2 digit row numbers (e.g. "1", "2") when OCR places the line index into code
    if c_norm.isdigit() and len(c_norm) <= 2:
        c_norm = ""

    c_vis = _visual_canonical_code(c_norm) if c_norm else ""
    c_base = _strip_rl_suffix(c_norm)

    # Sort PO items by normalized code length descending so longer, more specific PO codes match first
    sorted_po_items = sorted(
        [it for it in erp_po_items if isinstance(it, dict) and _norm(it.get("code"))],
        key=lambda it: len(_norm(it.get("code"))),
        reverse=True,
    )
    items_with_part = sorted(
        [it for it in erp_po_items if isinstance(it, dict) and len(_norm(it.get("part_number"))) >= 3],
        key=lambda it: len(_norm(it.get("part_number"))),
        reverse=True,
    )

    # Tier 0: Auto-learned supplier part number mapping (supplier_item_mappings)
    if learned_mappings and c_norm:
        raw_upper = raw_code_str.upper()
        mapped_erp_code = learned_mappings.get(raw_upper)
        if not mapped_erp_code:
            for k, v in learned_mappings.items():
                if _norm(k) == c_norm:
                    mapped_erp_code = v
                    break
        if mapped_erp_code:
            mapped_norm = _norm(mapped_erp_code)
            for erp_it in sorted_po_items:
                if _norm(erp_it.get("code")) == mapped_norm:
                    return erp_it

    # Tier 1: Exact normalized or OCR visual canonical code match
    if c_norm:
        for erp_it in sorted_po_items:
            ec = _norm(erp_it.get("code"))
            ec_vis = _visual_canonical_code(ec)
            if c_norm == ec or (len(c_norm) >= 4 and c_vis and c_vis == ec_vis):
                return erp_it
        for erp_it in items_with_part:
            pn = _norm(erp_it.get("part_number"))
            pn_vis = _visual_canonical_code(pn)
            if c_norm == pn or (len(c_norm) >= 4 and c_vis and c_vis == pn_vis):
                return erp_it

    # Tier 2: Word/token-bounded PO code scan across Description, all extra row text cells, and multi-word code
    search_texts = []
    for t in [inv_desc, *(extra_texts or []), raw_code_str if c_norm else ""]:
        ts = str(t or "").strip()
        if ts and ts not in search_texts:
            search_texts.append(ts)

    if search_texts:
        # Pass 2a: Exact word-bounded match (supports >= 3-char KTH codes, plain text without brackets)
        for erp_it in sorted_po_items:
            po_code = erp_it.get("code")
            if any(_contains_code_bounded(txt, po_code, visual=False) for txt in search_texts):
                return erp_it
        for erp_it in items_with_part:
            pn_raw = erp_it.get("part_number")
            if any(_contains_code_bounded(txt, pn_raw, visual=False) for txt in search_texts):
                return erp_it

        # Pass 2b: OCR visual look-alike word-bounded match (min 4 chars)
        for erp_it in sorted_po_items:
            po_code = erp_it.get("code")
            if any(_contains_code_bounded(txt, po_code, visual=True) for txt in search_texts):
                return erp_it
        for erp_it in items_with_part:
            pn_raw = erp_it.get("part_number")
            if any(_contains_code_bounded(txt, pn_raw, visual=True) for txt in search_texts):
                return erp_it

    # Tier 3: Safe fallbacks (R/L stripped base equality, glued brand prefix >=5 chars, Immediate Sales PO desc)
    if c_norm and len(c_norm) >= 4:
        for erp_it in sorted_po_items:
            ec = _norm(erp_it.get("code"))
            if len(ec) < 4:
                continue
            ec_base = _strip_rl_suffix(ec)
            if c_base and ec_base and c_base == ec_base:
                return erp_it
            # Glued brand prefix (e.g. '555SEN581' ending in 'SEN581') — require >=5 chars & at least one letter
            if len(ec) >= 5 and re.search(r"[A-Z]", ec) and (c_norm.endswith(ec) or (len(ec_base) >= 5 and c_base.endswith(ec_base))):
                return erp_it

        for erp_it in items_with_part:
            pn = _norm(erp_it.get("part_number"))
            pn_base = _strip_rl_suffix(pn)
            if len(pn) >= 4 and c_base and pn_base and c_base == pn_base:
                return erp_it

        # PO description contains invoice code word-bounded (Immediate Sales POs where part no is in PO item name)
        for erp_it in erp_po_items:
            if not isinstance(erp_it, dict):
                continue
            po_name = erp_it.get("name")
            if po_name and (_contains_code_bounded(po_name, raw_code_str, visual=False) or _contains_code_bounded(po_name, raw_code_str, visual=True)):
                return erp_it

    # Tier 3b: 1-to-1 single-item Immediate Sales PO token overlap fallback
    if len(erp_po_items) == 1 and isinstance(erp_po_items[0], dict):
        single_it = erp_po_items[0]
        if single_it.get("po_type") == "IMMEDIATE_SALES" or single_it.get("part_number") or single_it.get("manager_number"):
            inv_tokens = [t for t in re.split(r"[^A-Z0-9]+", " ".join(search_texts).upper()) if len(t) >= 3]
            po_haystack = " ".join(
                str(single_it.get(k) or "")
                for k in ("code", "name", "part_number", "item_name", "item")
            ).upper()
            if any(tok in po_haystack for tok in inv_tokens):
                return single_it

    return None


def _validate_invoice_items_linked_to_po(
    ocr_data: dict, erp_po: dict, learned_mappings: Optional[dict] = None
) -> list:
    """
    Verify that every line item present on the invoice links to an item in the ERP PO.
    PO items missing from the invoice are allowed (partial deliveries),
    but unlinked invoice items are returned as a list of dicts.
    """
    erp_po_items = (erp_po or {}).get("items") or []
    unlinked = []

    if ocr_data.get("table_headers") and ocr_data.get("table_rows"):
        cols = _detect_invoice_table_columns(ocr_data["table_headers"])
        code_idx = cols["code_idx"]
        desc_idx = cols["desc_idx"]
        text_indices = cols["text_indices"]

        for r_idx, row in enumerate(ocr_data.get("table_rows") or []):
            cells = row.get("cells") or []
            raw_code = str(cells[code_idx]).strip() if (0 <= code_idx < len(cells)) else ""
            desc = str(cells[desc_idx]).strip() if (0 <= desc_idx < len(cells)) else ""
            extra_texts = [
                str(cells[i]).strip()
                for i in text_indices
                if i < len(cells) and i not in (code_idx, desc_idx) and str(cells[i] or "").strip()
            ]
            if not raw_code and not desc and not extra_texts:
                continue

            matched = _match_invoice_item_to_erp_po(
                raw_code,
                desc,
                erp_po_items,
                learned_mappings=learned_mappings,
                extra_texts=extra_texts,
            )
            if not matched:
                unlinked.append({
                    "row_number": r_idx + 1,
                    "code": raw_code,
                    "description": desc or (extra_texts[0] if extra_texts else ""),
                })
    else:
        for r_idx, item in enumerate(ocr_data.get("item_list") or []):
            raw_code = str(item.get("code") or "").strip()
            desc = str(item.get("name") or "").strip()
            extra_texts = [
                str(item.get(k) or "").strip()
                for k in ("oem_number", "part_no", "part_number", "remarks")
                if str(item.get(k) or "").strip()
            ]
            if not raw_code and not desc and not extra_texts:
                continue
            matched = _match_invoice_item_to_erp_po(
                raw_code,
                desc,
                erp_po_items,
                learned_mappings=learned_mappings,
                extra_texts=extra_texts,
            )
            if not matched:
                unlinked.append({
                    "row_number": r_idx + 1,
                    "code": raw_code,
                    "description": desc,
                })

    return unlinked


def _sync_item_list_from_table(ocr_data: dict) -> dict:
    """Keep ocr_data['item_list'] synchronized with edited table_headers / table_rows."""
    if not isinstance(ocr_data, dict):
        return ocr_data
    headers = ocr_data.get("table_headers")
    rows = ocr_data.get("table_rows")
    if not (isinstance(headers, list) and headers and isinstance(rows, list) and rows):
        return ocr_data

    cols = _detect_invoice_table_columns(headers)
    h_low = cols["headers_lower"]
    code_idx = cols["code_idx"]
    desc_idx = cols["desc_idx"]
    qty_idx = cols["qty_idx"]
    price_idx = cols["price_idx"]
    amount_idx = cols["amount_idx"]
    cts_idx = cols["cts_idx"]
    disc_idx = cols["disc_idx"]

    def _pnum(val) -> float:
        if isinstance(val, (int, float)):
            return float(val)
        try:
            return float(str(val or "").replace(",", "").strip() or 0.0)
        except ValueError:
            return 0.0

    existing_items = ocr_data.get("item_list") if isinstance(ocr_data.get("item_list"), list) else []
    synced_items = []
    for r_idx, row in enumerate(rows):
        cells = row.get("cells") or []
        base_item = dict(existing_items[r_idx]) if r_idx < len(existing_items) and isinstance(existing_items[r_idx], dict) else {}
        code_val = str(cells[code_idx]).strip() if (0 <= code_idx < len(cells)) else str(base_item.get("code") or "").strip()
        desc_val = str(cells[desc_idx]).strip() if (0 <= desc_idx < len(cells)) else str(base_item.get("name") or "").strip()
        qty_val = _pnum(cells[qty_idx]) if (0 <= qty_idx < len(cells)) else _pnum(base_item.get("quantity", 1))
        raw_price = _pnum(cells[price_idx]) if (0 <= price_idx < len(cells)) else _pnum(base_item.get("unit_price", 0))
        price_val = raw_price
        is_net = price_idx != -1 and ("discounted" in h_low[price_idx] or "net" in h_low[price_idx])
        if not is_net and 0 <= disc_idx < len(cells):
            disc = _pnum(cells[disc_idx])
            if "%" in h_low[disc_idx]:
                price_val = raw_price * (1.0 - disc / 100.0)
            else:
                price_val = raw_price - disc
        amt_val = _pnum(cells[amount_idx]) if (0 <= amount_idx < len(cells)) else qty_val * price_val
        if 0 <= cts_idx < len(cells) and amount_idx >= 0 and amt_val == int(amt_val):
            cts_v = _pnum(cells[cts_idx])
            if cts_v > 0:
                amt_val = round(amt_val + (cts_v / 100.0 if cts_v >= 1 else cts_v), 2)

        base_item.update({
            "code": code_val,
            "name": desc_val,
            "quantity": qty_val,
            "unit_price": round(price_val, 4),
            "line_total": round(amt_val, 2),
        })
        synced_items.append(base_item)

    ocr_data["item_list"] = synced_items
    return ocr_data


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/v2/supplier-item-mappings")
async def get_supplier_item_mappings(
    supplier_name: Optional[str] = None,
    current_user: User = Depends(get_current_user),
):
    """Return learned supplier part number to ERP item code mappings."""
    db = SessionLocal()
    try:
        from app.models import SupplierItemMapping
        query = db.query(SupplierItemMapping)
        if supplier_name:
            query = query.filter(SupplierItemMapping.supplier_name.ilike(f"%{supplier_name.strip()}%"))
        records = query.order_by(SupplierItemMapping.created_at.desc()).all()
        return [
            {
                "id": str(r.id),
                "supplier_name": r.supplier_name,
                "supplier_id": r.supplier_id,
                "supplier_part_no": r.supplier_part_no,
                "erp_item_code": r.erp_item_code,
                "description": r.description,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in records
        ]
    finally:
        db.close()


@router.post("/v2/supplier-item-mappings")
async def create_supplier_item_mapping(payload: dict, current_user: User = Depends(get_current_user)):
    """Manually add or update a supplier part mapping."""
    sup_name = payload.get("supplier_name")
    part_no = payload.get("supplier_part_no")
    erp_code = payload.get("erp_item_code")
    desc = payload.get("description")
    sup_id = payload.get("supplier_id")
    if not sup_name or not part_no or not erp_code:
        raise HTTPException(status_code=422, detail="supplier_name, supplier_part_no, and erp_item_code are required.")
    _save_learned_mapping(sup_name, part_no, erp_code, description=desc, supplier_id=sup_id)
    return {"status": "success", "message": f"Mapping saved: {part_no} -> {erp_code} for {sup_name}"}

@router.get("/v2/supplier-invoices")
async def list_supplier_invoices(
    page: Optional[int] = None,
    limit: Optional[int] = None,
    status: Optional[str] = None,
    current_user: User = Depends(get_current_user)
):
    """
    Return V2 supplier invoice records, newest first.
    If page and limit are provided, returns paginated dict:
      {"items": [...], "total": int, "page": int, "pages": int}
    If page/limit are omitted, returns raw list for 100% backward compatibility.
    """
    branch = get_branch_from_username(current_user.username)
    all_invoices = _load_db()
    if branch:
        all_invoices = [inv for inv in all_invoices if inv.get("branch") == branch]

    if status:
        stat_upper = status.strip().upper()
        all_invoices = [
            inv for inv in all_invoices
            if (inv.get("approval_status") or "").upper() == stat_upper
            or (inv.get("ocr_status") or "").upper() == stat_upper
            or (inv.get("payment_status") or "").upper() == stat_upper
        ]

    if page is not None and limit is not None:
        p = max(page, 1)
        lim = max(limit, 1)
        total = len(all_invoices)
        pages = (total + lim - 1) // lim if total > 0 else 1
        start = (p - 1) * lim
        end = start + lim
        items = all_invoices[start:end]
        return {
            "items": items,
            "total": total,
            "page": p,
            "pages": pages,
        }

    return all_invoices


# ---------------------------------------------------------------------------
# Company Purchase Orders  (read from company_purchase_orders.json)
# These are the company's own POs — completely separate from supplier invoices.
# ---------------------------------------------------------------------------

def _load_company_pos() -> list:
    db = SessionLocal()
    try:
        pos = db.query(PurchaseOrder).filter(PurchaseOrder.is_draft == False).all()
        result = []
        for po in pos:
            items = []
            for item in po.items:
                items.append({
                    "code": item.item_code,
                    "ordered_qty": item.ordered_qty,
                    "unit_price": float(item.unit_price) if item.unit_price else 0.0
                })
            result.append({
                "po_number": po.po_number,
                "status": po.sync_status,
                "order_date": str(po.order_date) if po.order_date else None,
                "items": items
            })
        return result
    finally:
        db.close()


@router.get("/v2/company-pos")
async def list_company_pos(current_user: User = Depends(get_current_user)):
    """Return all company purchase orders."""
    return _load_company_pos()


@router.get("/v2/company-pos/{po_number}")
async def get_company_po(po_number: str, current_user: User = Depends(get_current_user)):
    """Return a single company PO by its PO number."""
    pos = _load_company_pos()
    po = next(
        (p for p in pos if p.get("po_number", "").strip().upper() == po_number.strip().upper()),
        None
    )
    if not po:
        raise HTTPException(status_code=404, detail=f"PO '{po_number}' not found.")
    return po


async def _generate_next_system_invoice_no(db=None, sbu: Optional[str] = None) -> str:
    """Generate next sequential unique System Supplier Invoice number (e.g. SI000425), checking WebERP to avoid collisions."""
    from app.models import SystemSupplierInvoice
    from app.database import SessionLocal
    from app.services.erp_adapter import fetch_supplier_invoice_by_number
    own_session = False
    if db is None or isinstance(db, str):
        db = SessionLocal()
        own_session = True
    try:
        max_num = 0
        try:
            rows = db.query(SystemSupplierInvoice.invoice_no).all()
            for (inv_no,) in rows:
                if inv_no:
                    m = re.search(r"(\d+)", str(inv_no))
                    if m:
                        val = int(m.group(1))
                        if val > max_num:
                            max_num = val
        except Exception:
            pass

        next_num = max(max_num + 1, 1001)

        # Proactively probe WebERP watermark with exponential stepping + binary search to guarantee collision-free sequence
        step = 1
        while True:
            remote_chk = await fetch_supplier_invoice_by_number(f"SI{next_num:06d}", sbu=sbu)
            if remote_chk and remote_chk.get("status") == "success":
                next_num += step
                step = min(step * 2, 50)
            else:
                if step > 1:
                    low = next_num - step
                    high = next_num
                    while low <= high:
                        mid = (low + high) // 2
                        m_res = await fetch_supplier_invoice_by_number(f"SI{mid:06d}", sbu=sbu)
                        if m_res and m_res.get("status") == "success":
                            low = mid + 1
                        else:
                            high = mid - 1
                    next_num = low
                break

        candidate = f"SI{next_num:06d}"
        while True:
            # Check local DB
            exists_local = db.query(SystemSupplierInvoice).filter(SystemSupplierInvoice.invoice_no == candidate).first()
            if exists_local:
                next_num += 1
                candidate = f"SI{next_num:06d}"
                continue
            
            # Double check WebERP supptrans table directly
            try:
                remote_inv = await fetch_supplier_invoice_by_number(candidate, sbu=sbu)
                if remote_inv and remote_inv.get("status") == "success":
                    next_num += 1
                    candidate = f"SI{next_num:06d}"
                    continue
            except Exception:
                pass
            break

        return candidate
    finally:
        if own_session:
            db.close()


@router.post("/v2/supplier-invoices/{invoice_id}/sync-to-erp")
async def sync_to_erp(invoice_id: str, request: Request = None, current_user: User = Depends(get_current_user)):
    """
    Sync the accepted OCR data to the ERP.
    This fetches the PO, compares, sends adjustments, and creates a GRN.
    """
    actor_user = (
        getattr(current_user, "username", None)
        or _extract_optional_username(request)
        or "Auto Sync"
    )
    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record or record.get("ocr_status") not in ("DONE", "ACCEPTED"):
        raise HTTPException(status_code=400, detail="Invoice must be accepted before syncing.")
    _assert_branch_access(record.get("branch"), current_user)

    ocr_data = record.get("ocr_data") or {}

    # Ensure Official System Supplier is assigned (auto-match if possible, otherwise enforce validation)
    if not record.get("supplier_id"):
        sup_id, erp_sup_id, sup_canonical = await _auto_match_system_supplier(
            ocr_data.get("supplier"), record.get("branch")
        )
        if sup_id:
            record["supplier_id"] = sup_id
            record["erp_supplier_id"] = erp_sup_id
            if sup_canonical:
                ocr_data["supplier"] = sup_canonical
                record["ocr_data"] = ocr_data
            db[idx] = record
            _save_single_record(record)
        else:
            raise HTTPException(
                status_code=422,
                detail="Official System Supplier is required. Please select an Official System Supplier before syncing to ERP.",
            )

    po_number = str(ocr_data.get("po_number") or "").strip()
    if not po_number or po_number.lower() in ("", "null", "n/a", "none"):
        raise HTTPException(status_code=400, detail="No PO number found to sync against.")

    try:
        erp_po = await fetch_po_by_number(po_number)
        if not erp_po:
            raise HTTPException(status_code=404, detail="ERP PO not found.")
        erp_po = _enrich_erp_po_for_immediate_sales(erp_po, po_number)
        is_immediate_sales_po = bool(erp_po.get("is_immediate_sales"))

        def normalize(code):
            return re.sub(r'[^A-Z0-9]', '', str(code or '').upper())

        def parse_number(val):
            if isinstance(val, (int, float)):
                return float(val)
            if isinstance(val, str):
                try:
                    return float(val.replace(',', ''))
                except ValueError:
                    return 0.0
            return 0.0

        def _apply_header_discount_proration(ocr_dict: dict, items_list: list) -> float:
            """Proportionally allocate invoice-level footer discount onto line prices/amounts so GRN/SI match payable grand_total."""
            if not items_list:
                return 0.0
            try:
                hd_raw = float(ocr_dict.get("header_discount") or 0.0)
            except (TypeError, ValueError):
                hd_raw = 0.0
            try:
                gt_val = float(ocr_dict.get("grand_total") or 0.0)
            except (TypeError, ValueError):
                gt_val = 0.0
            if hd_raw <= 0 or gt_val <= 0:
                return 0.0

            gross_sum = sum(float(it.get("amount") or 0.0) for it in items_list)
            hd_type = str(ocr_dict.get("header_discount_type") or "").upper()
            hd_note = str(ocr_dict.get("header_discount_note") or "")
            is_pct = (
                (hd_type == "PERCENT" or "%" in str(ocr_dict.get("header_discount") or "") or (f"{hd_raw:g}%" in re.sub(r"\s+", "", hd_note)))
                and hd_raw < 100
            )
            hd_amt = (gross_sum * hd_raw / 100.0) if is_pct else hd_raw
            if gross_sum <= gt_val + 1.0 or abs((gross_sum - hd_amt) - gt_val) > 2.0:
                return 0.0

            ratio = gt_val / gross_sum
            running = 0.0
            last_nonzero_idx = max((idx for idx, it in enumerate(items_list) if float(it.get("amount") or 0) > 0), default=-1)
            for idx, it in enumerate(items_list):
                qty_f = float(it.get("quantity") or 0.0)
                orig_amt = float(it.get("amount") or 0.0)
                if orig_amt <= 0:
                    continue
                if idx == last_nonzero_idx:
                    new_amt = round(gt_val - running, 2)
                else:
                    new_amt = round(orig_amt * ratio, 2)
                    running += new_amt
                it["gross_unit_price"] = it.get("unit_price", 0.0)
                it["gross_amount"] = orig_amt
                it["amount"] = new_amt
                if qty_f > 0:
                    it["unit_price"] = round(new_amt / qty_f, 4)
            return round(gross_sum - gt_val, 2)

        erp_po_items_list = erp_po.get("items", []) or []
        learned_mappings = _get_learned_mappings_for_invoice(record, erp_po)

        # Guard: every line item on the invoice must link to a PO item (partial delivery missing PO items is allowed)
        unlinked_items = _validate_invoice_items_linked_to_po(
            ocr_data, erp_po, learned_mappings=learned_mappings
        )
        if unlinked_items:
            summary_rows = ", ".join(
                f"Row #{u['row_number']} ({u['code'] or u['description'] or 'Unknown'})"
                for u in unlinked_items[:6]
            )
            extra_note = f" and {len(unlinked_items) - 6} more" if len(unlinked_items) > 6 else ""
            raise HTTPException(
                status_code=422,
                detail=f"Cannot sync to ERP: {len(unlinked_items)} invoice item(s) are not linked to PO {po_number}: {summary_rows}{extra_note}.",
            )

        extracted_items = []
        if ocr_data.get("table_headers") and ocr_data.get("table_rows"):
            cols = _detect_invoice_table_columns(ocr_data["table_headers"])
            headers = cols["headers_lower"]
            code_idx = cols["code_idx"]
            qty_idx = cols["qty_idx"]
            price_idx = cols["price_idx"]
            desc_idx = cols["desc_idx"]
            amount_idx = cols["amount_idx"]
            cts_idx = cols["cts_idx"]
            disc_idx = cols["disc_idx"]
            text_indices = cols["text_indices"]

            for row in ocr_data["table_rows"]:
                cells = row.get("cells", [])
                raw_code = str(cells[code_idx]).strip() if (code_idx >= 0 and code_idx < len(cells)) else ""
                desc = str(cells[desc_idx]).strip() if (desc_idx >= 0 and desc_idx < len(cells)) else ""
                extra_texts = [
                    str(cells[i]).strip()
                    for i in text_indices
                    if i < len(cells) and i not in (code_idx, desc_idx) and str(cells[i] or "").strip()
                ]

                # Unified Tier 0-3 linker against ERP PO items
                matched_po_it = _match_invoice_item_to_erp_po(
                    raw_code,
                    desc,
                    erp_po_items_list,
                    learned_mappings=learned_mappings,
                    extra_texts=extra_texts,
                )
                if matched_po_it and matched_po_it.get("code"):
                    code = str(matched_po_it.get("code")).strip()
                else:
                    code = raw_code
                    if not code and desc:
                        code = desc[:20].strip()

                if code or desc:
                    qty = parse_number(cells[qty_idx]) if qty_idx >= 0 and qty_idx < len(cells) else 1
                    raw_price = parse_number(cells[price_idx]) if price_idx >= 0 and price_idx < len(cells) else 0
                    
                    price = raw_price
                    # If we fell back to unit price (not net price) and a discount is present, calculate it
                    is_net_price = price_idx != -1 and ('discounted' in headers[price_idx] or 'net' in headers[price_idx])
                    if not is_net_price and disc_idx != -1 and disc_idx < len(cells):
                        disc = parse_number(cells[disc_idx])
                        if '%' in headers[disc_idx]:
                            price = raw_price * (1.0 - (disc / 100.0))
                        else:
                            price = raw_price - disc
                            
                    amount = parse_number(cells[amount_idx]) if amount_idx >= 0 and amount_idx < len(cells) else qty * price
                    if cts_idx >= 0 and cts_idx < len(cells) and amount_idx >= 0 and amount == int(amount):
                        cts_val = parse_number(cells[cts_idx])
                        if cts_val > 0:
                            amount = round(amount + (cts_val / 100.0 if cts_val >= 1 else cts_val), 2)
                    extracted_items.append({
                        "code": str(code),
                        "raw_invoice_code": str(raw_code or code),
                        "matched_po": bool(matched_po_it),
                        "name": desc,
                        "quantity": qty,
                        "unit_price": price,
                        "amount": amount
                    })
        else:
            for item in ocr_data.get("item_list", []):
                raw_price = parse_number(item.get("unit_price", 0))
                disc = parse_number(item.get("line_discount", 0))
                disc_type = item.get("line_discount_type")
                if disc_type == 'PERCENT' or (not disc_type and disc > 0):
                    price = raw_price * (1.0 - (disc / 100.0))
                elif disc_type == 'AMOUNT':
                    price = raw_price - disc
                else:
                    price = raw_price

                raw_code = str(item.get("code") or "").strip()
                desc = str(item.get("name") or "").strip()
                extra_texts = [
                    str(item.get(k) or "").strip()
                    for k in ("oem_number", "part_no", "part_number", "remarks")
                    if str(item.get(k) or "").strip()
                ]
                matched_po_it = _match_invoice_item_to_erp_po(
                    raw_code,
                    desc,
                    erp_po_items_list,
                    learned_mappings=learned_mappings,
                    extra_texts=extra_texts,
                )
                resolved_code = str(matched_po_it.get("code")).strip() if (matched_po_it and matched_po_it.get("code")) else raw_code

                extracted_items.append({
                    "code": resolved_code,
                    "raw_invoice_code": raw_code or resolved_code,
                    "matched_po": bool(matched_po_it),
                    "name": desc,
                    "quantity": parse_number(item.get("quantity", 0)),
                    "unit_price": price,
                    "amount": parse_number(item.get("line_total", 0))
                })

        header_discount_prorated = _apply_header_discount_proration(ocr_data, extracted_items)

        # Consolidate duplicate SKU lines on the same invoice (e.g. paid qty + 0-price FOC/bonus qty)
        # under LKAS 2 / IAS 2 blended net landed cost so PO adjustment, GRN stock, and SI amount
        # reconcile to exact delivered quantity and invoice grand total without row overwrites.
        consolidated_items = []
        by_norm_code: dict[str, dict] = {}
        for item in extracted_items:
            c_norm = normalize(item.get("code"))
            q_val = float(item.get("quantity") or 0.0)
            p_val = float(item.get("unit_price") or 0.0)
            a_val = float(item.get("amount") if item.get("amount") is not None else (q_val * p_val))
            raw_c = str(item.get("raw_invoice_code") or "").strip()
            if c_norm and c_norm in by_norm_code:
                existing = by_norm_code[c_norm]
                existing["quantity"] = round(float(existing["quantity"]) + q_val, 4)
                existing["amount"] = round(float(existing["amount"]) + a_val, 2)
                if raw_c and raw_c not in existing.setdefault("raw_invoice_codes", []):
                    existing["raw_invoice_codes"].append(raw_c)
                if p_val <= 0 and a_val <= 0 and q_val > 0:
                    existing["foc_qty"] = round(float(existing.get("foc_qty") or 0.0) + q_val, 4)
                if existing["quantity"] > 0:
                    existing["unit_price"] = round(existing["amount"] / existing["quantity"], 4)
            else:
                entry = dict(item)
                entry["quantity"] = q_val
                entry["amount"] = round(a_val, 2)
                entry["raw_invoice_codes"] = [raw_c] if raw_c else []
                if p_val <= 0 and a_val <= 0 and q_val > 0:
                    entry["foc_qty"] = q_val
                consolidated_items.append(entry)
                if c_norm:
                    by_norm_code[c_norm] = entry
        extracted_items = consolidated_items

        invoice_item_map = {}
        for item in extracted_items:
            if item.get("code"):
                invoice_item_map[normalize(item["code"])] = {
                    "quantity": item.get("quantity"),
                    "unit_price": item.get("unit_price")
                }

        changes = []
        for erp_item in erp_po.get("items", []):
            erp_code_norm = normalize(erp_item.get("code"))
            inv_data = invoice_item_map.get(erp_code_norm)
            if inv_data is not None:
                inv_qty = inv_data["quantity"]
                inv_price = inv_data["unit_price"]
                
                qty_differs = inv_qty is not None and float(inv_qty) != float(erp_item.get("ordered_qty") or 0)
                price_differs = inv_price is not None and float(inv_price) != float(erp_item.get("unit_price") or 0)
                
                if qty_differs or price_differs:
                    change_payload = {
                        "code": erp_item.get("code"),
                        "name": erp_item.get("name"),
                        "old_qty": erp_item.get("ordered_qty"),
                        "adjusted_qty": inv_qty if inv_qty is not None else erp_item.get("ordered_qty"),
                        "old_price": erp_item.get("unit_price"),
                        "adjusted_price": inv_price if inv_price is not None else erp_item.get("unit_price"),
                    }
                    changes.append(change_payload)
            else:
                if float(erp_item.get("ordered_qty", 0)) != 0:
                    changes.append({
                        "code": erp_item.get("code"),
                        "name": erp_item.get("name"),
                        "old_qty": erp_item.get("ordered_qty"),
                        "adjusted_qty": 0,
                        "old_price": erp_item.get("unit_price"),
                        "adjusted_price": erp_item.get("unit_price"),
                    })

        # Resolve target ERP SBU from PO or invoice branch
        target_sbu = None
        pg_db_sbu = SessionLocal()
        try:
            from app.models import PurchaseOrder as PG_PO
            local_po = pg_db_sbu.query(PG_PO).filter(
                (PG_PO.official_po_number == po_number) | (PG_PO.po_number == po_number)
            ).first()
            if local_po and local_po.po_data:
                target_sbu = local_po.po_data.get("synced_sbu") or resolve_write_sbu(local_po.po_data.get("branch"))
        except Exception:
            pass
        finally:
            pg_db_sbu.close()

        if not target_sbu:
            target_sbu = resolve_write_sbu(record.get("branch"))

        erp_response = None
        if changes:
            erp_response = await send_po_change_request(
                po_number,
                changes,
                sbu=target_sbu,
                full_po_items=erp_po.get("items") or [],
            )
            db = _load_db()
            record, idx = _find_record(db, invoice_id)
            if record:
                record["adjustment_status"] = "SENT"
                record.setdefault("adjustment_history", []).append({
                    "sent_at": _colombo_now().isoformat(),
                    "po_number": po_number,
                    "sbu": target_sbu,
                    "source": "AUTO_SYNC",
                    "updated_by": actor_user,
                    "changes": changes,
                    "erp_response": erp_response,
                })
                db[idx] = record
                _save_single_record(record)
        else:
            db = _load_db()
            record, idx = _find_record(db, invoice_id)
            if record:
                record["adjustment_status"] = "SENT"
                db[idx] = record
                _save_single_record(record)
        
        # Always use the actual current Sri Lanka (Asia/Colombo) date when the GRN is created
        # (never the supplier's printed invoice_date or a hardcoded/UTC default date).
        grn_created_now = _colombo_now()
        grn_date = grn_created_now.strftime("%Y-%m-%d")
        
        sup_name = erp_po.get("supplier_name") or erp_po.get("supplier") or ocr_data.get("supplier", "Unknown")
        
        # Structure for ERP create_grn API (also used in UI)
        grn_data = {
            "grn_date": grn_date,
            "date_recd": grn_date,
            "po_number": po_number,
            "supplier_name": sup_name,
            "supplier": sup_name,
            "created_at": grn_created_now.isoformat(),
            "printed_at": grn_created_now.isoformat(),
            "items": [],
            "sbu": target_sbu,
            "po_type": "IMMEDIATE_SALES" if is_immediate_sales_po else "WAREHOUSE",
            "is_immediate_sales": bool(is_immediate_sales_po),
        }
        if header_discount_prorated > 0:
            grn_data["header_discount_prorated"] = header_discount_prorated
        
        for item in extracted_items:
            if item.get("code") or item.get("name"):
                item_code = item.get("code") or ""
                item_qty = float(item.get("quantity", 1))
                item_price = float(item.get("unit_price", 0))
                item_amt = float(item.get("amount") if item.get("amount") is not None else (item_qty * item_price))
                grn_data["items"].append({
                    "item_code": item_code,
                    "item_number": item_code,
                    "description": item.get("name") or "",
                    "qty": item_qty,
                    "quantity": item_qty,
                    "unit_price": item_price,
                    "amount": round(item_amt, 2),
                })
        
        # Capture true PRE-GRN cross-branch stock, cost & last-sell analytics BEFORE create_grn() mutates WebERP.
        # Warehouse POs only — Immediate Sales POs skip Item Analytics.
        pre_grn_snapshot = None
        pre_grn_best_map = None
        pre_grn_captured_at = None
        pre_grn_item_codes = list({
            str(c).strip()
            for it in extracted_items
            for c in (it.get("code"), it.get("raw_invoice_code"))
            if c and str(c).strip()
        })
        if pre_grn_item_codes and not is_immediate_sales_po:
            pref_branch = str(record.get("branch") or target_sbu or "spareparts").strip()
            for attempt in range(2):
                try:
                    pre_grn_best_map = await asyncio.wait_for(
                        resolve_best_item_analytics(pre_grn_item_codes, preferred_branch=pref_branch),
                        timeout=8.0,
                    )
                    if isinstance(pre_grn_best_map, dict) and pre_grn_best_map:
                        pre_grn_snapshot = {
                            k: v.get("all_branches", {})
                            for k, v in pre_grn_best_map.items()
                            if isinstance(v, dict) and isinstance(v.get("all_branches"), dict)
                        }
                        pre_grn_captured_at = _colombo_now().isoformat()
                        break
                except Exception as pre_err:
                    print(f"Warning: pre-GRN analytics capture attempt {attempt + 1} failed (non-fatal): {pre_err}")
                    if attempt == 0:
                        await asyncio.sleep(0.35)

        erp_grn_resp = await create_grn(grn_data, sbu=target_sbu)
        real_grn_no = erp_grn_resp.get("grn_number") or f"GRN-{random.randint(1000, 9999)}"
        grn_data["grn_number"] = real_grn_no
        effective_erp_po_no = erp_grn_resp.get("rebound_po_number") or po_number
        grn_data["po_number"] = effective_erp_po_no
        if erp_grn_resp.get("resolved_supplier_name"):
            grn_data["erp_supplier_name"] = erp_grn_resp["resolved_supplier_name"]

        # Build SI items payload from verified intake items
        si_items = []
        for item in extracted_items:
            if item.get("code") or item.get("name"):
                si_entry = {
                    "item_code": item.get("code") or "",
                    "description": item.get("name") or "",
                    "qty": item.get("quantity", 1),
                    "unit_price": item.get("unit_price", 0),
                    "total": item.get("amount", 0),
                    "date": grn_date
                }
                if float(item.get("foc_qty") or 0) > 0:
                    si_entry["foc_qty"] = float(item["foc_qty"])
                si_items.append(si_entry)

        # Option 1: Automatically generate the official System Supplier Invoice in WebERP
        from app.services.erp_adapter import create_supplier_invoice
        
        next_si_no = None
        pg_db_lock = SessionLocal()
        try:
            from sqlalchemy import text
            pg_db_lock.execute(text("SELECT pg_advisory_xact_lock(749201);"))
            next_si_no = await _generate_next_system_invoice_no(pg_db_lock, sbu=target_sbu)
        except Exception as lock_err:
            print(f"Advisory lock warning during auto-SI generation: {lock_err}")
            next_si_no = f"SI{random.randint(100000, 999999)}"
        finally:
            pg_db_lock.close()

        si_data = {
            "supplier_invoice_number": next_si_no,
            "po_number": effective_erp_po_no,
            "items": si_items
        }
        if header_discount_prorated > 0:
            si_data["header_discount_prorated"] = header_discount_prorated

        try:
            erp_si_payload = dict(si_data, po_number=effective_erp_po_no)
            erp_si_resp = await create_supplier_invoice(erp_si_payload, sbu=target_sbu)
            if isinstance(erp_si_resp, dict) and erp_si_resp.get("supplier_invoice_number"):
                si_data["supplier_invoice_number"] = erp_si_resp["supplier_invoice_number"]
        except Exception as si_err:
            print(f"Warning: WebERP auto create_supplier_invoice response: {si_err}")

        db = _load_db()
        record, idx = _find_record(db, invoice_id)
        if record:
            record["grn_data"] = grn_data
            record["grn_data"]["si_items"] = si_items
            record["adjustment_status"] = "SENT"
            record["erp_supplier_invoice_data"] = si_data
            record["status"] = "UNPAID"
            record["approval_status"] = "APPROVED"
            record["approved_by"] = "Auto (Option 1 Pipeline)"
            record["approved_at"] = datetime.now(timezone.utc).isoformat()
            
            # Attach true pre-GRN cross-branch analytics captured BEFORE create_grn()
            if pre_grn_snapshot is not None:
                record["grn_data"]["pre_grn_analytics"] = pre_grn_snapshot
                record["grn_data"]["pre_grn_analytics_timing"] = "before_grn"
                if pre_grn_captured_at:
                    record["grn_data"]["pre_grn_captured_at"] = pre_grn_captured_at

            # Generate and permanently attach creation-time analytics snapshot for Warehouse POs only
            # (Immediate Sales POs skip Item Analytics)
            if not is_immediate_sales_po:
                try:
                    generated_snap = await _generate_and_store_invoice_analytics(
                        invoice_id,
                        record=record,
                        all_records=db,
                        stage="sync_to_erp",
                        pre_grn_best_map=pre_grn_best_map,
                        erp_po=erp_po,
                        persist=False,
                    )
                    if generated_snap:
                        record["analytics_snapshot"] = generated_snap
                        record["analytics_generated_at"] = generated_snap.get("generated_at")
                except Exception as snap_err:
                    print(f"Warning: pipeline analytics generation skipped during sync-to-erp (non-fatal): {snap_err}")
            
            db[idx] = record
            _save_single_record(record)

        # Persist GRN and SystemSupplierInvoice to Postgres for Admin Dashboard & Settlement
        pg_db = SessionLocal()
        try:
            from app.models import SystemSupplierInvoice, SupplierInvoice
            parsed_date = grn_created_now.date()

            new_grn = CompanyGRN(
                po_number=effective_erp_po_no,
                grn_number=grn_data.get("grn_number") or real_grn_no,
                supplier_name=ocr_data.get("supplier", "Unknown"),
                received_date=parsed_date,
                received_by=actor_user or "System",
                items_data=grn_data.get("items", [])
            )
            pg_db.add(new_grn)

            si_total = sum(float(i.get("total", 0)) for i in si_items)
            new_si = SystemSupplierInvoice(
                invoice_no=si_data.get("supplier_invoice_number") or next_si_no,
                po_number=po_number,
                supplier_name=ocr_data.get("supplier", "Unknown"),
                total_amount=si_total,
                items_data=si_items
            )
            pg_db.add(new_si)

            # Update parent invoice status in Postgres
            try:
                from uuid import UUID
                inv_uuid = UUID(str(invoice_id))
            except ValueError:
                inv_uuid = invoice_id
            inv_row = pg_db.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
            if inv_row:
                inv_row.status = "UNPAID"
                inv_row.approval_status = "APPROVED"
                inv_row.approved_by = "Auto (Option 1 Pipeline)"
                inv_row.erp_supplier_invoice_data = si_data
                inv_row.invoice_no = si_data.get("supplier_invoice_number") or next_si_no
                if po_number:
                    inv_row.po_number = po_number
                try:
                    inv_row.grand_total = float(ocr_data.get("grand_total") or si_total)
                    inv_row.subtotal = float(ocr_data.get("subtotal") or si_total)
                except (ValueError, TypeError):
                    pass

            # Save learned supplier_part_no -> erp_item_code mappings for Warehouse POs only
            # (Never pollute supplier_item_mappings with one-off Immediate Sales IMM- codes)
            sup_name = ocr_data.get("supplier") or erp_po.get("supplier") or erp_po.get("supplier_name")
            if sup_name and not is_immediate_sales_po:
                for it in extracted_items:
                    resolved_c = str(it.get("code") or "").strip()
                    d = str(it.get("name") or "").strip()
                    if (
                        not resolved_c
                        or resolved_c.upper().startswith("IMM-")
                        or resolved_c.upper() in ("IMMEDIATE-SALE", "IMMEDIATE_SALE", "NON-STOCK")
                    ):
                        continue
                    raw_codes = it.get("raw_invoice_codes") or ([it.get("raw_invoice_code")] if it.get("raw_invoice_code") else [])
                    for raw_c in raw_codes:
                        raw_clean = str(raw_c or "").strip()
                        raw_norm = re.sub(r"[^A-Z0-9]", "", raw_clean.upper())
                        # Skip empty values or 1-2 digit row index numbers
                        if not raw_clean or (raw_norm.isdigit() and len(raw_norm) <= 2):
                            continue
                        _save_learned_mapping(
                            supplier_name=sup_name,
                            supplier_part_no=raw_clean,
                            erp_item_code=resolved_c,
                            description=d,
                            supplier_id=str(record.get("erp_supplier_id") or "") or None
                        )

            pg_db.commit()
        except Exception as db_err:
            print("Failed to save GRN/SI to Postgres:", db_err)
            pg_db.rollback()
        finally:
            pg_db.close()

        return {"status": "success", "record": record}

    except HTTPException:
        raise
    except Exception as e:
        import traceback
        print(f"Sync to ERP failed for {invoice_id}: {e}")
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=str(e))

def _annotate_code_suggestions(ocr_result: Optional[dict]) -> Optional[dict]:
    """Attach non-blocking code_suggestions (<5ms local cache only, zero network calls) for look-alike OCR part codes."""
    if not isinstance(ocr_result, dict):
        return ocr_result
    items = ocr_result.get("item_list") or []
    if not items:
        return ocr_result

    try:
        from app.services import erp_adapter as ea
        catalog = list(ea._ALL_ITEMS_CACHE or [])
        if not catalog and os.path.exists(ea.ITEMS_DISK_CACHE_PATH):
            with open(ea.ITEMS_DISK_CACHE_PATH, "r", encoding="utf-8") as cf:
                disk_data = json.load(cf)
                if isinstance(disk_data, list):
                    catalog = disk_data
    except Exception:
        catalog = []

    def _norm(s: str) -> str:
        return re.sub(r"[^A-Z0-9]", "", str(s or "").upper())

    exact_codes = set()
    by_visual: dict[str, list[dict]] = {}
    for cat in catalog:
        c = str(cat.get("item_code") or "").strip()
        if not c:
            continue
        cn = _norm(c)
        if not cn:
            continue
        exact_codes.add(cn)
        by_visual.setdefault(_visual_canonical_code(cn), []).append({"code": c, "desc": str(cat.get("description") or "")})

    # Also build same-invoice frequency map for identical descriptions (catches C-210 vs C-110 paid/FOC pair)
    same_desc_codes: dict[str, set[str]] = {}
    for it in items:
        desc_k = re.sub(r"\s+", " ", str(it.get("name") or "").strip().upper())
        c_raw = str(it.get("code") or "").strip()
        if desc_k and c_raw:
            same_desc_codes.setdefault(desc_k, set()).add(c_raw)

    suggestions = []
    for idx, it in enumerate(items):
        code_raw = str(it.get("code") or "").strip()
        if not code_raw:
            continue
        cn = _norm(code_raw)
        if not cn or cn in exact_codes:
            continue
        matched_cand = None
        reason = None
        vis_matches = by_visual.get(_visual_canonical_code(cn)) or []
        if vis_matches:
            matched_cand = vis_matches[0]["code"]
            reason = f"Matches cached ERP code (visual look-alike)"
        else:
            desc_k = re.sub(r"\s+", " ", str(it.get("name") or "").strip().upper())
            siblings = [s for s in same_desc_codes.get(desc_k, set()) if s != code_raw and len(_norm(s)) == len(cn)]
            for sib in siblings:
                sib_n = _norm(sib)
                diffs = sum(1 for a, b in zip(cn, sib_n) if a != b)
                if diffs == 1 and float(it.get("unit_price") or 0) > 0:
                    matched_cand = sib
                    reason = "Differs by 1 character from sibling row with same description"
                    break

        if matched_cand and matched_cand != code_raw:
            suggestions.append({
                "row_index": idx,
                "extracted_code": code_raw,
                "suggested_code": matched_cand,
                "reason": reason,
            })

    if suggestions:
        ocr_result["code_suggestions"] = suggestions
    else:
        ocr_result.pop("code_suggestions", None)
    return ocr_result


async def process_ocr_background(invoice_id: str, file_path: str, filename: str):
    from io import BytesIO
    from fastapi import UploadFile as _UploadFile

    try:
        with open(file_path, "rb") as fh:
            content = fh.read()
        fake_file = _UploadFile(filename=filename, file=BytesIO(content))

        ocr_result = _annotate_code_suggestions(await extract_v2_ocr_data(fake_file))
        
        db = _load_db()
        record, idx = _find_record(db, invoice_id)
        if record:
            # Automatically match and assign Official System Supplier if OCR supplier name is in list
            sup_id, erp_sup_id, sup_canonical = await _auto_match_system_supplier(
                ocr_result.get("supplier"), record.get("branch")
            )
            if sup_id:
                record["supplier_id"] = sup_id
                record["erp_supplier_id"] = erp_sup_id
                if sup_canonical:
                    ocr_result["supplier"] = sup_canonical

            record["ocr_status"] = "NEEDS_REVIEW" if ocr_result.get("needs_review") else "DONE"
            record["ocr_data"] = ocr_result
            db[idx] = record
            _save_single_record(record)
            
            # The automated matching is no longer triggered here.
            # It awaits manual user acceptance.

    except Exception as exc:
        import traceback
        print(f"OCR Error (V2 upload background): {exc}")
        print(traceback.format_exc())
        
        db = _load_db()
        record, idx = _find_record(db, invoice_id)
        if record:
            record["ocr_status"] = "FAILED"
            record["ocr_error"] = str(exc)
            db[idx] = record
            _save_single_record(record)


@router.post("/v2/supplier-invoices/{invoice_id}/re-ocr")
async def re_ocr_supplier_invoice(invoice_id: str, current_user: User = Depends(get_current_user)):
    """Re-run OCR directly on the original uploaded invoice document and update its extracted data."""
    from io import BytesIO
    from fastapi import UploadFile as _UploadFile

    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")

    branch = get_branch_from_username(current_user.username)
    if branch and record.get("branch") != branch:
        raise HTTPException(status_code=403, detail="Not authorized to re-OCR this invoice")

    if record.get("ocr_status") == "ACCEPTED":
        raise HTTPException(status_code=400, detail="Cannot re-OCR an invoice that has already been approved and synced to ERP.")

    invoice_file = record.get("invoice_file")
    if not invoice_file:
        raise HTTPException(status_code=404, detail="Original invoice file reference is missing.")

    file_path = os.path.join(UPLOADS_DIR, invoice_file)
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail=f"Original invoice file not found on disk: {invoice_file}")

    with open(file_path, "rb") as fh:
        content = fh.read()

    fake_file = _UploadFile(filename=invoice_file, file=BytesIO(content))
    ocr_result = _annotate_code_suggestions(await extract_v2_ocr_data(fake_file))

    sup_id, erp_sup_id, sup_canonical = await _auto_match_system_supplier(
        ocr_result.get("supplier"), record.get("branch")
    )
    if sup_id:
        record["supplier_id"] = sup_id
        record["erp_supplier_id"] = erp_sup_id
        if sup_canonical:
            ocr_result["supplier"] = sup_canonical

    record["ocr_status"] = "NEEDS_REVIEW" if ocr_result.get("needs_review") else "DONE"
    record["ocr_data"] = ocr_result
    record.pop("ocr_error", None)
    if idx >= 0:
        db[idx] = record
    _save_single_record(record)
    return _migrate_ocr_data(record)

@router.post("/v2/supplier-invoices/upload")
async def upload_supplier_invoice(background_tasks: BackgroundTasks, file: UploadFile = File(...), current_user: User = Depends(get_current_user)):
    """
    Upload a supplier invoice document, run OCR, and store the result.
    The record is created immediately with ocr_status=PROCESSING, then
    updated in-place once OCR completes (or fails).
    """
    os.makedirs(UPLOADS_DIR, exist_ok=True)

    file_id = uuid.uuid4().hex[:8]
    safe_name = (file.filename or "document").replace(" ", "_")
    filename = f"{file_id}_{safe_name}"
    file_path = os.path.join(UPLOADS_DIR, filename)

    # Persist file to disk
    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    record: dict = {
        "id": str(uuid.uuid4()),
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
        "invoice_file": filename,
        "ocr_status": "PROCESSING",
        "ocr_data": None,
        "erp_po": None,
        "adjustment_status": "NONE",
        "adjustment_history": [],
        "branch": get_branch_from_username(current_user.username),
    }

    db = _load_db()
    db.insert(0, record)
    _save_single_record(record)

    # Schedule background OCR processing
    background_tasks.add_task(process_ocr_background, record["id"], file_path, filename)

    return record

from pydantic import BaseModel

class AcceptOcrRequest(BaseModel):
    ocr_data: dict


@router.put("/v2/supplier-invoices/{invoice_id}/ocr-data")
async def save_supplier_invoice_ocr_data(
    invoice_id: str,
    payload: AcceptOcrRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Save draft edits to OCR data (including PO number, line items, and totals)
    WITHOUT approving or triggering ERP sync. Blocked once the invoice is ACCEPTED.
    """
    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)

    if record.get("ocr_status") == "ACCEPTED":
        raise HTTPException(
            status_code=409,
            detail="Approved invoices are locked and cannot be edited.",
        )

    ocr_payload = dict(payload.ocr_data or {})
    _sync_item_list_from_table(ocr_payload)
    try:
        _annotate_code_suggestions(ocr_payload)
    except Exception:
        pass

    po_val = str(ocr_payload.get("po_number") or "").strip()
    ocr_payload["po_number"] = po_val
    record["ocr_data"] = ocr_payload
    record["po_number"] = po_val or None
    db[idx] = record
    _save_single_record(record)

    return {"status": "success", "record": record}


@router.post("/v2/supplier-invoices/{invoice_id}/accept")
async def accept_supplier_invoice(
    invoice_id: str,
    payload: AcceptOcrRequest,
    background_tasks: BackgroundTasks,
    request: Request = None,
    current_user: User = Depends(get_current_user),
):
    """
    Accept (and optionally update) the OCR data. Marks the invoice as ACCEPTED.
    Requires an Official System Supplier, a valid ERP PO number, and all invoice items linked to the PO.
    """
    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)

    ocr_payload = dict(payload.ocr_data or {})
    _sync_item_list_from_table(ocr_payload)

    if not record.get("supplier_id"):
        sup_id, erp_sup_id, sup_canonical = await _auto_match_system_supplier(
            ocr_payload.get("supplier") or (record.get("ocr_data") or {}).get("supplier"),
            record.get("branch"),
        )
        if sup_id:
            record["supplier_id"] = sup_id
            record["erp_supplier_id"] = erp_sup_id
            if sup_canonical:
                ocr_payload["supplier"] = sup_canonical
        else:
            raise HTTPException(
                status_code=422,
                detail="Official System Supplier is required. Please select an Official System Supplier from the list before approving.",
            )

    # Validate PO number & verify every invoice line item links to the ERP PO BEFORE committing ACCEPTED
    po_num = str(ocr_payload.get("po_number") or "").strip()
    if not po_num or po_num.lower() in ("", "null", "n/a", "none"):
        raise HTTPException(
            status_code=422,
            detail="A valid PO number is required before approving and syncing to ERP. Please edit the invoice, add the PO number, and click Save first.",
        )

    try:
        erp_po = await fetch_po_by_number(po_num)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))

    if not erp_po:
        raise HTTPException(
            status_code=404,
            detail=f"PO number '{po_num}' was not found in the ERP system. Please verify the PO number and save before approving.",
        )

    erp_po = _enrich_erp_po_for_immediate_sales(erp_po, po_num)
    temp_rec = {**record, "ocr_data": ocr_payload}
    learned_mappings = _get_learned_mappings_for_invoice(temp_rec, erp_po)
    unlinked_items = _validate_invoice_items_linked_to_po(
        ocr_payload, erp_po, learned_mappings=learned_mappings
    )
    if unlinked_items:
        summary_rows = ", ".join(
            f"Row #{u['row_number']} ({u['code'] or u['description'] or 'Unknown'})"
            for u in unlinked_items[:6]
        )
        extra_note = f" and {len(unlinked_items) - 6} more" if len(unlinked_items) > 6 else ""
        raise HTTPException(
            status_code=422,
            detail=f"Cannot approve yet: {len(unlinked_items)} invoice item(s) are not linked to PO {po_num}: {summary_rows}{extra_note}. Check the ERP Purchase Order tab, edit the unmatched items, and click Save first.",
        )

    ocr_payload["po_number"] = po_num
    record["ocr_data"] = ocr_payload
    record["po_number"] = po_num
    record["ocr_status"] = "ACCEPTED"
    db[idx] = record
    _save_single_record(record)

    # Automatically run full ERP pipeline (PO Adjustment -> GRN -> System Supplier Invoice)
    try:
        sync_res = await sync_to_erp(invoice_id, request=request, current_user=current_user)
        if isinstance(sync_res, dict) and sync_res.get("record"):
            return {"status": "success", "record": sync_res["record"], "auto_synced": True}
    except HTTPException as sync_exc:
        db_latest = _load_db()
        rec_latest, _ = _find_record(db_latest, invoice_id)
        if rec_latest:
            grn_l = rec_latest.get("grn_data") if isinstance(rec_latest.get("grn_data"), dict) else {}
            si_l = rec_latest.get("erp_supplier_invoice_data") if isinstance(rec_latest.get("erp_supplier_invoice_data"), dict) else {}
            # Roll back ACCEPTED lock if neither GRN nor SI was posted to WebERP so the user can fix & retry
            if not grn_l.get("grn_number") and not si_l.get("supplier_invoice_number"):
                rec_latest["ocr_status"] = "DONE"
                _save_single_record(rec_latest)
        return {
            "status": "partial",
            "record": rec_latest or record,
            "auto_synced": False,
            "sync_error": sync_exc.detail,
        }
    except Exception as sync_err:
        db_latest = _load_db()
        rec_latest, _ = _find_record(db_latest, invoice_id)
        if rec_latest:
            grn_l = rec_latest.get("grn_data") if isinstance(rec_latest.get("grn_data"), dict) else {}
            si_l = rec_latest.get("erp_supplier_invoice_data") if isinstance(rec_latest.get("erp_supplier_invoice_data"), dict) else {}
            if not grn_l.get("grn_number") and not si_l.get("supplier_invoice_number"):
                rec_latest["ocr_status"] = "DONE"
                _save_single_record(rec_latest)
        return {
            "status": "partial",
            "record": rec_latest or record,
            "auto_synced": False,
            "sync_error": str(sync_err),
        }

    return {"status": "success", "record": record, "auto_synced": False}

@router.get("/v2/supplier-invoices/system-analysis")
async def get_system_item_analysis(current_user: User = Depends(require_payment_role)):
    """
    Generate a top-down master inventory analysis aggregating pricing trends and stock warnings.
    Using Comprehensive ERP Items database.
    """
    master_items = _load_erp_master()
    
    analysis_results = []
    
    for item in master_items:
        code = item.get("item_code", "")
        name = item.get("item_name", "Unknown Item")
        category = item.get("category", "")
        abc_class = item.get("abc_class", "C")
        current_stock = item.get("current_stock", 0)
        reorder_level = item.get("reorder_level", 0)
        avg_monthly_sales = item.get("average_monthly_sales", 0)
        lead_time = item.get("supplier_lead_time_days", 0)
        
        selling_price = item.get("selling_price", 0.0)
        last_buy = item.get("last_buy_price", 0.0)
        prev_buy = item.get("previous_buy_price", 0.0)
        
        # Calculate Margin
        margin = selling_price - last_buy
        margin_percentage = (margin / selling_price * 100) if selling_price > 0 else 0
        
        # Calculate Price Variance (PPV)
        price_trend = "FLAT"
        variance_percentage = 0.0
        if prev_buy > 0:
            if last_buy > prev_buy:
                price_trend = "UP"
                variance_percentage = ((last_buy - prev_buy) / prev_buy) * 100
            elif last_buy < prev_buy:
                price_trend = "DOWN"
                variance_percentage = ((prev_buy - last_buy) / prev_buy) * 100
                
        # Calculate Days of Supply
        days_of_supply = 0
        if avg_monthly_sales > 0:
            daily_sales = avg_monthly_sales / 30.0
            days_of_supply = round(current_stock / daily_sales)
        else:
            days_of_supply = 999 # effectively infinite if no sales
            
        # Warnings
        ghost_stock_warning = False
        if current_stock > (reorder_level * 2) and avg_monthly_sales < 5:
            # High stock, very low sales -> dead cash / ghost stock
            ghost_stock_warning = True
            
        stockout_warning = False
        if current_stock <= reorder_level:
            stockout_warning = True
            
        analysis_results.append({
            "item_code": code,
            "item_name": name,
            "category": category,
            "abc_class": abc_class,
            "current_stock": current_stock,
            "reorder_level": reorder_level,
            "average_monthly_sales": avg_monthly_sales,
            "days_of_supply": days_of_supply,
            "supplier_lead_time_days": lead_time,
            "selling_price": selling_price,
            "latest_buying_price": last_buy,
            "previous_buying_price": prev_buy,
            "price_trend": price_trend,
            "variance_percentage": variance_percentage,
            "margin_amount": margin,
            "margin_percentage": margin_percentage,
            "ghost_stock_warning": ghost_stock_warning,
            "stockout_warning": stockout_warning,
            "last_buy_date": item.get("last_buy_date", ""),
            "individual_items": item.get("individual_items", [])
        })
        
    return {"analysis": analysis_results}


@router.get("/v2/supplier-invoices/unpaid")
async def list_unpaid_invoices(current_user: User = Depends(require_payment_role)):
    db = SessionLocal()
    try:
        from app.models import SupplierInvoice, Supplier
        # Only show invoices that are UNPAID, fully synced to ERP, AND owner-approved.
        # Invoices awaiting approval must not appear in the payments queue.
        invoices_db = db.query(SupplierInvoice).filter(
            SupplierInvoice.status == "UNPAID",
            SupplierInvoice.adjustment_status == "SENT",
            SupplierInvoice.approval_status == "APPROVED"
        ).all()
        
        all_formatted = _load_db()
        formatted_map = {r["id"]: r for r in all_formatted}
        
        user_branch = get_branch_from_username(current_user.username)
        is_admin = current_user.role in FULL_ACCESS_ROLES

        # Pre-load supplier terms from Postgres
        suppliers_db = db.query(Supplier).all()
        terms_map = {
            (s.name or "").strip().upper(): s.payment_terms
            for s in suppliers_db if s.name and s.payment_terms
        }
        
        # 1. Group all invoices by branch, then by supplier
        branch_groups = {}
        for inv in invoices_db:
            inv_id = str(inv.id)
            if inv_id not in formatted_map:
                continue
            
            formatted_inv = formatted_map[inv_id]
            inv_branch = inv.branch or "unassigned"
            
            # If not admin, strictly isolate
            if not is_admin and inv_branch != user_branch:
                continue
                
            erp_sup_id = inv.erp_supplier_id
            ocr_dict = formatted_inv.get("ocr_data", {}) or {}
            sup_name = ocr_dict.get("supplier", "Unknown Supplier")
            sup_key = erp_sup_id if erp_sup_id else f"unassigned_{sup_name}"

            # Calculate due date & overdue status
            inv_date = inv.invoice_date or ocr_dict.get("date")
            terms = terms_map.get(sup_name.strip().upper()) or "Due 20th Of the Following Month"
            due_date_str, is_overdue, days_overdue, days_until_due = _calculate_due_date_and_status(inv_date, terms)
            
            formatted_inv["due_date"] = due_date_str
            formatted_inv["is_overdue"] = is_overdue
            formatted_inv["days_overdue"] = days_overdue
            formatted_inv["days_until_due"] = days_until_due
            formatted_inv["payment_terms"] = terms
            if due_date_str and not inv.due_date:
                try:
                    inv.due_date = datetime.strptime(due_date_str, "%Y-%m-%d").date()
                except Exception:
                    pass
            
            if inv_branch not in branch_groups:
                branch_groups[inv_branch] = {}
                
            if sup_key not in branch_groups[inv_branch]:
                branch_groups[inv_branch][sup_key] = {
                    "supplier": {"id": erp_sup_id, "name": sup_name, "payment_terms": terms},
                    "invoices": []
                }
            
            branch_groups[inv_branch][sup_key]["invoices"].append(formatted_inv)

        # Sort invoices in each supplier group: overdue first, then by earliest due date
        for b_name in branch_groups:
            for s_key in branch_groups[b_name]:
                inv_list = branch_groups[b_name][s_key]["invoices"]
                inv_list.sort(key=lambda x: (not x.get("is_overdue", False), -x.get("days_overdue", 0) if x.get("is_overdue") else (x.get("due_date") or "9999-99-99")))

        try:
            db.commit()
        except Exception:
            db.rollback()
            
        if not is_admin:
            # Branch user: return flat array of suppliers
            branch_data = branch_groups.get(user_branch, {})
            return list(branch_data.values())
        else:
            # Admin user: return hierarchical list
            admin_resp = []
            for b_name, b_suppliers in branch_groups.items():
                admin_resp.append({
                    "branch": b_name,
                    "suppliers": list(b_suppliers.values())
                })
            return admin_resp
    finally:
        db.close()


@router.get("/v2/supplier-invoices/analytics-index")
async def get_supplier_invoices_analytics_index(current_user: User = Depends(require_payment_role)):
    """
    Fast, accountant-oriented index of ALL entered supplier invoices (zero WebERP HTTP calls).
    Returns workflow status, 3-way match state, payable aging, payment/cheque trail,
    discount/tax totals, SKU code search index, and duplicate-invoice flags directly from PostgreSQL.
    Clicking an invoice fetches live Old vs New margin & All-KTH stock analytics via /items-preview.
    """
    db = SessionLocal()
    try:
        from sqlalchemy.orm import joinedload
        from app.models import SupplierInvoice, Supplier

        user_branch = get_branch_from_username(current_user.username)
        is_hq = str(current_user.role or "").strip().lower() in FULL_ACCESS_ROLES or not user_branch

        query = (
            db.query(SupplierInvoice)
            .options(joinedload(SupplierInvoice.payment))
            .order_by(SupplierInvoice.uploaded_at.desc())
        )
        if not is_hq and user_branch:
            query = query.filter(SupplierInvoice.branch == user_branch)

        rows = query.all()

        suppliers_db = db.query(Supplier).all()
        terms_map = {
            (s.name or "").strip().upper(): s.payment_terms
            for s in suppliers_db
            if s.name and s.payment_terms
        }

        # Lightweight dict list for cross-invoice duplicate checks
        raw_records_for_dup: list[dict] = []
        for inv in rows:
            raw_records_for_dup.append({
                "id": str(inv.id),
                "ocr_data": inv.ocr_data if isinstance(inv.ocr_data, dict) else {},
                "grn_data": inv.grn_data if isinstance(inv.grn_data, dict) else {},
            })

        immediate_po_numbers = _load_immediate_sales_po_numbers(db)

        invoices_out: list[dict] = []
        total_value = 0.0
        unpaid_value = 0.0
        paid_value = 0.0
        overdue_value = 0.0
        unpaid_count = 0
        paid_count = 0
        overdue_count = 0
        pending_sync_count = 0
        po_adjusted_count = 0
        duplicate_count = 0

        for inv, dup_rec in zip(rows, raw_records_for_dup):
            ocr = dup_rec["ocr_data"]
            grn = dup_rec["grn_data"]
            si = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
            epd = inv.erp_payment_data if isinstance(inv.erp_payment_data, dict) else {}
            adj_hist = inv.adjustment_history if isinstance(inv.adjustment_history, list) else []

            supplier_name = str(
                grn.get("erp_supplier_name")
                or ocr.get("supplier")
                or "Unknown Supplier"
            ).strip()
            inv_no = str(ocr.get("invoice_number") or inv.invoice_no or inv.invoice_file or "—").strip()
            si_no = str(si.get("supplier_invoice_number") or "").strip() or None
            po_no = str(inv.po_number or ocr.get("po_number") or grn.get("po_number") or "").strip() or None
            grn_no = str(grn.get("grn_number") or "").strip() or None
            grn_date = str(grn.get("grn_date") or grn.get("date_recd") or "").strip() or None
            inv_date = str(
                (inv.invoice_date.isoformat() if inv.invoice_date else "")
                or ocr.get("invoice_date")
                or ocr.get("date")
                or ""
            ).strip() or None

            extracted = _extract_invoice_line_items_for_preview({
                "ocr_data": ocr,
                "grn_data": grn,
            })
            item_codes = list({
                str(x.get("item_code") or "").strip()
                for x in extracted
                if str(x.get("item_code") or "").strip()
            })
            items_count = len(extracted)

            grand_total = _parse_preview_float(ocr.get("grand_total"), 0.0)
            if grand_total <= 0 and inv.grand_total is not None:
                grand_total = float(inv.grand_total or 0.0)
            if grand_total <= 0 and extracted:
                grand_total = round(sum(float(x.get("total") or 0.0) for x in extracted), 2)
            subtotal_val = _parse_preview_float(ocr.get("subtotal"), 0.0) or (float(inv.subtotal) if inv.subtotal else 0.0)
            header_discount_val = _parse_preview_float(ocr.get("header_discount"), 0.0) or _parse_preview_float(grn.get("header_discount_prorated"), 0.0)
            tax_val = _parse_preview_float(ocr.get("tax"), 0.0)

            ocr_status = str(inv.ocr_status or "DONE").strip().upper()
            adj_status = str(inv.adjustment_status or "PENDING").strip().upper()
            approval_status = str(inv.approval_status or "DRAFT").strip().upper()
            raw_pay_status = str(inv.status or "UNPAID").strip().upper()
            is_paid = raw_pay_status in ("PAID", "COMPLETED") or inv.payment_id is not None
            is_synced = bool(grn_no or si_no)
            stored_snap = inv.analytics_snapshot if isinstance(inv.analytics_snapshot, dict) and inv.analytics_snapshot.get("schema_version") else None

            # Business rule: Item Analytics only includes Warehouse PO invoices that completed ERP sync (GRN/SI) or payment.
            # Unsynced invoices and Immediate Sales PO invoices are excluded from Item Analytics.
            if not (is_synced or is_paid or stored_snap):
                continue
            if _is_immediate_sales_invoice(
                {
                    "po_number": po_no,
                    "ocr_data": ocr,
                    "grn_data": grn,
                    "erp_supplier_invoice_data": si,
                },
                immediate_po_numbers=immediate_po_numbers,
            ):
                continue

            if is_paid:
                lifecycle_status = "PAID"
            else:
                lifecycle_status = "UNPAID"

            has_po_adj = len(adj_hist) > 0
            if not po_no:
                three_way_status = "NO_PO"
            elif not is_synced:
                three_way_status = "PENDING_GRN"
            elif has_po_adj:
                three_way_status = "PO_ADJUSTED"
            else:
                three_way_status = "MATCHED"

            terms = (
                (str(ocr.get("payment_terms")).strip() if ocr.get("payment_terms") else None)
                or terms_map.get(supplier_name.upper())
                or "Due 20th Of the Following Month"
            )
            effective_inv_date = ocr.get("invoice_date") or ocr.get("date") or inv.invoice_date
            due_date_str, is_overdue, days_overdue, days_until_due = _calculate_due_date_and_status(
                effective_inv_date,
                terms,
            )
            if is_paid:
                is_overdue = False
                days_overdue = 0

            p = inv.payment
            cheque_no = str(
                epd.get("cheque_number_used")
                or epd.get("cheque_number")
                or (p.cheque_number if p else "")
                or ""
            ).strip() or None
            pay_method = str(
                epd.get("payment_method")
                or (p.payment_method if p else "")
                or ""
            ).strip() or None
            erp_pay_ref = str(
                epd.get("erp_reference")
                or (p.erp_reference if p else "")
                or ""
            ).strip() or None
            paid_at = (
                str(epd.get("payment_date") or "").strip()
                or (p.created_at.isoformat() if (p and p.created_at) else None)
            )

            dup_ids = _detect_potential_duplicates(dup_rec, raw_records_for_dup)
            is_dup = len(dup_ids) > 0

            total_value += grand_total
            if is_paid:
                paid_count += 1
                paid_value += grand_total
            elif lifecycle_status == "UNPAID":
                unpaid_count += 1
                unpaid_value += grand_total
                if is_overdue:
                    overdue_count += 1
                    overdue_value += grand_total
            elif lifecycle_status in ("PENDING_SYNC", "PROCESSING", "FAILED"):
                pending_sync_count += 1

            if has_po_adj:
                po_adjusted_count += 1
            if is_dup:
                duplicate_count += 1

            saved_summary = None
            if stored_snap:
                saved_summary = {
                    "avg_gross_margin_pct": stored_snap.get("avg_gross_margin_pct", 0),
                    "total_retail_turnover": stored_snap.get("total_retail_turnover", 0),
                    "margin_dropped_count": stored_snap.get("margin_dropped_count", 0),
                    "margin_squeeze_count": stored_snap.get("margin_squeeze_count", 0),
                    "generated_at": stored_snap.get("generated_at"),
                    "generated_stage": stored_snap.get("generated_stage"),
                }

            invoices_out.append({
                "id": str(inv.id),
                "invoice_number": inv_no,
                "system_invoice_number": si_no,
                "supplier_name": supplier_name,
                "branch": str(inv.branch or grn.get("sbu") or "unassigned").strip().lower(),
                "po_number": po_no,
                "grn_number": grn_no,
                "grn_date": grn_date,
                "invoice_date": inv_date,
                "uploaded_at": inv.uploaded_at.isoformat() if inv.uploaded_at else None,
                "ocr_status": ocr_status,
                "adjustment_status": adj_status,
                "approval_status": approval_status,
                "approved_by": inv.approved_by,
                "lifecycle_status": lifecycle_status,
                "three_way_status": three_way_status,
                "has_po_adjustments": has_po_adj,
                "adjustment_count": len(adj_hist),
                "payment_status": "PAID" if is_paid else raw_pay_status,
                "is_paid": is_paid,
                "due_date": due_date_str or (str(inv.due_date) if inv.due_date else None),
                "payment_terms": terms,
                "is_overdue": bool(is_overdue),
                "days_overdue": int(days_overdue or 0),
                "days_until_due": int(days_until_due or 0),
                "payment_method": pay_method,
                "cheque_number": cheque_no,
                "paid_at": paid_at,
                "erp_payment_reference": erp_pay_ref,
                "currency": ocr.get("currency") or inv.currency or "LKR",
                "subtotal": round(subtotal_val, 2) if subtotal_val > 0 else None,
                "header_discount": round(header_discount_val, 2) if header_discount_val > 0 else 0.0,
                "tax": round(tax_val, 2) if tax_val > 0 else 0.0,
                "grand_total": round(grand_total, 2),
                "items_count": items_count,
                "item_codes": item_codes[:40],
                "invoice_file": inv.invoice_file,
                "has_slip": bool(inv.invoice_file),
                "is_potential_duplicate": is_dup,
                "duplicate_invoice_ids": dup_ids,
                "has_saved_analytics": bool(stored_snap),
                "analytics_generated_at": (
                    inv.analytics_generated_at.isoformat()
                    if inv.analytics_generated_at
                    else (stored_snap.get("generated_at") if stored_snap else None)
                ),
                "saved_analytics_summary": saved_summary,
            })

        return {
            "status": "success",
            "generated_at": _colombo_now().isoformat(),
            "summary": {
                "total_count": len(invoices_out),
                "unpaid_count": unpaid_count,
                "paid_count": paid_count,
                "overdue_count": overdue_count,
                "pending_sync_count": pending_sync_count,
                "po_adjusted_count": po_adjusted_count,
                "duplicate_count": duplicate_count,
                "total_value": round(total_value, 2),
                "unpaid_value": round(unpaid_value, 2),
                "paid_value": round(paid_value, 2),
                "overdue_value": round(overdue_value, 2),
            },
            "invoices": invoices_out,
        }
    finally:
        db.close()


@router.get("/v2/supplier-invoices/{invoice_id}")
async def get_supplier_invoice(invoice_id: str, current_user: User = Depends(get_current_user)):
    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
        
    branch = get_branch_from_username(current_user.username)
    if branch and record.get("branch") != branch:
        raise HTTPException(status_code=403, detail="Not authorized to access this invoice")

    # Auto-assign Official System Supplier if unassigned and OCR supplier name matches system list
    if not record.get("supplier_id") and isinstance(record.get("ocr_data"), dict):
        ocr_sup = record["ocr_data"].get("supplier")
        sup_id, erp_sup_id, sup_canonical = await _auto_match_system_supplier(
            ocr_sup, record.get("branch")
        )
        if sup_id:
            record["supplier_id"] = sup_id
            record["erp_supplier_id"] = erp_sup_id
            if sup_canonical:
                record["ocr_data"]["supplier"] = sup_canonical
            if idx >= 0:
                db[idx] = record
            _save_single_record(record)
        
    # Migrate old-format item_list -> table_headers / table_rows on-the-fly
    record = _migrate_ocr_data(record)
    return record


class UpdateSupplierRequest(BaseModel):
    supplier_id: str | None = None
    erp_supplier_id: str | None = None
    erp_supplier_name: str | None = None

@router.put("/v2/supplier-invoices/{invoice_id}/supplier")
async def update_supplier(invoice_id: str, payload: UpdateSupplierRequest, current_user: User = Depends(get_current_user)):
    db_session = SessionLocal()
    try:
        from app.models import SupplierInvoice
        from uuid import UUID
        
        try:
            inv_uuid = UUID(invoice_id)
        except ValueError:
            raise HTTPException(status_code=404, detail="Invoice not found")

        inv = db_session.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
        if not inv:
            raise HTTPException(status_code=404, detail="Invoice not found")
            
        branch = get_branch_from_username(current_user.username)
        if branch and inv.branch and inv.branch != branch:
            raise HTTPException(status_code=403, detail="Not authorized to update this invoice")
            
        inv.supplier_id = UUID(payload.supplier_id) if payload.supplier_id else None
        inv.erp_supplier_id = payload.erp_supplier_id
        db_session.commit()
        
        # update JSON cache
        json_db = _load_db()
        record, idx = _find_record(json_db, invoice_id)
        if record:
            record["supplier_id"] = payload.supplier_id
            record["erp_supplier_id"] = payload.erp_supplier_id
            if payload.erp_supplier_name:
                ocr = record.get("ocr_data") or {}
                ocr["supplier"] = payload.erp_supplier_name
                record["ocr_data"] = ocr
            json_db[idx] = record
            _save_single_record(record)
            
        return record
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid UUID format")
    finally:
        db_session.close()


def _migrate_ocr_data(record: dict) -> dict:
    """Back-compat: convert item_list format to dynamic table_headers/table_rows."""
    import copy
    record = copy.deepcopy(record)
    ocr = record.get("ocr_data")
    if not ocr:
        return record
    if ocr.get("table_headers") or ocr.get("table_rows"):
        return record  # already new format
    items = ocr.get("item_list") or []
    if not items:
        return record
    # Build dynamic headers from the keys present in items
    FIELD_LABELS = {
        "code": "Code", "name": "Description", "quantity": "Qty",
        "unit_price": "Unit Price", "line_discount": "Discount",
        "line_discount_type": "Disc Type", "line_tax": "Tax", "line_total": "Total"
    }
    header_keys = list(FIELD_LABELS.keys())
    headers = [FIELD_LABELS[k] for k in header_keys]
    rows = []
    for item in items:
        cells = [str(item.get(k, "") or "") for k in header_keys]
        rows.append({"cells": cells})
    ocr["table_headers"] = headers
    ocr["table_rows"] = rows
    record["ocr_data"] = ocr
    return record


@router.get("/v2/supplier-invoices/{invoice_id}/analytics")
async def get_invoice_item_analytics(invoice_id: str, current_user: User = Depends(get_current_user)):
    db = _load_db()
    record, _ = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)
    if _is_immediate_sales_invoice(record):
        raise HTTPException(
            status_code=409,
            detail="Item analytics is only available for Warehouse PO invoices (Immediate Sales POs are excluded from analytics).",
        )
        
    ocr = record.get("ocr_data", {})
    grn = record.get("grn_data", {})
    if grn and "pre_grn_analytics" in grn:
        return grn["pre_grn_analytics"]
        
    rows = ocr.get("table_rows", [])
    
    headers = ocr.get("table_headers", [])
    code_idx = -1
    for i, h in enumerate(headers):
        h_low = str(h).lower()
        if "code" in h_low or "item" in h_low or "part" in h_low:
            code_idx = i
            break
            
    item_codes = []
    if code_idx != -1:
        for r in rows:
            cells = r.get("cells", [])
            if len(cells) > code_idx:
                c = str(cells[code_idx]).strip()
                if c:
                    item_codes.append(c)
                    
    # Ensure uniqueness
    item_codes = list(set(item_codes))
    
    if not item_codes:
        return {}
        
    from app.services.erp_adapter import fetch_item_analytics_all_branches
    analytics = await fetch_item_analytics_all_branches(item_codes)
    return analytics


@router.get("/v2/supplier-invoices/{invoice_id}/erp-po")
async def get_erp_po(invoice_id: str, current_user: User = Depends(get_current_user)):
    """
    Fetch the ERP Purchase Order linked to this invoice.
    Always calls the ERP fresh — never serves stale cached data.
    This means once an adjustment is accepted by the ERP, the next
    call to this endpoint automatically returns updated quantities.
    """
    db = _load_db()
    record, _ = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)

    ocr_data = record.get("ocr_data") or {}
    po_number = str(ocr_data.get("po_number") or "").strip()

    if not po_number or po_number.lower() in ("", "null", "n/a", "none"):
        raise HTTPException(
            status_code=422,
            detail="No PO number was detected in this invoice. Cannot fetch from ERP.",
        )

    try:
        erp_po = await fetch_po_by_number(po_number)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))

    if not erp_po:
        raise HTTPException(
            status_code=404,
            detail=f"PO number '{po_number}' was not found in the ERP system.",
        )

    enriched_po = _enrich_erp_po_for_immediate_sales(erp_po, po_number)
    enriched_po["learned_mappings"] = _get_learned_mappings_for_invoice(record, enriched_po)
    return enriched_po


@router.get("/v2/supplier-invoices/{invoice_id}/item-analysis")
async def get_item_analysis(invoice_id: str, current_user: User = Depends(get_current_user)):
    """
    Generate a line-by-line analysis report comparing the uploaded invoice against the ERP PO.
    """
    db = _load_db()
    record, _ = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)

    ocr_data = record.get("ocr_data") or {}
    po_number = str(ocr_data.get("po_number") or "").strip()

    if not po_number or po_number.lower() in ("", "null", "n/a", "none"):
        raise HTTPException(
            status_code=422,
            detail="No PO number was detected in this invoice. Cannot perform analysis.",
        )

    try:
        erp_po = await fetch_po_by_number(po_number)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))

    if not erp_po:
        raise HTTPException(
            status_code=404,
            detail=f"PO number '{po_number}' was not found in the ERP system.",
        )

    erp_po = _enrich_erp_po_for_immediate_sales(erp_po, po_number)

    def normalize(code):
        return re.sub(r'[^A-Z0-9]', '', str(code or '').upper())

    # Create a map for ERP PO items
    erp_item_map = {}
    for item in erp_po.get("items", []):
        if item.get("code"):
            erp_item_map[normalize(item["code"])] = item

    analysis_results = []
    
    # Check invoice items against ERP PO
    processed_erp_codes = set()
    erp_po_items_list = erp_po.get("items", []) or []
    learned_mappings = _get_learned_mappings_for_invoice(record, erp_po)
    for inv_item in ocr_data.get("item_list", []):
        inv_code = inv_item.get("code")
        inv_norm_code = normalize(inv_code) if inv_code else ""
        inv_name = inv_item.get("name") or "Unknown"
        inv_qty = inv_item.get("quantity", 0)
        inv_price = inv_item.get("unit_price", 0.0)
        
        erp_match = erp_item_map.get(inv_norm_code) if inv_norm_code else None
        if not erp_match:
            erp_match = _match_invoice_item_to_erp_po(
                inv_code, inv_name, erp_po_items_list, learned_mappings=learned_mappings
            )
            if erp_match and erp_match.get("code"):
                inv_norm_code = normalize(erp_match.get("code"))
        if erp_match:
            processed_erp_codes.add(inv_norm_code)
            erp_qty = erp_match.get("ordered_qty", 0)
            erp_price = erp_match.get("unit_price", 0.0)
            
            qty_diff = inv_qty - erp_qty
            price_diff = inv_price - erp_price
            
            if qty_diff == 0 and price_diff == 0:
                match_status = "MATCHED"
            elif qty_diff != 0 and price_diff != 0:
                match_status = "QTY_AND_PRICE_MISMATCH"
            elif qty_diff != 0:
                match_status = "QTY_MISMATCH"
            else:
                match_status = "PRICE_MISMATCH"
                
            analysis_results.append({
                "item_code": inv_code or erp_match.get("code"),
                "item_name": inv_name or erp_match.get("name"),
                "invoice_qty": inv_qty,
                "erp_qty": erp_qty,
                "qty_diff": qty_diff,
                "invoice_price": inv_price,
                "erp_price": erp_price,
                "price_diff": price_diff,
                "match_status": match_status
            })
        else:
            analysis_results.append({
                "item_code": inv_code,
                "item_name": inv_name,
                "invoice_qty": inv_qty,
                "erp_qty": 0,
                "qty_diff": inv_qty,
                "invoice_price": inv_price,
                "erp_price": 0.0,
                "price_diff": inv_price,
                "match_status": "UNEXPECTED_ITEM"
            })
            
    # Check for missing items from PO
    for erp_code, erp_item in erp_item_map.items():
        if erp_code not in processed_erp_codes:
            analysis_results.append({
                "item_code": erp_item.get("code"),
                "item_name": erp_item.get("name"),
                "invoice_qty": 0,
                "erp_qty": erp_item.get("ordered_qty", 0),
                "qty_diff": -erp_item.get("ordered_qty", 0),
                "invoice_price": 0.0,
                "erp_price": erp_item.get("unit_price", 0.0),
                "price_diff": -erp_item.get("unit_price", 0.0),
                "match_status": "MISSING_IN_INVOICE"
            })
            
    return {
        "invoice_id": invoice_id,
        "po_number": po_number,
        "analysis": analysis_results
    }


@router.post("/v2/supplier-invoices/{invoice_id}/adjust-po")
async def adjust_po(invoice_id: str, body: dict, request: Request = None, current_user: User = Depends(get_current_user)):
    """
    Send a PO adjustment (partial delivery change) to the ERP.

    Request body:
    {
        "changes": [
            { "code": "OIL-FLT-ZVW30", "name": "Oil Filter", "adjusted_qty": 4 },
            ...
        ]
    }

    We do NOT modify the local PO record. The ERP is the source of truth.
    On next /erp-po fetch, the updated quantities will appear automatically.
    """
    actor_user = (
        getattr(current_user, "username", None)
        or _extract_optional_username(request)
        or "Manual Adjust"
    )
    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")
    _assert_branch_access(record.get("branch"), current_user)

    ocr_data = record.get("ocr_data") or {}
    po_number = str(ocr_data.get("po_number") or "").strip()

    if not po_number or po_number.lower() in ("", "null", "n/a", "none"):
        raise HTTPException(
            status_code=422,
            detail="No PO number found in this invoice. Cannot send adjustment.",
        )

    changes = body.get("changes", [])
    if not changes:
        raise HTTPException(status_code=400, detail="No changes provided.")

    target_sbu = (record.get("grn_data") or {}).get("sbu") or resolve_write_sbu(record.get("branch"))

    try:
        erp_response = await send_po_change_request(po_number, changes, sbu=target_sbu)
    except RuntimeError as e:
        raise HTTPException(status_code=502, detail=str(e))

    # Record the adjustment in local DB (audit trail only)
    record["adjustment_status"] = "SENT"
    record.setdefault("adjustment_history", []).append({
        "sent_at": _colombo_now().isoformat(),
        "po_number": po_number,
        "sbu": target_sbu,
        "source": "MANUAL_ADJUST",
        "updated_by": actor_user,
        "changes": changes,
        "erp_response": erp_response,
    })

    db[idx] = record
    _save_single_record(record)

    return {
        "adjustment_status": "SENT",
        "erp_response": erp_response,
    }


@router.delete("/v2/supplier-invoices/{invoice_id}")
async def delete_supplier_invoice(invoice_id: str, current_user: User = Depends(get_current_user)):
    db = _load_db()
    record, idx = _find_record(db, invoice_id)

    if not record:
        # Already gone — return success so the frontend can clean up
        return {"message": "Invoice already deleted or not found."}
        
    branch = get_branch_from_username(current_user.username)
    if branch and record.get("branch") != branch:
        raise HTTPException(status_code=403, detail="Not authorized to delete this invoice")

    # Accounting control: block hard-delete once an invoice is synced to WebERP (GRN / SI#) or paid
    grn = record.get("grn_data") if isinstance(record.get("grn_data"), dict) else {}
    si = record.get("erp_supplier_invoice_data") if isinstance(record.get("erp_supplier_invoice_data"), dict) else {}
    adj_status = str(record.get("adjustment_status") or "").strip().upper()
    pay_status = str(record.get("payment_status") or record.get("status") or "").strip().upper()

    is_paid_rec = pay_status in ("PAID", "COMPLETED")
    is_synced_rec = bool(grn.get("grn_number") or si.get("supplier_invoice_number"))

    session = SessionLocal()
    try:
        from uuid import UUID
        try:
            inv_uuid = UUID(str(invoice_id))
        except ValueError:
            inv_uuid = invoice_id
        inv = session.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
        if inv:
            db_status = str(inv.status or "").strip().upper()
            db_grn = inv.grn_data if isinstance(inv.grn_data, dict) else {}
            db_si = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
            if is_paid_rec or db_status in ("PAID", "COMPLETED") or inv.payment_id is not None:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete a supplier invoice that has already been paid.",
                )
            if is_synced_rec or db_grn.get("grn_number") or db_si.get("supplier_invoice_number"):
                raise HTTPException(
                    status_code=409,
                    detail="Cannot delete a supplier invoice after it has been synced to WebERP (GRN / SI posted).",
                )

            # Safe to delete: unsynced & unpaid draft/pending invoice only
            invoice_file = record.get("invoice_file", "")
            if invoice_file:
                file_path = os.path.join(UPLOADS_DIR, invoice_file)
                if os.path.exists(file_path):
                    try:
                        os.remove(file_path)
                    except OSError:
                        pass

            session.delete(inv)
            session.commit()
    finally:
        session.close()

    return {"message": "Supplier invoice deleted successfully."}

@router.post("/v2/supplier-invoices/{invoice_id}/request-approval")
async def request_owner_approval(invoice_id: str, current_user: User = Depends(get_current_user)):
    db_session = SessionLocal()
    try:
        from app.models import SupplierInvoice
        from uuid import UUID
        
        try:
            inv_uuid = UUID(invoice_id)
        except ValueError:
            raise HTTPException(status_code=404, detail="Invoice not found")

        inv = db_session.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
        if not inv:
            raise HTTPException(status_code=404, detail="Invoice not found")
            
        inv.approval_status = "PENDING_APPROVAL"
        db_session.commit()
        
        # update JSON cache
        json_db = _load_db()
        record, idx = _find_record(json_db, invoice_id)
        if record:
            record["approval_status"] = "PENDING_APPROVAL"
            json_db[idx] = record
            _save_single_record(record)
            
        return {"status": "success", "approval_status": "PENDING_APPROVAL"}
    finally:
        db_session.close()


def _parse_preview_float(val, default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    try:
        if isinstance(val, (int, float)):
            return float(val)
        cleaned = re.sub(r"[^\d.\-]", "", str(val).replace(",", ""))
        return float(cleaned) if cleaned and cleaned not in ("-", ".", "-.") else default
    except (ValueError, TypeError):
        return default


def _extract_invoice_line_items_for_preview(record: dict) -> list[dict]:
    """
    Extract normalized line items for pre-payment & invoice analytics from grn_data / ocr_data.
    - Uses net landed unit cost after line discounts & prorated header discounts so margins are accurate.
    - Fixes legacy GRN items that only stored `amount` without `unit_price`.
    """
    ocr = record.get("ocr_data") or {}
    grn = record.get("grn_data") or {}

    # Build quick lookup from ocr table_rows in case GRN items are missing unit_price
    ocr_row_by_code: dict[str, dict] = {}
    parsed_ocr_rows: list[dict] = []
    if ocr.get("table_headers") and ocr.get("table_rows"):
        headers = [str(h).lower().strip() for h in ocr["table_headers"]]
        code_idx = next((i for i, h in enumerate(headers) if "part" in h or "code" in h), -1)
        if code_idx == -1:
            code_idx = next((i for i, h in enumerate(headers) if ("item" in h and "desc" not in h) or "ref" in h), -1)
        qty_idx = next((i for i, h in enumerate(headers) if h == "qty" or "qty" in h or "quantity" in h), -1)
        price_idx = next((i for i, h in enumerate(headers) if "discounted" in h or "net price" in h or "net rate" in h), -1)
        if price_idx == -1:
            price_idx = next(
                (i for i, h in enumerate(headers) if ("price" in h or "rate" in h or h == "@" or h.startswith("@")) and "discounted" not in h),
                -1,
            )
        desc_idx = next((i for i, h in enumerate(headers) if "desc" in h or "name" in h), -1)
        amount_idx = next(
            (i for i, h in enumerate(headers) if "amount" in h or "total" in h or "value" in h or h in ("rs", "rs.", "lkr")),
            -1,
        )
        disc_idx = next(
            (i for i, h in enumerate(headers) if ("disc" in h or "dis%" in h or "dis.%" in h or h == "dis") and "discounted" not in h),
            -1,
        )
        is_net_price_col = price_idx != -1 and ("discounted" in headers[price_idx] or "net" in headers[price_idx])

        for row in ocr["table_rows"]:
            cells = row.get("cells", []) if isinstance(row, dict) else []
            c_raw = str(cells[code_idx]).strip() if (0 <= code_idx < len(cells)) else ""
            d_raw = str(cells[desc_idx]).strip() if (0 <= desc_idx < len(cells)) else ""
            if not c_raw and not d_raw:
                continue
            q_val = _parse_preview_float(cells[qty_idx] if (0 <= qty_idx < len(cells)) else 1, 1.0)
            raw_p_val = _parse_preview_float(cells[price_idx] if (0 <= price_idx < len(cells)) else 0, 0.0)
            p_val = raw_p_val
            a_val = _parse_preview_float(cells[amount_idx] if (0 <= amount_idx < len(cells)) else 0, 0.0)

            if not is_net_price_col and disc_idx != -1 and disc_idx < len(cells) and raw_p_val > 0:
                disc_val = _parse_preview_float(cells[disc_idx], 0.0)
                if disc_val > 0:
                    if "%" in headers[disc_idx]:
                        p_val = round(raw_p_val * (1.0 - (disc_val / 100.0)), 4)
                    else:
                        p_val = round(max(0.0, raw_p_val - disc_val), 4)

            if p_val <= 0 and a_val > 0 and q_val > 0:
                p_val = round(a_val / q_val, 4)
            elif a_val > 0 and q_val > 0 and p_val > 0 and (q_val * p_val - a_val) > 0.5:
                # Line total already reflects a discount that wasn't applied to raw unit_price
                p_val = round(a_val / q_val, 4)

            if a_val <= 0 and p_val > 0 and q_val > 0:
                a_val = round(q_val * p_val, 2)

            row_obj = {
                "item_code": c_raw or d_raw[:20],
                "description": d_raw or c_raw,
                "qty": q_val,
                "unit_price": p_val,
                "gross_unit_price": raw_p_val if raw_p_val > p_val + 0.01 else None,
                "total": a_val,
            }
            parsed_ocr_rows.append(row_obj)
            if c_raw:
                ocr_row_by_code[c_raw.upper()] = row_obj

    from_grn = bool(grn.get("si_items") or grn.get("items"))
    raw_items = grn.get("si_items") or grn.get("items") or ocr.get("item_list") or parsed_ocr_rows or []
    normalized: list[dict] = []
    for it in raw_items:
        if not isinstance(it, dict):
            continue
        code = str(it.get("item_code") or it.get("code") or it.get("item_number") or "").strip()
        desc = str(it.get("description") or it.get("name") or code).strip()
        if not code and not desc:
            continue
        inv_qty = _parse_preview_float(
            it.get("qty") if it.get("qty") is not None else it.get("quantity"),
            1.0,
        )
        raw_price = _parse_preview_float(
            it.get("unit_price") if it.get("unit_price") is not None else it.get("price"),
            0.0,
        )
        inv_price = raw_price
        gross_price = _parse_preview_float(it.get("gross_unit_price"), 0.0) or (raw_price if raw_price > 0 else 0.0)
        inv_total = _parse_preview_float(
            it.get("total")
            if it.get("total") is not None
            else (it.get("line_total") if it.get("line_total") is not None else it.get("amount")),
            0.0,
        )

        # Apply line-level discounts when reading from ocr.item_list (or legacy rows with gross unit_price)
        line_disc = _parse_preview_float(it.get("line_discount"), 0.0)
        line_disc_type = str(it.get("line_discount_type") or "").strip().upper()
        if not from_grn and line_disc > 0 and raw_price > 0:
            if line_disc_type == "AMOUNT":
                inv_price = round(max(0.0, raw_price - line_disc), 4)
            else:
                inv_price = round(raw_price * (1.0 - (line_disc / 100.0)), 4)

        # Derive net unit price from line_total / qty when unit_price is missing OR still pre-discount gross
        if inv_price <= 0 and inv_total > 0 and inv_qty > 0:
            inv_price = round(inv_total / inv_qty, 4)
        elif not from_grn and inv_total > 0 and inv_qty > 0 and inv_price > 0 and (inv_qty * inv_price - inv_total) > 0.5:
            inv_price = round(inv_total / inv_qty, 4)
        elif inv_total <= 0 and inv_price > 0 and inv_qty > 0:
            inv_total = round(inv_qty * inv_price, 2)
        elif inv_price <= 0 and inv_total <= 0 and code.upper() in ocr_row_by_code:
            fallback = ocr_row_by_code[code.upper()]
            inv_price = fallback["unit_price"]
            inv_total = fallback["total"]
            if fallback.get("gross_unit_price"):
                gross_price = fallback["gross_unit_price"]

        normalized.append({
            "item_code": code,
            "description": desc,
            "qty": inv_qty,
            "unit_price": round(inv_price, 2),
            "gross_unit_price": round(gross_price, 2) if gross_price > inv_price + 0.01 else None,
            "total": round(inv_total, 2),
        })

    # Proportionally prorate invoice-level header_discount for unsynced OCR previews (matching sync-to-erp)
    if not from_grn and normalized:
        hd_val = _parse_preview_float(ocr.get("header_discount"), 0.0)
        gt_val = _parse_preview_float(ocr.get("grand_total"), 0.0)
        gross_sum = sum(float(x.get("total") or 0.0) for x in normalized)
        if hd_val > 0 and gt_val > 0 and gross_sum > gt_val + 0.05:
            ratio = gt_val / gross_sum
            running = 0.0
            last_nz = max((i for i, x in enumerate(normalized) if float(x.get("total") or 0.0) > 0), default=-1)
            for idx_n, x in enumerate(normalized):
                orig_t = float(x.get("total") or 0.0)
                q_n = float(x.get("qty") or 1.0)
                if orig_t <= 0:
                    continue
                if x.get("gross_unit_price") is None and x.get("unit_price", 0) > 0:
                    x["gross_unit_price"] = x["unit_price"]
                if idx_n == last_nz:
                    new_t = round(gt_val - running, 2)
                else:
                    new_t = round(orig_t * ratio, 2)
                    running += new_t
                x["total"] = new_t
                if q_n > 0:
                    x["unit_price"] = round(new_t / q_n, 2)

    return normalized


def _resolve_pre_grn_item_snapshot(
    pre_grn_map: dict,
    code: str,
    canonical_code: str,
    *,
    is_prod_mode: bool,
) -> dict | None:
    """Resolve All-KTH stock & prior cost snapshot for a SKU from grn_data['pre_grn_analytics']."""
    if not isinstance(pre_grn_map, dict) or not pre_grn_map:
        return None
    candidates = [code, code.upper(), canonical_code, canonical_code.upper()]
    b_dict = None
    for cand in candidates:
        if cand and isinstance(pre_grn_map.get(cand), dict):
            b_dict = pre_grn_map[cand]
            break
    if b_dict is None:
        up_targets = {c.upper() for c in candidates if c}
        for k, v in pre_grn_map.items():
            if str(k).strip().upper() in up_targets and isinstance(v, dict):
                b_dict = v
                break
    if not isinstance(b_dict, dict) or not b_dict:
        return None

    total_stk = 0.0
    best_cost = 0.0
    best_po_date = ""
    best_po_no = ""
    best_branch = ""
    best_ts = -1.0
    best_sell = 0.0
    best_sell_branch = ""
    best_sold = 0.0

    for b_k, b_v in b_dict.items():
        if not isinstance(b_v, dict):
            continue
        if is_prod_mode and str(b_k).lower() == "test_spareparts":
            continue
        total_stk += max(0.0, _parse_preview_float(b_v.get("current_stock"), 0.0))
        s_val = _parse_preview_float(b_v.get("last_sell_price"), 0.0)
        if s_val > 0 and (best_sell <= 0 or (str(best_sell_branch).lower() == "test_spareparts" and str(b_k).lower() != "test_spareparts")):
            best_sell = s_val
            best_sell_branch = str(b_k)
        sold_v = _parse_preview_float(b_v.get("sold_since_last"), 0.0)
        if sold_v > best_sold:
            best_sold = sold_v
        c_val = _parse_preview_float(b_v.get("last_cost"), 0.0)
        if c_val > 0:
            d_str = str(b_v.get("last_po_date") or "").strip()
            ts_val = 0.0
            for fmt_s in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
                try:
                    ts_val = datetime.strptime(d_str[:10], fmt_s).timestamp()
                    break
                except Exception:
                    pass
            if ts_val > best_ts or (ts_val == best_ts and best_cost <= 0):
                best_ts = ts_val
                best_cost = c_val
                best_po_date = d_str
                best_po_no = str(b_v.get("last_po_no") or "").strip()
                best_branch = str(b_k)

    return {
        "total_kth_stock": round(total_stk, 2),
        "last_cost": round(best_cost, 2),
        "last_po_date": best_po_date,
        "last_po_no": best_po_no,
        "selected_branch": best_branch,
        "last_sell_price": round(best_sell, 2),
        "last_sell_price_branch": best_sell_branch or None,
        "sold_since_last": round(best_sold, 2),
    }


def _detect_potential_duplicates(record: dict, all_records: list[dict]) -> list[str]:
    """Return IDs of other entered invoices that look like a duplicate of `record` (same supplier + invoice #, or same supplier + total + date)."""
    cur_id = str(record.get("id") or "")
    ocr = record.get("ocr_data") or {}
    grn = record.get("grn_data") or {}
    sup = str(grn.get("erp_supplier_name") or ocr.get("supplier") or "").strip().upper()
    if not sup or sup in ("UNKNOWN", "UNKNOWN SUPPLIER"):
        return []
    inv_no = re.sub(r"[^A-Z0-9]", "", str(ocr.get("invoice_number") or "").strip().upper())
    placeholder_nos = {"NA", "NONE", "NULL", "UNKNOWN", "DRAFT", "INV", "PENDING"}
    if inv_no in placeholder_nos:
        inv_no = ""
    inv_date = str(ocr.get("invoice_date") or ocr.get("date") or "").strip()[:10]
    gt = round(_parse_preview_float(ocr.get("grand_total"), 0.0), 2)

    dup_ids: list[str] = []
    for other in all_records:
        oid = str(other.get("id") or "")
        if not oid or oid == cur_id:
            continue
        o_ocr = other.get("ocr_data") or {}
        o_grn = other.get("grn_data") or {}
        o_sup = str(o_grn.get("erp_supplier_name") or o_ocr.get("supplier") or "").strip().upper()
        if o_sup != sup:
            continue
        o_inv_no = re.sub(r"[^A-Z0-9]", "", str(o_ocr.get("invoice_number") or "").strip().upper())
        if o_inv_no in placeholder_nos:
            o_inv_no = ""
        if inv_no and len(inv_no) >= 3 and o_inv_no == inv_no:
            dup_ids.append(oid)
            continue
        o_date = str(o_ocr.get("invoice_date") or o_ocr.get("date") or "").strip()[:10]
        o_gt = round(_parse_preview_float(o_ocr.get("grand_total"), 0.0), 2)
        if gt > 0 and inv_date and o_gt == gt and o_date == inv_date:
            dup_ids.append(oid)
    return dup_ids


def _resolve_invoice_payment_meta_map(invoice_ids: list[str]) -> dict[str, dict]:
    """Fetch due dates, aging, approval, and linked SupplierPayment details in one SQLAlchemy pass."""
    if not invoice_ids:
        return {}
    db = SessionLocal()
    try:
        from uuid import UUID
        from sqlalchemy.orm import joinedload
        from app.models import SupplierInvoice, Supplier

        uuids = []
        for raw_id in invoice_ids:
            try:
                uuids.append(UUID(str(raw_id)))
            except ValueError:
                pass
        if not uuids:
            return {}

        rows = (
            db.query(SupplierInvoice)
            .options(joinedload(SupplierInvoice.payment))
            .filter(SupplierInvoice.id.in_(uuids))
            .all()
        )
        suppliers_db = db.query(Supplier).all()
        terms_map = {
            (s.name or "").strip().upper(): s.payment_terms
            for s in suppliers_db
            if s.name and s.payment_terms
        }

        out: dict[str, dict] = {}
        for inv in rows:
            ocr = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
            grn = inv.grn_data if isinstance(inv.grn_data, dict) else {}
            epd = inv.erp_payment_data if isinstance(inv.erp_payment_data, dict) else {}
            sup_name = str(grn.get("erp_supplier_name") or ocr.get("supplier") or "").strip()
            inv_date = ocr.get("invoice_date") or ocr.get("date") or inv.invoice_date
            terms = (
                (str(ocr.get("payment_terms")).strip() if ocr.get("payment_terms") else None)
                or terms_map.get(sup_name.upper())
                or "Due 20th Of the Following Month"
            )
            due_date_str, is_overdue, days_overdue, days_until_due = _calculate_due_date_and_status(inv_date, terms)

            pay_status = str(inv.status or "UNPAID").strip().upper()
            is_paid = pay_status in ("PAID", "COMPLETED") or inv.payment_id is not None
            if is_paid:
                is_overdue = False
                days_overdue = 0

            p = inv.payment
            cheque_no = str(
                epd.get("cheque_number_used")
                or epd.get("cheque_number")
                or (p.cheque_number if p else "")
                or ""
            ).strip() or None
            pay_method = str(
                epd.get("payment_method")
                or (p.payment_method if p else "")
                or ""
            ).strip() or None
            erp_pay_ref = str(
                epd.get("erp_reference")
                or (p.erp_reference if p else "")
                or ""
            ).strip() or None
            paid_at = (
                str(epd.get("payment_date") or "").strip()
                or (p.created_at.isoformat() if (p and p.created_at) else None)
            )

            out[str(inv.id)] = {
                "payment_status": "PAID" if is_paid else pay_status,
                "is_paid": is_paid,
                "due_date": due_date_str or (str(inv.due_date) if inv.due_date else None),
                "payment_terms": terms,
                "is_overdue": bool(is_overdue),
                "days_overdue": int(days_overdue or 0),
                "days_until_due": int(days_until_due or 0),
                "approved_by": inv.approved_by,
                "payment_id": str(inv.payment_id) if inv.payment_id else None,
                "payment_method": pay_method,
                "cheque_number": cheque_no,
                "paid_at": paid_at,
                "erp_payment_reference": erp_pay_ref,
            }
        return out
    except Exception as e:
        print(f"Warning: could not resolve invoice payment meta: {e}")
        return {}
    finally:
        db.close()


def _build_local_price_history(
    all_records: list[dict],
    target_codes_upper: set[str],
    exclude_invoice_id: str | None = None,
) -> dict[str, list[dict]]:
    """Build recent historical purchase rates per SKU from stored PostgreSQL invoices (fast, in-memory)."""
    history_map: dict[str, list[dict]] = {}
    if not target_codes_upper:
        return history_map

    for rec in all_records:
        rec_id = str(rec.get("id") or "")
        if exclude_invoice_id and rec_id == str(exclude_invoice_id):
            continue
        ocr = rec.get("ocr_data") or {}
        grn = rec.get("grn_data") or {}
        si_items = _extract_invoice_line_items_for_preview(rec)
        if not si_items:
            continue
        rec_date = str(
            grn.get("grn_date")
            or grn.get("date_recd")
            or ocr.get("invoice_date")
            or ocr.get("date")
            or (rec.get("uploaded_at") or "")[:10]
        ).strip()
        rec_inv_no = str(ocr.get("invoice_number") or rec.get("invoice_no") or "").strip()
        rec_po = str(rec.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
        rec_sup = str(grn.get("erp_supplier_name") or ocr.get("supplier") or "Unknown").strip()
        rec_branch = str(rec.get("branch") or grn.get("sbu") or "").strip()

        for it in si_items:
            c_up = str(it.get("item_code") or "").strip().upper()
            if c_up not in target_codes_upper:
                continue
            u_price = float(it.get("unit_price") or 0.0)
            if u_price <= 0:
                continue
            history_map.setdefault(c_up, []).append({
                "invoice_id": rec_id,
                "invoice_number": rec_inv_no,
                "po_number": rec_po,
                "date": rec_date,
                "supplier": rec_sup,
                "qty": it.get("qty", 1),
                "unit_price": round(u_price, 2),
                "branch": rec_branch,
            })

    for c_up, entries in history_map.items():
        entries.sort(key=lambda e: e.get("date") or "", reverse=True)
        history_map[c_up] = entries[:5]

    return history_map


def _build_invoice_preview_payload(
    record: dict,
    *,
    all_records: list[dict],
    erp_po: dict | None,
    best_analytics_map: dict,
    price_history_map: dict,
    can_approve: bool,
    payment_meta: dict | None = None,
) -> dict:
    """Assemble full enriched pre-payment & accountant analytics payload for a single invoice."""
    invoice_id = str(record.get("id") or "")
    ocr = record.get("ocr_data") or {}
    grn = record.get("grn_data") or {}
    si = record.get("erp_supplier_invoice_data") or {}
    si_items = _extract_invoice_line_items_for_preview(record)
    po_number = str(record.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
    branch = str(record.get("branch") or grn.get("sbu") or "spareparts").strip()

    is_prod_mode = bool(get_supplier_erp_settings().get("production_mode", False))
    is_grn_synced = bool(grn.get("grn_number") or str(record.get("adjustment_status") or "").upper() == "SENT")
    pre_grn_map = grn.get("pre_grn_analytics") if isinstance(grn.get("pre_grn_analytics"), dict) else {}
    pre_grn_timing = str(grn.get("pre_grn_analytics_timing") or "").strip().lower()

    # Build PO item lookup map
    po_item_map = {}
    if erp_po and isinstance(erp_po.get("items"), list):
        for p_it in erp_po["items"]:
            c_key = str(p_it.get("code") or "").strip().upper()
            if c_key:
                po_item_map[c_key] = p_it

    # Build cumulative original baseline lookup map from adjustment_history (earliest original qty/price)
    adj_map = {}
    for entry in (record.get("adjustment_history") or []):
        if not isinstance(entry, dict):
            continue
        for chg in (entry.get("changes") or []):
            if not isinstance(chg, dict):
                continue
            c_key = str(chg.get("code") or "").strip().upper()
            if c_key and c_key not in adj_map:
                adj_map[c_key] = chg

    branch_labels = {
        "borella": "Borella",
        "maradana": "Maradana",
        "panchikawaththa": "Panchikawaththa",
        "panchikawatta": "Panchikawaththa",
        "spareparts": "Spareparts",
        "legacy_old_spareparts": "Spareparts (Legacy)",
        "test_spareparts": "Test Sandbox",
    }

    lines_sum_total = sum(float(x.get("total") or 0.0) for x in si_items)
    grand_total_est = _parse_preview_float(ocr.get("grand_total"), 0.0) or round(lines_sum_total, 2)

    enriched_items = []
    stock_bases_seen: set[str] = set()

    for it in si_items:
        code = str(it.get("item_code") or "").strip()
        code_upper = code.upper()
        desc = str(it.get("description") or code).strip()
        inv_qty = float(it.get("qty") or 1.0)
        inv_price = float(it.get("unit_price") or 0.0)
        gross_unit_price = it.get("gross_unit_price")
        inv_total = float(it.get("total") or round(inv_qty * inv_price, 2))

        # Match against PO baseline
        adj = adj_map.get(code_upper)
        po_it = po_item_map.get(code_upper)
        if not po_it and erp_po and erp_po.get("items"):
            po_it = _match_invoice_item_to_erp_po(
                code,
                desc,
                erp_po.get("items", []),
                learned_mappings=_get_learned_mappings_for_invoice(record, erp_po),
            )
            if po_it and not adj:
                matched_po_code_up = str(po_it.get("code") or "").strip().upper()
                adj = adj_map.get(matched_po_code_up)

        if adj:
            orig_po_qty = _parse_preview_float(adj.get("old_qty"), inv_qty)
            orig_po_price = _parse_preview_float(adj.get("old_price"), inv_price)
            po_adjusted = bool(abs(orig_po_qty - inv_qty) > 1e-6 or abs(orig_po_price - inv_price) > 0.01)
        elif po_it:
            orig_po_qty = _parse_preview_float(po_it.get("ordered_qty"), inv_qty)
            orig_po_price = _parse_preview_float(po_it.get("unit_price"), inv_price)
            po_adjusted = bool(abs(orig_po_qty - inv_qty) > 1e-6 or abs(orig_po_price - inv_price) > 0.01)
        else:
            orig_po_qty = None
            orig_po_price = None
            po_adjusted = False

        qty_diff = round(inv_qty - orig_po_qty, 4) if orig_po_qty is not None else 0.0
        price_diff = round(inv_price - orig_po_price, 2) if orig_po_price is not None else 0.0

        # Resolved cross-branch analytics (canonical code, sandbox-aware)
        best = best_analytics_map.get(code) or best_analytics_map.get(code_upper) or {}
        canonical_code = str(best.get("item_code") or code)
        all_branches = best.get("all_branches") or {}
        breakdown = best.get("branch_stock_breakdown") or []

        branch_norm = "panchikawaththa" if branch.lower() == "panchikawatta" else branch.lower()
        branch_data = all_branches.get(branch_norm) or all_branches.get(branch) or {}
        branch_stock = _parse_preview_float(branch_data.get("current_stock"), 0.0)

        last_cost = _parse_preview_float(best.get("last_cost"), 0.0)
        last_po_date = str(best.get("last_po_date") or "").strip()
        last_po_no = str(best.get("last_po_no") or "").strip()
        selected_analytics_branch = str(best.get("selected_branch") or "").strip()
        last_sell = _parse_preview_float(best.get("last_sell_price"), 0.0)
        last_sell_branch = str(best.get("last_sell_price_branch") or "").strip() or None
        sold_since = _parse_preview_float(best.get("sold_since_last"), 0.0)
        live_kth_stock = _parse_preview_float(best.get("total_kth_stock"), 0.0)

        # Pre-GRN snapshot resolution (for exact Old -> New All-KTH Stock & avoiding self-comparison)
        snap = _resolve_pre_grn_item_snapshot(
            pre_grn_map, code, canonical_code, is_prod_mode=is_prod_mode
        )

        # Graceful fallback to saved pre-GRN snapshot if live WebERP analytics was temporarily unavailable
        if not best and snap:
            if last_cost <= 0 and snap.get("last_cost", 0) > 0:
                last_cost = float(snap["last_cost"])
                last_po_date = str(snap.get("last_po_date") or last_po_date)
                last_po_no = str(snap.get("last_po_no") or last_po_no)
                selected_analytics_branch = str(snap.get("selected_branch") or selected_analytics_branch)
            if last_sell <= 0 and snap.get("last_sell_price", 0) > 0:
                last_sell = float(snap["last_sell_price"])
                last_sell_branch = snap.get("last_sell_price_branch") or last_sell_branch
            if sold_since <= 0 and snap.get("sold_since_last", 0) > 0:
                sold_since = float(snap["sold_since_last"])
            if live_kth_stock <= 0 and snap.get("total_kth_stock") is not None:
                live_kth_stock = round(
                    float(snap["total_kth_stock"]) + (inv_qty if pre_grn_timing == "before_grn" else 0.0),
                    2,
                )

        # Avoid self-comparison when WebERP's latest PO IS this invoice's own PO
        sku_history = [
            h for h in (price_history_map.get(code_upper) or [])
            if str(h.get("invoice_id") or "") != invoice_id
        ]
        if po_number and last_po_no and last_po_no.upper() == po_number.upper():
            # 1) True pre-GRN snapshot captured BEFORE create_grn()
            if (
                pre_grn_timing == "before_grn"
                and snap
                and snap["last_cost"] > 0
                and str(snap.get("last_po_no") or "").upper() != po_number.upper()
            ):
                last_cost = float(snap["last_cost"])
                last_po_date = str(snap.get("last_po_date") or "")
                last_po_no = str(snap.get("last_po_no") or "")
                selected_analytics_branch = str(snap.get("selected_branch") or selected_analytics_branch)
            else:
                # 2) Another branch's historical cost with a different PO, else local history
                alt_branch = next(
                    (
                        b for b in breakdown
                        if _parse_preview_float(b.get("last_cost"), 0.0) > 0
                        and str(b.get("last_po_no") or "").upper() != po_number.upper()
                    ),
                    None,
                )
                if alt_branch:
                    last_cost = _parse_preview_float(alt_branch.get("last_cost"), last_cost)
                    last_po_date = str(alt_branch.get("last_po_date") or last_po_date)
                    last_po_no = str(alt_branch.get("last_po_no") or last_po_no)
                    selected_analytics_branch = str(alt_branch.get("key") or selected_analytics_branch)
                elif sku_history:
                    last_cost = float(sku_history[0]["unit_price"])
                    last_po_date = str(sku_history[0].get("date") or last_po_date)
                    last_po_no = str(sku_history[0].get("po_number") or last_po_no)
                else:
                    # Truly first purchase — do not compare this invoice against itself
                    last_cost = 0.0
                    last_po_date = ""
                    last_po_no = ""

        # Fallback to local history if WebERP has no prior buy cost
        if last_cost <= 0 and sku_history:
            last_cost = float(sku_history[0]["unit_price"])
            if not last_po_date:
                last_po_date = str(sku_history[0].get("date") or "")
            if not last_po_no:
                last_po_no = str(sku_history[0].get("po_number") or "")

        # Compute All KTH Network Stock Impact (Old Stock -> New Stock with this invoice)
        if not is_grn_synced:
            old_kth_stock = round(live_kth_stock, 2)
            new_kth_stock = round(live_kth_stock + inv_qty, 2)
            stock_basis = "projected"
        elif pre_grn_timing == "before_grn" and snap is not None:
            old_kth_stock = round(float(snap["total_kth_stock"]), 2)
            new_kth_stock = round(old_kth_stock + inv_qty, 2)
            stock_basis = "exact_snapshot"
        elif snap is not None:
            # Legacy snapshot captured immediately after create_grn()
            snap_stk = float(snap["total_kth_stock"])
            new_kth_stock = round(snap_stk, 2)
            old_kth_stock = round(max(0.0, snap_stk - inv_qty), 2)
            stock_basis = "derived_from_snapshot"
        else:
            new_kth_stock = round(live_kth_stock, 2)
            old_kth_stock = round(max(0.0, live_kth_stock - inv_qty), 2)
            stock_basis = "estimated_from_live"

        stock_bases_seen.add(stock_basis)
        kth_stock_increase_qty = round(inv_qty, 2)
        kth_stock_increase_pct = round((inv_qty / old_kth_stock) * 100, 1) if old_kth_stock > 0 else None

        # Other branches with stock > 0
        other_branches_stock = []
        for b_entry in breakdown:
            b_k_low = str(b_entry.get("key") or "").lower()
            stk = _parse_preview_float(b_entry.get("available_stock"), 0.0)
            if stk <= 0:
                continue
            if b_k_low == branch_norm:
                continue
            other_branches_stock.append({
                "branch": branch_labels.get(b_k_low, b_k_low.title()),
                "raw_branch": b_k_low,
                "stock": int(stk) if stk.is_integer() else round(stk, 2),
                "is_sandbox": bool(b_entry.get("is_sandbox")),
            })

        # Cost Variance, Old vs New Profit & Margin, Delta, WAC, & Suggested Sell Price
        is_foc_line = bool(inv_price <= 0 and inv_total <= 0 and inv_qty > 0)
        cost_var_amt = round(inv_price - last_cost, 2) if (last_cost > 0 and inv_price > 0) else 0.0
        cost_var_pct = round(((inv_price - last_cost) / last_cost) * 100, 2) if (last_cost > 0 and inv_price > 0) else 0.0

        has_old_margin = bool(last_sell > 0 and last_cost > 0)
        has_new_margin = bool(last_sell > 0 and (inv_price > 0 or is_foc_line))

        old_unit_profit = round(last_sell - last_cost, 2) if has_old_margin else None
        old_gross_margin_pct = round(((last_sell - last_cost) / last_sell) * 100, 2) if has_old_margin else None
        old_line_profit = round(old_unit_profit * inv_qty, 2) if old_unit_profit is not None else None

        unit_profit_spread = round(last_sell - inv_price, 2) if has_new_margin else 0.0
        gross_margin_pct = round(((last_sell - inv_price) / last_sell) * 100, 2) if has_new_margin else 0.0
        new_line_profit = round(unit_profit_spread * inv_qty, 2) if has_new_margin else 0.0
        markup_pct = round(((last_sell - inv_price) / inv_price) * 100, 2) if (inv_price > 0 and last_sell > 0) else 0.0

        margin_diff_pp = (
            round(gross_margin_pct - old_gross_margin_pct, 2)
            if (has_old_margin and has_new_margin and old_gross_margin_pct is not None)
            else None
        )
        unit_profit_diff = (
            round(unit_profit_spread - old_unit_profit, 2)
            if (has_old_margin and has_new_margin and old_unit_profit is not None)
            else None
        )
        line_profit_diff = round(unit_profit_diff * inv_qty, 2) if unit_profit_diff is not None else None

        # Existing alert thresholds preserved + new is_margin_dropped signal
        is_margin_squeezed = bool(last_sell > 0 and inv_price > 0 and inv_price >= last_sell)
        is_low_margin = bool(last_sell > 0 and inv_price > 0 and gross_margin_pct < 12.0 and not is_margin_squeezed)
        is_margin_dropped = bool(margin_diff_pp is not None and margin_diff_pp < -0.05)
        is_price_hike = bool(last_cost > 0 and cost_var_pct >= 10.0)
        is_severe_price_hike = bool(last_cost > 0 and cost_var_pct >= 15.0)
        is_overstocked = bool(live_kth_stock >= max(inv_qty * 2, 4) and sold_since <= 0)

        # Weighted Average Cost (WAC) after receiving this shipment into KTH stock
        if inv_price > 0:
            if old_kth_stock > 0 and last_cost > 0 and (old_kth_stock + inv_qty) > 0:
                wac_new_unit_cost = round(
                    ((old_kth_stock * last_cost) + (inv_qty * inv_price)) / (old_kth_stock + inv_qty),
                    2,
                )
            else:
                wac_new_unit_cost = round(inv_price, 2)
            wac_gross_margin_pct = (
                round(((last_sell - wac_new_unit_cost) / last_sell) * 100, 2) if last_sell > 0 else None
            )
            suggested_sell_min_15 = round(inv_price / 0.85, 2)
            suggested_sell_preserve_margin = (
                round(inv_price / (1.0 - (old_gross_margin_pct / 100.0)), 2)
                if (old_gross_margin_pct is not None and 0.0 < old_gross_margin_pct < 95.0)
                else None
            )
        else:
            wac_new_unit_cost = None
            wac_gross_margin_pct = None
            suggested_sell_min_15 = None
            suggested_sell_preserve_margin = None

        line_share_pct = round((inv_total / grand_total_est) * 100, 1) if grand_total_est > 0 else 0.0

        enriched_items.append({
            "item_code": code,
            "canonical_item_code": canonical_code,
            "description": desc,
            "invoiced_qty": inv_qty,
            "invoiced_unit_price": inv_price,
            "gross_unit_price": gross_unit_price,
            "invoiced_total": round(inv_total, 2),
            "line_share_pct": line_share_pct,
            "original_po_qty": orig_po_qty,
            "original_po_price": orig_po_price,
            "po_adjusted": po_adjusted,
            "qty_diff": qty_diff,
            "price_diff": price_diff,
            "last_cost": round(last_cost, 2),
            "last_po_date": last_po_date,
            "last_po_no": last_po_no,
            "selected_analytics_branch": selected_analytics_branch,
            "cost_var_amt": cost_var_amt,
            "cost_var_pct": cost_var_pct,
            "branch_stock": branch_stock,
            "other_branches_stock": other_branches_stock,
            "total_kth_stock": live_kth_stock,
            "old_kth_stock": old_kth_stock,
            "new_kth_stock": new_kth_stock,
            "live_kth_stock": live_kth_stock,
            "kth_stock_increase_qty": kth_stock_increase_qty,
            "kth_stock_increase_pct": kth_stock_increase_pct,
            "stock_basis": stock_basis,
            "branch_stock_breakdown": breakdown,
            "last_sell_price": round(last_sell, 2),
            "last_sell_price_branch": last_sell_branch,
            "old_unit_profit": old_unit_profit,
            "old_gross_margin_pct": old_gross_margin_pct,
            "old_line_profit": old_line_profit,
            "unit_profit_spread": unit_profit_spread,
            "new_unit_profit": unit_profit_spread,
            "gross_margin_pct": gross_margin_pct,
            "new_gross_margin_pct": gross_margin_pct,
            "new_line_profit": new_line_profit,
            "margin_diff_pp": margin_diff_pp,
            "unit_profit_diff": unit_profit_diff,
            "line_profit_diff": line_profit_diff,
            "markup_pct": markup_pct,
            "wac_new_unit_cost": wac_new_unit_cost,
            "wac_gross_margin_pct": wac_gross_margin_pct,
            "suggested_sell_preserve_margin": suggested_sell_preserve_margin,
            "suggested_sell_min_15": suggested_sell_min_15,
            "is_margin_squeezed": is_margin_squeezed,
            "is_low_margin": is_low_margin,
            "is_margin_dropped": is_margin_dropped,
            "is_price_hike": is_price_hike,
            "is_severe_price_hike": is_severe_price_hike,
            "is_overstocked": is_overstocked,
            "sold_since_last": sold_since,
            "price_history": sku_history,
            "all_branches": all_branches,
        })

    # Summary metrics (comparing matched apples-to-apples subsets)
    grand_total = _parse_preview_float(ocr.get("grand_total"), 0.0)
    if grand_total <= 0:
        grand_total = round(sum(i["invoiced_total"] for i in enriched_items), 2)
    subtotal_val = _parse_preview_float(ocr.get("subtotal"), 0.0)
    header_discount_val = _parse_preview_float(ocr.get("header_discount"), 0.0) or _parse_preview_float(grn.get("header_discount_prorated"), 0.0)
    tax_val = _parse_preview_float(ocr.get("tax"), 0.0)

    # 3-Way Match PO Total Reconciliation
    po_matched_items = [i for i in enriched_items if i["original_po_qty"] is not None and i["original_po_price"] is not None]
    if po_matched_items:
        po_total_amount = round(sum(float(i["original_po_qty"]) * float(i["original_po_price"]) for i in po_matched_items), 2)
    elif erp_po and isinstance(erp_po.get("items"), list) and erp_po["items"]:
        po_total_amount = round(
            sum(
                _parse_preview_float(p.get("ordered_qty"), 0.0) * _parse_preview_float(p.get("unit_price"), 0.0)
                for p in erp_po["items"]
            ),
            2,
        )
    else:
        po_total_amount = None

    if po_total_amount and po_total_amount > 0:
        po_variance_amt = round(grand_total - po_total_amount, 2)
        po_variance_pct = round((po_variance_amt / po_total_amount) * 100, 2)
    else:
        po_variance_amt = None
        po_variance_pct = None

    total_last_cost = sum(i["last_cost"] * i["invoiced_qty"] for i in enriched_items if i["last_cost"] > 0 and i["invoiced_unit_price"] > 0)
    total_inv_for_var = sum(i["invoiced_unit_price"] * i["invoiced_qty"] for i in enriched_items if i["last_cost"] > 0 and i["invoiced_unit_price"] > 0)
    net_cost_variance_amt = round(total_inv_for_var - total_last_cost, 2) if total_last_cost > 0 else 0.0
    net_cost_variance_pct = round(((total_inv_for_var - total_last_cost) / total_last_cost) * 100, 2) if total_last_cost > 0 else 0.0

    priced_buy_total = round(sum(i["invoiced_unit_price"] * i["invoiced_qty"] for i in enriched_items if i["last_sell_price"] > 0 and i["invoiced_unit_price"] > 0), 2)
    total_retail_turnover = round(sum(i["last_sell_price"] * i["invoiced_qty"] for i in enriched_items if i["last_sell_price"] > 0 and i["invoiced_unit_price"] > 0), 2)
    total_expected_profit = round(total_retail_turnover - priced_buy_total, 2) if total_retail_turnover > 0 else 0.0
    avg_gross_margin_pct = round(((total_retail_turnover - priced_buy_total) / total_retail_turnover) * 100, 2) if total_retail_turnover > 0 else 0.0

    # Apples-to-apples Old vs New weighted profit & margin across SKUs that have BOTH last_cost & last_sell_price
    comp_items = [i for i in enriched_items if i["last_sell_price"] > 0 and i["last_cost"] > 0 and i["invoiced_unit_price"] > 0]
    old_comparable_retail_total = round(sum(i["last_sell_price"] * i["invoiced_qty"] for i in comp_items), 2)
    old_priced_buy_total = round(sum(i["last_cost"] * i["invoiced_qty"] for i in comp_items), 2)
    comp_new_buy_total = round(sum(i["invoiced_unit_price"] * i["invoiced_qty"] for i in comp_items), 2)
    if old_comparable_retail_total > 0:
        old_total_expected_profit = round(old_comparable_retail_total - old_priced_buy_total, 2)
        old_avg_gross_margin_pct = round(((old_comparable_retail_total - old_priced_buy_total) / old_comparable_retail_total) * 100, 2)
        comparable_new_profit = round(old_comparable_retail_total - comp_new_buy_total, 2)
        comparable_new_margin_pct = round(((old_comparable_retail_total - comp_new_buy_total) / old_comparable_retail_total) * 100, 2)
        invoice_margin_diff_pp = round(comparable_new_margin_pct - old_avg_gross_margin_pct, 2)
        invoice_profit_diff_total = round(comparable_new_profit - old_total_expected_profit, 2)
    else:
        old_total_expected_profit = None
        old_avg_gross_margin_pct = None
        comparable_new_profit = None
        comparable_new_margin_pct = None
        invoice_margin_diff_pp = None
        invoice_profit_diff_total = None

    # Deduplicate old_kth_stock by canonical SKU when summing across lines (prevents double-counting if a SKU appears twice e.g. paid + FOC row)
    seen_stock_skus: set[str] = set()
    total_old_kth_stock_acc = 0.0
    for i in enriched_items:
        sk_key = str(i.get("canonical_item_code") or i.get("item_code") or "").strip().upper()
        if sk_key and sk_key not in seen_stock_skus:
            seen_stock_skus.add(sk_key)
            total_old_kth_stock_acc += float(i["old_kth_stock"] or 0.0)
    total_old_kth_stock = round(total_old_kth_stock_acc, 2)
    total_stock_added_qty = round(sum(i["kth_stock_increase_qty"] for i in enriched_items), 2)
    total_new_kth_stock = round(total_old_kth_stock + total_stock_added_qty, 2)
    overall_stock_basis = (
        next(iter(stock_bases_seen))
        if len(stock_bases_seen) == 1
        else ("mixed" if stock_bases_seen else "projected")
    )

    has_po_adjustments = any(i["po_adjusted"] for i in enriched_items) or bool(record.get("adjustment_history"))
    margin_squeeze_count = sum(1 for i in enriched_items if i["is_margin_squeezed"])
    low_margin_count = sum(1 for i in enriched_items if i["is_low_margin"])
    margin_dropped_count = sum(1 for i in enriched_items if i["is_margin_dropped"])
    unpriced_sku_count = sum(1 for i in enriched_items if i["last_sell_price"] <= 0)
    price_hike_count = sum(1 for i in enriched_items if i["is_price_hike"])
    severe_price_hike_count = sum(1 for i in enriched_items if i["is_severe_price_hike"])
    overstocked_count = sum(1 for i in enriched_items if i["is_overstocked"])

    dup_ids = _detect_potential_duplicates(record, all_records)
    pm = payment_meta or {}
    raw_pay_status = str(pm.get("payment_status") or record.get("payment_status") or "UNPAID").strip().upper()

    slip_file = str(record.get("invoice_file") or "").strip()
    slip_exists = bool(slip_file and os.path.exists(os.path.join(UPLOADS_DIR, slip_file)))
    slip_url = f"/uploads/supplier_invoices_v2/{slip_file}" if slip_exists else None

    return {
        "status": "success",
        "invoice_id": invoice_id,
        "approval_status": record.get("approval_status", "DRAFT"),
        "ocr_status": record.get("ocr_status") or "DONE",
        "adjustment_status": record.get("adjustment_status") or "PENDING",
        "uploaded_at": record.get("uploaded_at"),
        "supplier_name": grn.get("erp_supplier_name") or ocr.get("supplier") or "Unknown Supplier",
        "invoice_number": ocr.get("invoice_number") or record.get("invoice_no") or slip_file or "—",
        "system_invoice_number": str(si.get("supplier_invoice_number") or "").strip() or None,
        "invoice_date": ocr.get("invoice_date") or ocr.get("date") or "—",
        "po_number": po_number or "—",
        "grn_number": str(grn.get("grn_number") or "").strip() or None,
        "grn_date": str(grn.get("grn_date") or grn.get("date_recd") or "").strip() or None,
        "receiving_branch": branch,
        "currency": ocr.get("currency") or "LKR",
        "subtotal": round(subtotal_val, 2) if subtotal_val > 0 else None,
        "header_discount": round(header_discount_val, 2) if header_discount_val > 0 else 0.0,
        "tax": round(tax_val, 2) if tax_val > 0 else 0.0,
        "grand_total": round(grand_total, 2),
        "po_total_amount": po_total_amount,
        "po_variance_amt": po_variance_amt,
        "po_variance_pct": po_variance_pct,
        "net_cost_variance_pct": net_cost_variance_pct,
        "net_cost_variance_amt": net_cost_variance_amt,
        "has_po_adjustments": has_po_adjustments,
        "total_retail_turnover": total_retail_turnover,
        "priced_buy_total": priced_buy_total,
        "total_expected_profit": total_expected_profit,
        "avg_gross_margin_pct": avg_gross_margin_pct,
        "old_priced_buy_total": old_priced_buy_total,
        "old_comparable_retail_total": old_comparable_retail_total,
        "old_total_expected_profit": old_total_expected_profit,
        "old_avg_gross_margin_pct": old_avg_gross_margin_pct,
        "comparable_new_profit": comparable_new_profit,
        "comparable_new_margin_pct": comparable_new_margin_pct,
        "margin_diff_pp": invoice_margin_diff_pp,
        "profit_diff_total": invoice_profit_diff_total,
        "total_old_kth_stock": total_old_kth_stock,
        "total_new_kth_stock": total_new_kth_stock,
        "total_stock_added_qty": total_stock_added_qty,
        "stock_basis": overall_stock_basis,
        "has_margin_squeeze": margin_squeeze_count > 0,
        "has_low_margin": low_margin_count > 0,
        "has_margin_drop": margin_dropped_count > 0,
        "has_price_hike": price_hike_count > 0,
        "has_severe_price_hike": severe_price_hike_count > 0,
        "has_overstocked": overstocked_count > 0,
        "margin_squeeze_count": margin_squeeze_count,
        "low_margin_count": low_margin_count,
        "margin_dropped_count": margin_dropped_count,
        "unpriced_sku_count": unpriced_sku_count,
        "price_hike_count": price_hike_count,
        "severe_price_hike_count": severe_price_hike_count,
        "overstocked_count": overstocked_count,
        "is_potential_duplicate": len(dup_ids) > 0,
        "duplicate_invoice_ids": dup_ids,
        "payment_status": "PAID" if raw_pay_status in ("PAID", "COMPLETED") else raw_pay_status,
        "due_date": pm.get("due_date"),
        "payment_terms": pm.get("payment_terms"),
        "is_overdue": bool(pm.get("is_overdue", False)),
        "days_overdue": int(pm.get("days_overdue", 0) or 0),
        "days_until_due": int(pm.get("days_until_due", 0) or 0),
        "approved_by": pm.get("approved_by"),
        "payment_method": pm.get("payment_method"),
        "cheque_number": pm.get("cheque_number"),
        "paid_at": pm.get("paid_at"),
        "erp_payment_reference": pm.get("erp_payment_reference"),
        "items_count": len(enriched_items),
        "items": enriched_items,
        "original_slip_file": slip_file or None,
        "original_slip_url": slip_url,
        "original_slip_is_pdf": bool(slip_file.lower().endswith(".pdf")) if slip_file else False,
        "can_approve": can_approve,
    }


def _has_valid_analytics_snapshot(snapshot) -> bool:
    """Return True when a permanently stored creation-time analytics snapshot is present and valid."""
    return (
        isinstance(snapshot, dict)
        and int(snapshot.get("schema_version") or 0) >= 1
        and isinstance(snapshot.get("items"), list)
    )


def _is_invoice_synced_for_analytics(record: dict) -> bool:
    """Return True only when an invoice has passed ERP sync (GRN / SI posted) or settlement (PAID)."""
    if not isinstance(record, dict):
        return False
    if _has_valid_analytics_snapshot(record.get("analytics_snapshot")):
        return True
    grn = record.get("grn_data") if isinstance(record.get("grn_data"), dict) else {}
    si = record.get("erp_supplier_invoice_data") if isinstance(record.get("erp_supplier_invoice_data"), dict) else {}
    pay_status = str(record.get("payment_status") or record.get("status") or "").strip().upper()
    return bool(
        grn.get("grn_number")
        or si.get("supplier_invoice_number")
        or pay_status in ("PAID", "COMPLETED")
    )


def _overlay_live_meta_on_snapshot(
    snapshot: dict,
    *,
    record: dict,
    all_records: list[dict],
    payment_meta: dict | None,
    can_approve: bool,
) -> dict:
    """
    Serve an immutable permanently stored analytics snapshot from PostgreSQL with zero WebERP calls,
    overlaying only local PostgreSQL workflow/payment/aging fields that evolve after creation time.
    """
    out = dict(snapshot)
    grn = record.get("grn_data") or {}
    si = record.get("erp_supplier_invoice_data") or {}
    pm = payment_meta or {}

    if si.get("supplier_invoice_number"):
        out["system_invoice_number"] = si.get("supplier_invoice_number")
    if grn.get("grn_number"):
        out["grn_number"] = grn.get("grn_number")
    if grn.get("grn_date") or grn.get("date_recd"):
        out["grn_date"] = grn.get("grn_date") or grn.get("date_recd")

    raw_pay_status = str(
        pm.get("payment_status")
        or record.get("payment_status")
        or record.get("status")
        or out.get("payment_status")
        or "UNPAID"
    ).strip().upper()
    out["payment_status"] = "PAID" if raw_pay_status in ("PAID", "COMPLETED") else raw_pay_status
    if "due_date" in pm:
        out["due_date"] = pm.get("due_date")
    if "payment_terms" in pm:
        out["payment_terms"] = pm.get("payment_terms")
    if "is_overdue" in pm:
        out["is_overdue"] = bool(pm.get("is_overdue", False))
    if "days_overdue" in pm:
        out["days_overdue"] = int(pm.get("days_overdue", 0) or 0)
    if "days_until_due" in pm:
        out["days_until_due"] = int(pm.get("days_until_due", 0) or 0)
    if pm.get("approved_by") or record.get("approved_by"):
        out["approved_by"] = pm.get("approved_by") or record.get("approved_by")
    if "payment_method" in pm:
        out["payment_method"] = pm.get("payment_method")
    if "cheque_number" in pm:
        out["cheque_number"] = pm.get("cheque_number")
    if "paid_at" in pm:
        out["paid_at"] = pm.get("paid_at")
    if "erp_payment_reference" in pm:
        out["erp_payment_reference"] = pm.get("erp_payment_reference")

    dup_ids = _detect_potential_duplicates(record, all_records)
    out["is_potential_duplicate"] = len(dup_ids) > 0
    out["duplicate_invoice_ids"] = dup_ids

    slip_file = str(record.get("invoice_file") or "").strip()
    if slip_file:
        out["original_slip_file"] = slip_file
        out["original_slip_url"] = f"/uploads/{slip_file}"
        out["original_slip_is_pdf"] = bool(slip_file.lower().endswith(".pdf"))

    out["can_approve"] = can_approve
    out["analytics_source"] = "stored_snapshot"
    out["analytics_generated_at"] = record.get("analytics_generated_at") or snapshot.get("generated_at")
    out["generated_stage"] = snapshot.get("generated_stage")
    return out


async def _generate_and_store_invoice_analytics(
    invoice_id: str,
    *,
    record: dict,
    all_records: list[dict] | None = None,
    stage: str = "sync_to_erp",
    pre_grn_best_map: dict | None = None,
    erp_po: dict | None = None,
    persist: bool = True,
    force: bool = False,
    db_session=None,
) -> dict | None:
    """
    Pipeline-integrated generator that computes and permanently stores creation-time item analytics
    for an invoice in PostgreSQL (`supplier_invoices.analytics_snapshot`).
    Idempotent by default: once a valid snapshot is stored, never overwrites historical data.
    """
    if not record:
        return None
    if _is_immediate_sales_invoice(record, erp_po=erp_po):
        return None

    existing = record.get("analytics_snapshot")
    if not force and _has_valid_analytics_snapshot(existing):
        return existing

    ocr = record.get("ocr_data") or {}
    grn = record.get("grn_data") or {}
    si_items = _extract_invoice_line_items_for_preview(record)
    po_number = str(record.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
    branch = str(record.get("branch") or grn.get("sbu") or "spareparts").strip()
    item_codes = list({
        str(i.get("item_code") or "").strip()
        for i in si_items
        if str(i.get("item_code") or "").strip()
    })

    # Resolve PO baseline if not provided
    resolved_po = erp_po
    if not resolved_po and isinstance(record.get("erp_po"), dict) and record.get("erp_po", {}).get("items"):
        resolved_po = record.get("erp_po")
    if not resolved_po and po_number and po_number.lower() not in ("", "null", "none", "n/a"):
        try:
            fetched_po = await asyncio.wait_for(fetch_po_by_number(po_number, sbu=grn.get("sbu")), timeout=5.0)
            if isinstance(fetched_po, dict):
                resolved_po = fetched_po
        except Exception as po_err:
            print(f"Warning: PO baseline fetch during analytics generation skipped ({invoice_id}): {po_err}")

    # Resolve WebERP item analytics (prefer pre-GRN map already captured before create_grn)
    best_analytics_map: dict = {}
    used_pre_grn_map = False
    erp_data_available = False

    if isinstance(pre_grn_best_map, dict) and pre_grn_best_map:
        best_analytics_map = pre_grn_best_map
        used_pre_grn_map = True
        erp_data_available = True
    elif item_codes:
        for attempt in range(2):
            try:
                fetched_map = await asyncio.wait_for(
                    resolve_best_item_analytics(item_codes, preferred_branch=branch),
                    timeout=10.0,
                )
                if isinstance(fetched_map, dict) and fetched_map:
                    best_analytics_map = fetched_map
                    erp_data_available = True
                    break
            except Exception as erp_err:
                print(f"Warning: analytics ERP fetch attempt {attempt + 1} failed for {invoice_id}: {erp_err}")
                if attempt == 0:
                    await asyncio.sleep(0.35)
    else:
        erp_data_available = True

    # If WebERP was unreachable right now, still allow generation if saved pre_grn_analytics covers this invoice
    pre_grn_map = grn.get("pre_grn_analytics") if isinstance(grn.get("pre_grn_analytics"), dict) else {}
    if not erp_data_available and pre_grn_map:
        erp_data_available = True

    if item_codes and not erp_data_available:
        # Do not freeze empty zeros permanently; a later pipeline stage (approve/payment) will capture cleanly.
        print(f"Warning: deferring permanent analytics snapshot for {invoice_id} (stage={stage}) because ERP data was unavailable.")
        return None

    records_pool = all_records if all_records is not None else _load_db()
    price_history_map = _build_local_price_history(
        records_pool,
        {c.upper() for c in item_codes},
        exclude_invoice_id=invoice_id,
    )
    pay_meta_map = _resolve_invoice_payment_meta_map([invoice_id])

    snapshot_payload = _build_invoice_preview_payload(
        record,
        all_records=records_pool,
        erp_po=resolved_po,
        best_analytics_map=best_analytics_map,
        price_history_map=price_history_map,
        can_approve=False,
        payment_meta=pay_meta_map.get(invoice_id),
    )

    # When pre_grn_best_map was captured BEFORE create_grn(), normalize post-GRN creation-time stock
    # so the permanent snapshot records live_kth_stock == new_kth_stock (exact stock at receipt moment).
    if used_pre_grn_map:
        for it in snapshot_payload.get("items") or []:
            if it.get("new_kth_stock") is not None:
                it["live_kth_stock"] = it["new_kth_stock"]
                it["total_kth_stock"] = it["new_kth_stock"]

    now_dt = _colombo_now()
    now_iso = now_dt.isoformat()
    snapshot_payload["schema_version"] = 1
    snapshot_payload["generated_at"] = now_iso
    snapshot_payload["generated_stage"] = stage
    snapshot_payload["analytics_source"] = "stored_snapshot"
    snapshot_payload["analytics_generated_at"] = now_iso

    record["analytics_snapshot"] = snapshot_payload
    record["analytics_generated_at"] = now_iso

    if persist:
        should_close = False
        sess = db_session
        if sess is None:
            sess = SessionLocal()
            should_close = True
        try:
            from uuid import UUID
            try:
                inv_uuid = UUID(str(invoice_id))
            except ValueError:
                inv_uuid = invoice_id
            inv_row = sess.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
            if inv_row:
                inv_row.analytics_snapshot = snapshot_payload
                inv_row.analytics_generated_at = now_dt
                if should_close:
                    sess.commit()
        except Exception as persist_err:
            print(f"Error persisting analytics_snapshot for {invoice_id}: {persist_err}")
            if should_close:
                sess.rollback()
        finally:
            if should_close:
                sess.close()

    return snapshot_payload


@router.get("/v2/supplier-invoices/{invoice_id}/approval-preview")
@router.get("/v2/supplier-invoices/{invoice_id}/items-preview")
async def get_invoice_approval_preview(invoice_id: str, current_user: User = Depends(get_current_user)):
    """
    Unified high-performance invoice analytics endpoint.
    For all invoices with a permanently stored pipeline snapshot (`analytics_snapshot`), serves
    instantly from PostgreSQL with ZERO WebERP calls (overlaying only local payment/aging status).
    Only unsynced draft/pending invoices without a stored snapshot perform a read-only preview.
    """
    json_db = _load_db()
    record, _ = _find_record(json_db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")

    user_branch = get_branch_from_username(current_user.username)
    is_hq = str(current_user.role or "").strip().lower() in FULL_ACCESS_ROLES or not user_branch
    if not is_hq and user_branch and (record.get("branch") or "").strip().lower() != user_branch:
        raise HTTPException(status_code=403, detail="Not authorized to access this invoice")

    # Enforce pipeline rules: analytics only exist for synced Warehouse PO invoices (Immediate Sales excluded)
    if _is_immediate_sales_invoice(record):
        raise HTTPException(
            status_code=409,
            detail="Item analytics is only available for Warehouse PO invoices (Immediate Sales POs are excluded from analytics).",
        )
    if not _is_invoice_synced_for_analytics(record):
        raise HTTPException(
            status_code=409,
            detail="Analytics are generated automatically only after this invoice is synced to ERP (GRN / Supplier Invoice created).",
        )

    pay_meta_map = _resolve_invoice_payment_meta_map([invoice_id])
    can_approve = current_user.role in INVOICE_APPROVER_ROLES

    # Fast path: serve permanent creation-time analytics directly from PostgreSQL (0 WebERP calls)
    stored_snapshot = record.get("analytics_snapshot")
    if _has_valid_analytics_snapshot(stored_snapshot):
        return _overlay_live_meta_on_snapshot(
            stored_snapshot,
            record=record,
            all_records=json_db,
            payment_meta=pay_meta_map.get(invoice_id),
            can_approve=can_approve,
        )

    # Read-only fallback ONLY for legacy synced invoices created before permanent snapshots were enabled
    ocr = record.get("ocr_data") or {}
    grn = record.get("grn_data") or {}
    si_items = _extract_invoice_line_items_for_preview(record)
    po_number = str(record.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
    branch = str(record.get("branch") or grn.get("sbu") or "spareparts").strip()

    item_codes = list({
        str(i.get("item_code") or "").strip()
        for i in si_items
        if str(i.get("item_code") or "").strip()
    })

    erp_po = record.get("erp_po") if isinstance(record.get("erp_po"), dict) and record.get("erp_po", {}).get("items") else None
    best_analytics_map = {}
    try:
        tasks = []
        if not erp_po and po_number and po_number.lower() not in ("", "null", "none", "n/a"):
            tasks.append(asyncio.wait_for(fetch_po_by_number(po_number, sbu=grn.get("sbu")), timeout=6.0))
        else:
            tasks.append(asyncio.sleep(0))

        if item_codes:
            tasks.append(asyncio.wait_for(resolve_best_item_analytics(item_codes, preferred_branch=branch), timeout=15.0))
        else:
            tasks.append(asyncio.sleep(0))

        results = await asyncio.gather(*tasks, return_exceptions=True)
        if not erp_po and len(results) > 0 and isinstance(results[0], dict):
            erp_po = results[0]
        if len(results) > 1 and isinstance(results[1], dict):
            best_analytics_map = results[1]
    except Exception as e:
        print(f"Error fetching approval preview data: {e}")

    price_history_map = _build_local_price_history(
        json_db,
        {c.upper() for c in item_codes},
        exclude_invoice_id=invoice_id,
    )

    payload = _build_invoice_preview_payload(
        record,
        all_records=json_db,
        erp_po=erp_po,
        best_analytics_map=best_analytics_map,
        price_history_map=price_history_map,
        can_approve=can_approve,
        payment_meta=pay_meta_map.get(invoice_id),
    )
    payload["analytics_source"] = "unsynced_preview"
    payload["analytics_generated_at"] = None
    return payload


class BatchItemsPreviewRequest(BaseModel):
    invoice_ids: list[str]


@router.post("/v2/supplier-invoices/batch-items-preview")
async def get_batch_invoice_items_preview(
    payload: BatchItemsPreviewRequest,
    current_user: User = Depends(require_payment_role),
):
    """
    Deduplicated high-speed batch item analytics across multiple invoices.
    Invoices with permanently stored `analytics_snapshot` are served straight from PostgreSQL
    (0 WebERP calls); only unsynced invoices without a stored snapshot query WebERP.
    """
    req_ids = [str(i).strip() for i in (payload.invoice_ids or []) if str(i).strip()][:50]
    if not req_ids:
        return {"status": "success", "by_invoice": {}, "batch_summary": {}}

    json_db = _load_db()
    records_by_id = {str(r.get("id")): r for r in json_db}

    user_branch = get_branch_from_username(current_user.username)
    is_hq = str(current_user.role or "").strip().lower() in FULL_ACCESS_ROLES or not user_branch

    immediate_po_numbers = _load_immediate_sales_po_numbers()
    target_records: list[dict] = []
    for iid in req_ids:
        rec = records_by_id.get(iid)
        if not rec:
            continue
        if not _is_invoice_synced_for_analytics(rec):
            continue
        if _is_immediate_sales_invoice(rec, immediate_po_numbers=immediate_po_numbers):
            continue
        if not is_hq and user_branch and (rec.get("branch") or "").strip().lower() != user_branch:
            continue
        target_records.append(rec)

    if not target_records:
        return {"status": "success", "by_invoice": {}, "batch_summary": {}}

    # Partition into stored-snapshot records (0 WebERP calls) vs unsynced records needing preview
    unsynced_records = [r for r in target_records if not _has_valid_analytics_snapshot(r.get("analytics_snapshot"))]

    all_item_codes_set: set[str] = set()
    po_lookup_pairs: dict[str, str | None] = {}
    erp_po_map: dict[str, dict] = {}
    first_branch = None
    for rec in unsynced_records:
        ocr = rec.get("ocr_data") or {}
        grn = rec.get("grn_data") or {}
        if not first_branch and (rec.get("branch") or grn.get("sbu")):
            first_branch = str(rec.get("branch") or grn.get("sbu")).strip()
        po_no = str(rec.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
        stored_po = rec.get("erp_po")
        if po_no and isinstance(stored_po, dict) and stored_po.get("items"):
            erp_po_map[po_no] = stored_po
        elif po_no and po_no.lower() not in ("", "null", "none", "n/a") and not rec.get("adjustment_history") and po_no not in po_lookup_pairs:
            po_lookup_pairs[po_no] = grn.get("sbu")
        for it in _extract_invoice_line_items_for_preview(rec):
            c = str(it.get("item_code") or "").strip()
            if c:
                all_item_codes_set.add(c)

    all_item_codes = sorted(all_item_codes_set)

    # Only call WebERP if at least one requested invoice is still unsynced without a stored snapshot
    best_analytics_map = {}
    if all_item_codes or po_lookup_pairs:
        try:
            po_keys = list(po_lookup_pairs.keys())
            po_sem = asyncio.Semaphore(5)

            async def _bounded_fetch_po(pk: str):
                async with po_sem:
                    return await asyncio.wait_for(fetch_po_by_number(pk, sbu=po_lookup_pairs[pk]), timeout=5.0)

            tasks = [
                asyncio.wait_for(
                    resolve_best_item_analytics(all_item_codes, preferred_branch=first_branch or "spareparts"),
                    timeout=15.0,
                )
                if all_item_codes else asyncio.sleep(0)
            ]
            for pk in po_keys:
                tasks.append(_bounded_fetch_po(pk))

            results = await asyncio.gather(*tasks, return_exceptions=True)
            if len(results) > 0 and isinstance(results[0], dict):
                best_analytics_map = results[0]
            for pk, res in zip(po_keys, results[1:]):
                if isinstance(res, dict):
                    erp_po_map[pk] = res
        except Exception as e:
            print(f"Batch items preview ERP lookup error: {e}")

    price_history_map = _build_local_price_history(
        json_db,
        {c.upper() for c in all_item_codes},
        exclude_invoice_id=None,
    ) if all_item_codes else {}

    pay_meta_map = _resolve_invoice_payment_meta_map([str(r.get("id")) for r in target_records])
    can_approve = current_user.role in INVOICE_APPROVER_ROLES

    by_invoice: dict[str, dict] = {}
    total_grand = 0.0
    total_last_cost = 0.0
    total_inv_for_var = 0.0
    total_retail = 0.0
    total_priced_buy = 0.0
    old_comp_retail = 0.0
    old_comp_buy = 0.0
    comp_new_buy = 0.0
    unique_skus: set[str] = set()
    total_items = 0
    margin_squeeze_cnt = 0
    low_margin_cnt = 0
    margin_dropped_cnt = 0
    price_hike_cnt = 0
    severe_price_hike_cnt = 0
    overstocked_cnt = 0
    po_adj_inv_cnt = 0

    for rec in target_records:
        iid = str(rec.get("id"))
        stored_snap = rec.get("analytics_snapshot")
        if _has_valid_analytics_snapshot(stored_snap):
            preview = _overlay_live_meta_on_snapshot(
                stored_snap,
                record=rec,
                all_records=json_db,
                payment_meta=pay_meta_map.get(iid),
                can_approve=can_approve,
            )
        else:
            ocr = rec.get("ocr_data") or {}
            grn = rec.get("grn_data") or {}
            po_no = str(rec.get("po_number") or ocr.get("po_number") or grn.get("po_number") or "").strip()
            preview = _build_invoice_preview_payload(
                rec,
                all_records=json_db,
                erp_po=erp_po_map.get(po_no),
                best_analytics_map=best_analytics_map,
                price_history_map=price_history_map,
                can_approve=can_approve,
                payment_meta=pay_meta_map.get(iid),
            )
            preview["analytics_source"] = "unsynced_preview"
        by_invoice[iid] = preview

        total_grand += preview["grand_total"]
        total_retail += preview["total_retail_turnover"]
        total_priced_buy += preview["priced_buy_total"]
        total_items += preview["items_count"]
        margin_squeeze_cnt += preview["margin_squeeze_count"]
        low_margin_cnt += preview["low_margin_count"]
        margin_dropped_cnt += preview["margin_dropped_count"]
        price_hike_cnt += preview["price_hike_count"]
        severe_price_hike_cnt += preview["severe_price_hike_count"]
        overstocked_cnt += preview["overstocked_count"]
        if preview["has_po_adjustments"]:
            po_adj_inv_cnt += 1

        for it in preview["items"]:
            if it["item_code"]:
                unique_skus.add(it["item_code"].upper())
            if it["last_cost"] > 0 and it["invoiced_unit_price"] > 0:
                total_last_cost += it["last_cost"] * it["invoiced_qty"]
                total_inv_for_var += it["invoiced_unit_price"] * it["invoiced_qty"]
                if it["last_sell_price"] > 0:
                    old_comp_retail += it["last_sell_price"] * it["invoiced_qty"]
                    old_comp_buy += it["last_cost"] * it["invoiced_qty"]
                    comp_new_buy += it["invoiced_unit_price"] * it["invoiced_qty"]

    batch_var_amt = round(total_inv_for_var - total_last_cost, 2) if total_last_cost > 0 else 0.0
    batch_var_pct = round(((total_inv_for_var - total_last_cost) / total_last_cost) * 100, 2) if total_last_cost > 0 else 0.0
    batch_expected_profit = round(total_retail - total_priced_buy, 2) if total_retail > 0 else 0.0
    batch_avg_margin = round(((total_retail - total_priced_buy) / total_retail) * 100, 2) if total_retail > 0 else 0.0
    if old_comp_retail > 0:
        batch_old_profit = round(old_comp_retail - old_comp_buy, 2)
        batch_old_margin = round(((old_comp_retail - old_comp_buy) / old_comp_retail) * 100, 2)
        batch_comp_new_profit = round(old_comp_retail - comp_new_buy, 2)
        batch_comp_new_margin = round(((old_comp_retail - comp_new_buy) / old_comp_retail) * 100, 2)
        batch_margin_diff_pp = round(batch_comp_new_margin - batch_old_margin, 2)
        batch_profit_diff = round(batch_comp_new_profit - batch_old_profit, 2)
    else:
        batch_old_profit = None
        batch_old_margin = None
        batch_margin_diff_pp = None
        batch_profit_diff = None

    return {
        "status": "success",
        "by_invoice": by_invoice,
        "batch_summary": {
            "invoices_count": len(by_invoice),
            "total_items_count": total_items,
            "unique_skus_count": len(unique_skus),
            "grand_total": round(total_grand, 2),
            "net_cost_variance_amt": batch_var_amt,
            "net_cost_variance_pct": batch_var_pct,
            "total_retail_turnover": round(total_retail, 2),
            "priced_buy_total": round(total_priced_buy, 2),
            "total_expected_profit": batch_expected_profit,
            "avg_gross_margin_pct": batch_avg_margin,
            "old_total_expected_profit": batch_old_profit,
            "old_avg_gross_margin_pct": batch_old_margin,
            "margin_diff_pp": batch_margin_diff_pp,
            "profit_diff_total": batch_profit_diff,
            "margin_squeeze_count": margin_squeeze_cnt,
            "low_margin_count": low_margin_cnt,
            "margin_dropped_count": margin_dropped_cnt,
            "price_hike_count": price_hike_cnt,
            "severe_price_hike_count": severe_price_hike_cnt,
            "overstocked_count": overstocked_cnt,
            "po_adjusted_invoices_count": po_adj_inv_cnt,
        },
    }


class InvoiceRejectRequest(BaseModel):
    rejection_reason: Optional[str] = "Disputed by Owner / Executive Approver"


@router.post("/v2/supplier-invoices/{invoice_id}/reject")
async def reject_supplier_invoice(invoice_id: str, payload: InvoiceRejectRequest, current_user: User = Depends(get_current_user)):
    """Reject a supplier invoice or request revision, preventing System Supplier Invoice creation in WebERP."""
    if current_user.role not in INVOICE_APPROVER_ROLES:
        raise HTTPException(status_code=403, detail="Only Admin, Accountant (Higher) or Super Admin can reject supplier invoices.")

    db_session = SessionLocal()
    try:
        from app.models import SupplierInvoice
        from uuid import UUID

        try:
            inv_uuid = UUID(invoice_id)
        except ValueError:
            raise HTTPException(status_code=404, detail="Invoice not found")

        inv = db_session.query(SupplierInvoice).filter(SupplierInvoice.id == inv_uuid).first()
        if not inv:
            raise HTTPException(status_code=404, detail="Invoice not found")

        inv.approval_status = "REJECTED"
        db_session.commit()

        # Update JSON cache
        json_db = _load_db()
        record, idx = _find_record(json_db, invoice_id)
        if record:
            record["approval_status"] = "REJECTED"
            record["rejection_reason"] = payload.rejection_reason
            record["rejected_by"] = current_user.username
            record["rejected_at"] = datetime.now(timezone.utc).isoformat()
            json_db[idx] = record
            _save_single_record(record)

        return {
            "status": "success",
            "approval_status": "REJECTED",
            "rejection_reason": payload.rejection_reason
        }
    finally:
        db_session.close()


@router.post("/v2/supplier-invoices/{invoice_id}/approve")
async def approve_supplier_invoice(invoice_id: str, current_user: User = Depends(get_current_user)):
    """Accountant (Higher) / superadmin approves a supplier invoice, triggering System Supplier Invoice creation in ERP."""
    if current_user.role not in INVOICE_APPROVER_ROLES:
        raise HTTPException(status_code=403, detail="Only Admin, Accountant (Higher) or Super Admin can approve supplier invoices.")

    json_db = _load_db()
    record, idx = _find_record(json_db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found")

    ocr_data = record.get("ocr_data") or {}
    grn_data = record.get("grn_data") or {}
    po_number = str(ocr_data.get("po_number") or grn_data.get("po_number") or "").strip()
    target_sbu = grn_data.get("sbu") or resolve_write_sbu(record.get("branch"))

    # Build System Invoice data from items stored during sync-to-erp
    si_items = grn_data.get("si_items") or []

    # Open DB session for sequential numbering and persistence
    db_session = SessionLocal()
    try:
        from app.models import SupplierInvoice, SystemSupplierInvoice
        from uuid import UUID
        from sqlalchemy import text

        # Acquire transaction-level advisory lock to serialize sequential SI allocation across concurrent requests
        db_session.execute(text("SELECT pg_advisory_xact_lock(749201);"))

        next_si_no = await _generate_next_system_invoice_no(db_session, sbu=target_sbu)
        si_data = {
            "supplier_invoice_number": next_si_no,
            "po_number": po_number,
            "items": si_items
        }

        # Push to ERP with strict error enforcement
        from app.services.erp_adapter import create_supplier_invoice
        erp_res = {}
        try:
            erp_res = await create_supplier_invoice(si_data, sbu=target_sbu)
        except Exception as e:
            raise HTTPException(
                status_code=400,
                detail=f"ERP Supplier Invoice creation rejected: {e}"
            )

        # Update single record in database (O(1) targeted update)
        record["approval_status"] = "APPROVED"
        record["approved_by"] = current_user.username
        record["erp_supplier_invoice_data"] = si_data

        # Pipeline safety check: ensure permanent analytics snapshot exists upon manual approval
        if not record.get("analytics_snapshot"):
            try:
                generated_snap = await _generate_and_store_invoice_analytics(
                    invoice_id,
                    record=record,
                    all_records=json_db,
                    stage="approve",
                    persist=False,
                )
                if generated_snap:
                    record["analytics_snapshot"] = generated_snap
                    record["analytics_generated_at"] = generated_snap.get("generated_at")
            except Exception as snap_err:
                print(f"Warning: pipeline analytics generation skipped during approve (non-fatal): {snap_err}")

        _save_single_record(record, db=db_session)

        # Create SystemSupplierInvoice record in Postgres
        si_total = sum(float(i.get("total", 0)) for i in si_items)
        new_si = SystemSupplierInvoice(
            invoice_no=next_si_no,
            po_number=po_number,
            supplier_name=ocr_data.get("supplier", "Unknown"),
            total_amount=si_total,
            items_data=si_items
        )
        db_session.add(new_si)

        # Save learned item mappings for approved warehouse invoice items (skip Immediate Sales POs)
        local_po_info = _get_local_po_record(po_number)
        is_immediate_sales_po = _is_immediate_sales_po_data(local_po_info.get("po_data") if local_po_info else None)
        sup_name = ocr_data.get("supplier")
        if sup_name and not is_immediate_sales_po:
            for it in si_items:
                c = str(it.get("item_code") or it.get("code") or "").strip()
                d = str(it.get("description") or it.get("name") or "").strip()
                if c:
                    _save_learned_mapping(
                        supplier_name=sup_name,
                        supplier_part_no=c,
                        erp_item_code=c,
                        description=d,
                        supplier_id=str(record.get("erp_supplier_id") or "") or None
                    )

        db_session.commit()
    except HTTPException:
        db_session.rollback()
        raise
    except Exception as db_err:
        db_session.rollback()
        raise HTTPException(status_code=500, detail=str(db_err))
    finally:
        db_session.close()

    return {"status": "success", "record": record}

# ---------------------------------------------------------------------------
# Draft PO Workflows, ERP Mode Switching & ERP Item Search / Analytics
# ---------------------------------------------------------------------------

def _extract_optional_branch(request: Request) -> str | None:
    """Extract logged-in user's branch from Bearer token if present (never raises 401)."""
    try:
        auth_header = request.headers.get("Authorization") or ""
        if auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
            from jose import jwt
            from app.auth import SECRET_KEY, ALGORITHM
            payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
            username = payload.get("sub") or ""
            return get_branch_from_username(username)
    except Exception:
        pass
    return None


class ErpModeUpdateRequest(BaseModel):
    production_mode: Optional[bool] = None
    use_legacy_spareparts: Optional[bool] = None


@router.get("/v2/erp/mode")
async def get_erp_environment_mode(request: Request, current_user: User = Depends(get_current_user)):
    """
    Read-only view of the Supplier Module ERP environment (shown as a badge to users).
    Switching mode is a superadmin action: see `POST /api/admin/erp-mode` in the Admin Panel.
      - TEST (default): write operations target `test_spareparts` sandbox SBU
      - PRODUCTION: write operations target the live branch SBU
    """
    user_branch = get_branch_from_username(current_user.username)
    settings = get_supplier_erp_settings()
    return {
        **settings,
        "user_branch": user_branch,
        "effective_write_sbu": resolve_write_sbu(user_branch),
        "effective_read_sbu": resolve_read_sbu_for_branch(user_branch),
    }


@router.get("/v2/erp/items")
async def search_erp_items(
    request: Request,
    q: str = "",
    limit: int = 50,
    refresh: bool = False,
    current_user: User = Depends(get_current_user),
):
    """
    Search ERP item codes and descriptions from the Central Master Ledger catalog
    (`legacy_old_spareparts` standard + live `get_item_details` fallback), deduplicating
    branch suffix variants and OCR look-alike typos into a single canonical item per part.
    """
    from app.services.erp_adapter import _deduplicate_catalog_to_central_ledger, generate_lookalike_code_variants

    catalog = await fetch_all_erp_items(force_refresh=refresh)
    raw_query = (q or "").strip()
    query = raw_query.lower()
    if not query:
        return {"items": catalog[:limit], "total": len(catalog)}

    query_variants_low = {v.lower() for v in generate_lookalike_code_variants(raw_query)}
    query_variants_low.add(query)

    exact_or_prefix = []
    substring_matches = []
    for item in catalog:
        code = str(item.get("item_code") or "")
        desc = str(item.get("description") or "")
        aliases = [str(a).lower() for a in (item.get("aliases") or [])]
        c_low = code.lower()
        d_low = desc.lower()

        if (
            c_low in query_variants_low
            or any(c_low.startswith(qv) for qv in query_variants_low)
            or any(al in query_variants_low or al.startswith(query) for al in aliases)
        ):
            exact_or_prefix.append(item)
        elif query in c_low or query in d_low or any(query in al for al in aliases):
            substring_matches.append(item)

    # If the user typed a plausible item code and no exact match (or no real description) was in the local cache,
    # query the live ERP `get_item_details` across SBUs (prioritizing Central Master Ledger `legacy_old_spareparts`)
    exact_match = next((i for i in exact_or_prefix if str(i.get("item_code") or "").lower() in query_variants_low), None)
    needs_live_detail = (
        exact_match is None
        or not exact_match.get("description")
        or str(exact_match.get("description")).strip().lower() == str(exact_match.get("item_code") or "").strip().lower()
    )
    if needs_live_detail and len(raw_query) >= 3 and " " not in raw_query and not raw_query.upper().startswith("IMM-"):
        user_branch = _extract_optional_branch(request)
        live_detail = await fetch_item_details_from_erp(raw_query, preferred_branch=user_branch)
        if live_detail and live_detail.get("item_code") and not str(live_detail["item_code"]).strip().upper().startswith("IMM-"):
            enriched_item = {
                "item_code": live_detail["item_code"],
                "description": live_detail.get("description") or live_detail["item_code"],
            }
            exact_or_prefix = [
                i for i in exact_or_prefix
                if str(i.get("item_code") or "").strip().upper() != live_detail["item_code"].strip().upper()
            ]
            exact_or_prefix.insert(0, enriched_item)

    combined = _deduplicate_catalog_to_central_ledger(exact_or_prefix + substring_matches)

    # If few substring matches, supplement with fuzzy look-alike matches
    if len(combined) < 10:
        seen_codes = {i["item_code"].upper() for i in combined if i.get("item_code")}
        fuzzy = await match_ocr_item_to_catalog(raw_query, raw_query, catalog, top_k=15, use_ai=False)
        for cand in fuzzy.get("candidates", []):
            c_up = cand["item_code"].upper()
            if c_up not in seen_codes and cand.get("score", 0) >= 0.30:
                combined.append({
                    "item_code": cand["item_code"],
                    "description": cand["description"],
                })
                seen_codes.add(c_up)
        combined = _deduplicate_catalog_to_central_ledger(combined)

    return {"items": combined[:limit], "total": len(combined)}


class ItemSimilarityCheckRequest(BaseModel):
    code: str = ""
    name: str = ""
    preferred_branch: Optional[str] = None


@router.post("/v2/erp/items/similarity-check")
async def check_erp_item_similarity(
    payload: ItemSimilarityCheckRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """
    Check whether a proposed new item (code + description) already exists or has a close
    look-alike/variant in the Central Master Ledger before allowing new-item creation.
    Returns status: 'BLOCK' | 'WARN' | 'ALLOW', best_match, and enriched candidates with stock & cost.
    """
    from app.services.erp_adapter import check_new_item_similarity
    user_branch = payload.preferred_branch or get_branch_from_username(current_user.username)
    res = await check_new_item_similarity(payload.code, payload.name, preferred_branch=user_branch)
    return res


class ItemAnalyticsRequest(BaseModel):
    item_codes: list[str]
    preferred_branch: Optional[str] = None


@router.post("/v2/erp/items/analytics")
async def get_erp_items_analytics(
    payload: ItemAnalyticsRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """
    Fetch cross-branch item analytics (`get_item_analytics` across all valid SBUs)
    and resolve `last_cost`, `sold_since_last`, and `description` from the most recent PO branch
    (tie-breaking with the logged-in user's branch).
    """
    user_branch = payload.preferred_branch or get_branch_from_username(current_user.username)
    target_write_sbu = resolve_write_sbu(user_branch)
    resolved, existing_codes = await asyncio.gather(
        resolve_best_item_analytics(payload.item_codes, preferred_branch=user_branch),
        check_items_exist(payload.item_codes, sbu=target_write_sbu),
    )
    existing_upper = {str(c).upper() for c in existing_codes}
    for code_key, info in resolved.items():
        c_up = str(info.get("item_code") or code_key).strip().upper()
        in_target_sbu = c_up in existing_upper or str(code_key).strip().upper() in existing_upper
        info["exists_in_target_sbu"] = in_target_sbu
        info["needs_sbu_sync"] = not in_target_sbu
        # System-wide existence: in target SBU, in master catalog, or has branch history
        info["exists_in_erp"] = bool(
            in_target_sbu
            or info.get("exists_in_erp")
            or info.get("exists_in_catalog")
            or info.get("has_branch_history")
            or info.get("last_po_date")
            or float(info.get("last_cost") or 0) > 0
            or (info.get("description") and info.get("description").strip().upper() != c_up)
        )

    return {
        "status": "success",
        "preferred_branch": user_branch or "spareparts",
        "target_write_sbu": target_write_sbu,
        "analytics": resolved,
    }


class LastSupplierItemQuery(BaseModel):
    item_code: str
    sbu: str
    last_po_date: str = ""
    last_po_no: str = ""


class LastSuppliersBatchRequest(BaseModel):
    items: list[LastSupplierItemQuery]


@router.post("/v2/erp/items/last-suppliers")
async def get_erp_items_last_suppliers(
    payload: LastSuppliersBatchRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Phase 2 non-blocking Last Supplier lookup for Warehouse PO items.
    Resolves `last_supplier` and `last_grn_no` via cached WebERP
    `get_item_transaction_history -> get_grn` (with local DB fallback)
    without adding latency to initial item selection (`POST /v2/erp/items/analytics`).
    """
    req_items = [
        it.model_dump() if hasattr(it, "model_dump") else dict(it)
        for it in (payload.items or [])
    ]
    suppliers_map = await resolve_last_suppliers_batch(req_items)
    return {
        "status": "success",
        "suppliers": suppliers_map,
    }


def _load_draft_pos() -> list:
    db = SessionLocal()
    try:
        pos = db.query(PurchaseOrder).filter(PurchaseOrder.is_draft == True).order_by(PurchaseOrder.created_at.desc()).all()
        result = []
        for po in pos:
            po_data = po.po_data or {}
            date_val = str(po.order_date) if po.order_date else (po_data.get("date") or None)
            result.append({
                "id": str(po.id),
                "uploaded_at": po.created_at.isoformat() if po.created_at else None,
                "status": po.draft_status,
                "supplier": po.supplier or po_data.get("supplier"),
                "date": date_val,
                "branch": po_data.get("branch"),
                "po_data": po_data,
                "new_items": po.new_items or [],
                "official_po_number": po.official_po_number
            })
        return result
    finally:
        db.close()


def _save_draft_pos(data: list) -> None:
    db = SessionLocal()
    try:
        for record in data:
            po = db.query(PurchaseOrder).filter(PurchaseOrder.id == record["id"]).first()
            if not po:
                po = PurchaseOrder(id=record["id"], is_draft=True, po_number=f"DRAFT-{record['id'][:8]}")
                db.add(po)
            po.draft_status = record.get("status")
            po.supplier = record.get("supplier")

            norm_date = _normalize_date_str(record.get("date") or (record.get("po_data") or {}).get("date"))
            try:
                po.order_date = datetime.strptime(norm_date, "%Y-%m-%d").date()
            except ValueError:
                pass

            po.po_data = record.get("po_data")
            po.new_items = record.get("new_items")
            po.official_po_number = record.get("official_po_number")
        db.commit()
    finally:
        db.close()


@router.get("/v2/purchase-orders/drafts")
async def list_draft_pos(request: Request, current_user: User = Depends(get_current_user)):
    """Return Draft POs filtered by the logged-in user's branch (HQ Admin sees all)."""
    role_low = str(getattr(current_user, "role", "") or "").strip().lower()
    user_branch = None if role_low in FULL_ACCESS_ROLES else get_branch_from_username(current_user.username)
    all_drafts = _load_draft_pos()
    if not user_branch:
        return all_drafts

    filtered = []
    for d in all_drafts:
        d_branch = ((d.get("po_data") or {}).get("branch") or d.get("branch") or "").strip().lower()
        if user_branch == "spareparts":
            if d_branch in ("spareparts", "legacy_old_spareparts", "test_spareparts", ""):
                filtered.append(d)
        else:
            if d_branch == user_branch:
                filtered.append(d)
    return filtered


@router.get("/v2/purchase-orders/adjustments")
async def list_po_adjustments(
    search: Optional[str] = Query(None),
    branch: Optional[str] = Query(None),
    change_type: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
):
    """
    Return all Purchase Orders updated after supplier invoice upload/sync, grouped by PO number,
    with full itemized Before-vs-After Qty, Unit Price, and Line Total variance details.
    Branch-isolated for branch users; HQ Admins & Accountants see all branches.
    """
    from app.models import SupplierInvoice

    user_branch = get_branch_from_username(current_user.username)
    role_low = str(current_user.role or "").strip().lower()
    is_hq = role_low in FULL_ACCESS_ROLES or not user_branch

    db = SessionLocal()
    try:
        rows = (
            db.query(SupplierInvoice)
            .filter(SupplierInvoice.adjustment_history.isnot(None))
            .order_by(SupplierInvoice.uploaded_at.desc())
            .all()
        )

        def _f(val, default=0.0) -> float:
            try:
                return float(val) if val is not None else default
            except (ValueError, TypeError):
                return default

        grouped: dict[str, dict] = {}
        available_branches: set[str] = set()

        for inv in rows:
            history = inv.adjustment_history if isinstance(inv.adjustment_history, list) else []
            if not history:
                continue

            inv_branch = (inv.branch or "").strip().lower() or None
            if not is_hq and user_branch:
                if inv_branch != user_branch:
                    continue

            ocr = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
            grn = inv.grn_data if isinstance(inv.grn_data, dict) else {}
            si = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}

            if inv_branch:
                available_branches.add(inv_branch)
            elif is_hq:
                available_branches.add("unassigned")

            if is_hq and branch and branch.strip().lower() not in ("all", ""):
                if (inv_branch or "unassigned") != branch.strip().lower():
                    continue

            paper_inv_no = str(ocr.get("invoice_number") or inv.invoice_no or "").strip()
            sys_inv_no = str(si.get("supplier_invoice_number") or "").strip()
            grn_no = str(grn.get("grn_number") or "").strip()
            grn_date = str(grn.get("grn_date") or grn.get("date_recd") or "").strip()
            sup_name = str(
                grn.get("erp_supplier_name")
                or ocr.get("supplier")
                or grn.get("supplier_name")
                or "Unknown Supplier"
            ).strip()
            sbu_val = str(grn.get("sbu") or "").strip()

            for entry in history:
                if not isinstance(entry, dict):
                    continue
                raw_changes = entry.get("changes") if isinstance(entry.get("changes"), list) else []
                if not raw_changes:
                    continue

                po_no = str(
                    entry.get("po_number")
                    or inv.po_number
                    or ocr.get("po_number")
                    or grn.get("po_number")
                    or "UNKNOWN-PO"
                ).strip()
                po_key = po_no.upper()
                sent_at = str(entry.get("sent_at") or (inv.uploaded_at.isoformat() if inv.uploaded_at else "")).strip()
                updated_by = str(entry.get("updated_by") or "Auto Sync").strip()
                entry_sbu = str(entry.get("sbu") or sbu_val or "").strip()
                source_tag = str(entry.get("source") or "AUTO_SYNC").strip()
                erp_resp = entry.get("erp_response") if isinstance(entry.get("erp_response"), dict) else {}
                erp_status = str(erp_resp.get("status") or "success").strip()

                parsed_changes = []
                ev_old_total = 0.0
                ev_new_total = 0.0
                ev_qty_cnt = 0
                ev_price_cnt = 0
                ev_removed_cnt = 0

                for ch in raw_changes:
                    if not isinstance(ch, dict):
                        continue
                    old_qty_raw = ch.get("old_qty")
                    new_qty_raw = ch.get("adjusted_qty") if ch.get("adjusted_qty") is not None else old_qty_raw
                    old_price_raw = ch.get("old_price")
                    new_price_raw = ch.get("adjusted_price") if ch.get("adjusted_price") is not None else old_price_raw

                    old_qty = _f(old_qty_raw, 0.0)
                    new_qty = _f(new_qty_raw, old_qty)
                    old_price = _f(old_price_raw, 0.0)
                    new_price = _f(new_price_raw, old_price)

                    qty_delta = round(new_qty - old_qty, 4)
                    price_delta = round(new_price - old_price, 2)
                    old_line_total = round(old_qty * old_price, 2)
                    new_line_total = round(new_qty * new_price, 2)
                    line_total_delta = round(new_line_total - old_line_total, 2)

                    c_types = []
                    if old_qty > 0 and new_qty == 0:
                        c_types.append("REMOVED")
                        ev_removed_cnt += 1
                    else:
                        if abs(qty_delta) > 1e-6:
                            c_types.append("QTY")
                            ev_qty_cnt += 1
                        if abs(price_delta) > 0.005:
                            c_types.append("PRICE")
                            ev_price_cnt += 1
                    if not c_types:
                        c_types.append("ADJUSTED")

                    ev_old_total += old_line_total
                    ev_new_total += new_line_total

                    parsed_changes.append({
                        "code": str(ch.get("code") or "—").strip(),
                        "name": str(ch.get("name") or ch.get("description") or "—").strip(),
                        "old_qty": old_qty,
                        "new_qty": new_qty,
                        "qty_delta": qty_delta,
                        "old_price": old_price,
                        "new_price": new_price,
                        "price_delta": price_delta,
                        "old_line_total": old_line_total,
                        "new_line_total": new_line_total,
                        "line_total_delta": line_total_delta,
                        "change_types": c_types,
                    })

                if not parsed_changes:
                    continue

                event_obj = {
                    "sent_at": sent_at,
                    "updated_by": updated_by,
                    "source": source_tag,
                    "sbu": entry_sbu,
                    "erp_status": erp_status,
                    "invoice_id": str(inv.id),
                    "invoice_number": paper_inv_no,
                    "system_invoice_number": sys_inv_no,
                    "grn_number": grn_no,
                    "grn_date": grn_date,
                    "old_total_value": round(ev_old_total, 2),
                    "new_total_value": round(ev_new_total, 2),
                    "net_value_delta": round(ev_new_total - ev_old_total, 2),
                    "qty_changes_count": ev_qty_cnt,
                    "price_changes_count": ev_price_cnt,
                    "removed_items_count": ev_removed_cnt,
                    "changes": parsed_changes,
                }

                grp = grouped.get(po_key)
                if not grp:
                    grp = {
                        "po_number": po_no,
                        "supplier_name": sup_name,
                        "branch": inv_branch,
                        "sbu": entry_sbu,
                        "latest_invoice_id": str(inv.id),
                        "invoice_number": paper_inv_no,
                        "system_invoice_number": sys_inv_no,
                        "grn_number": grn_no,
                        "grn_date": grn_date,
                        "last_updated_at": sent_at,
                        "updated_by": updated_by,
                        "events": [],
                    }
                    grouped[po_key] = grp

                grp["events"].append(event_obj)
                if not grp["branch"] and inv_branch:
                    grp["branch"] = inv_branch
                if sent_at and (not grp["last_updated_at"] or sent_at > grp["last_updated_at"]):
                    grp["last_updated_at"] = sent_at
                    grp["updated_by"] = updated_by
                    grp["latest_invoice_id"] = str(inv.id)
                    if paper_inv_no:
                        grp["invoice_number"] = paper_inv_no
                    if sys_inv_no:
                        grp["system_invoice_number"] = sys_inv_no
                    if grn_no:
                        grp["grn_number"] = grn_no
                    if grn_date:
                        grp["grn_date"] = grn_date
                    if entry_sbu:
                        grp["sbu"] = entry_sbu

        # Finalize PO-level rollups (deduplicating latest state per item code across events on same PO)
        items_out = []
        search_q = (search or "").strip().lower()
        ct_filter = (change_type or "all").strip().lower()

        for grp in grouped.values():
            grp["events"].sort(key=lambda e: e.get("sent_at") or "", reverse=True)
            # Roll up cumulative net change per item code (earliest original -> latest adjusted)
            rollup_by_code: dict[str, dict] = {}
            for ev in reversed(grp["events"]):
                for ch in ev["changes"]:
                    ckey = ch["code"].upper()
                    if ckey not in rollup_by_code:
                        rollup_by_code[ckey] = dict(ch)
                    else:
                        first = rollup_by_code[ckey]
                        old_q = first["old_qty"]
                        old_p = first["old_price"]
                        new_q = ch["new_qty"]
                        new_p = ch["new_price"]
                        q_delta = round(new_q - old_q, 4)
                        p_delta = round(new_p - old_p, 2)
                        old_lt = round(old_q * old_p, 2)
                        new_lt = round(new_q * new_p, 2)
                        lt_delta = round(new_lt - old_lt, 2)
                        merged_types = []
                        if old_q > 0 and new_q == 0:
                            merged_types.append("REMOVED")
                        else:
                            if abs(q_delta) > 1e-6:
                                merged_types.append("QTY")
                            if abs(p_delta) > 0.005:
                                merged_types.append("PRICE")
                        if not merged_types:
                            merged_types.append("ADJUSTED")
                        rollup_by_code[ckey] = {
                            **ch,
                            "old_qty": old_q,
                            "old_price": old_p,
                            "qty_delta": q_delta,
                            "price_delta": p_delta,
                            "old_line_total": old_lt,
                            "new_line_total": new_lt,
                            "line_total_delta": lt_delta,
                            "change_types": merged_types,
                        }

            dedup_changes = list(rollup_by_code.values())
            qty_cnt = sum(1 for c in dedup_changes if "QTY" in c["change_types"])
            price_cnt = sum(1 for c in dedup_changes if "PRICE" in c["change_types"])
            rem_cnt = sum(1 for c in dedup_changes if "REMOVED" in c["change_types"])
            old_tot = round(sum(c["old_line_total"] for c in dedup_changes), 2)
            new_tot = round(sum(c["new_line_total"] for c in dedup_changes), 2)
            net_delta = round(new_tot - old_tot, 2)

            po_change_types = set()
            for c in dedup_changes:
                po_change_types.update(t.lower() for t in c["change_types"])

            if ct_filter not in ("", "all") and ct_filter not in po_change_types:
                continue

            if search_q:
                haystack = " ".join([
                    grp["po_number"],
                    grp["supplier_name"],
                    grp["invoice_number"],
                    grp["system_invoice_number"],
                    grp["grn_number"],
                    grp["branch"] or "",
                    " ".join(f"{c['code']} {c['name']}" for c in dedup_changes),
                ]).lower()
                if search_q not in haystack:
                    continue

            items_out.append({
                **grp,
                "adjustment_count": len(grp["events"]),
                "items_changed_count": len(dedup_changes),
                "qty_changes_count": qty_cnt,
                "price_changes_count": price_cnt,
                "removed_items_count": rem_cnt,
                "old_total_value": old_tot,
                "new_total_value": new_tot,
                "net_value_delta": net_delta,
                "change_types": sorted(po_change_types),
            })

        items_out.sort(key=lambda x: x.get("last_updated_at") or "", reverse=True)

        summary = {
            "total_updated_pos": len(items_out),
            "total_line_changes": sum(x["items_changed_count"] for x in items_out),
            "qty_changes_total": sum(x["qty_changes_count"] for x in items_out),
            "price_changes_total": sum(x["price_changes_count"] for x in items_out),
            "removed_items_total": sum(x["removed_items_count"] for x in items_out),
            "net_financial_impact": round(sum(x["net_value_delta"] for x in items_out), 2),
            "available_branches": sorted(available_branches),
        }

        return {
            "status": "success",
            "summary": summary,
            "items": items_out,
        }
    finally:
        db.close()


def _get_po_strict_qty_limit_setting() -> bool:
    try:
        from app.database import SessionLocal
        from app.models import SystemSetting
        db = SessionLocal()
        setting = db.query(SystemSetting).filter(SystemSetting.key == "po_strict_qty_limit").first()
        val = setting.value if setting is not None else True
        db.close()
        return bool(val)
    except Exception:
        return True


@router.post("/v2/purchase-orders/upload-draft")
async def upload_draft_po(request: Request, file: UploadFile = File(...), current_user: User = Depends(get_current_user)):
    """
    Upload a handwritten/draft PO image, extract data using OCR,
    match item codes & descriptions against ERP `get_all_items`,
    resolve `last_cost` and `sold_since_last` from `get_item_analytics` across all SBUs,
    and save as a PENDING draft.
    """
    # Guard check: Ensure OCR Draft PO creation is enabled by administrator
    db_check = SessionLocal()
    try:
        from app.models import SystemSetting
        setting = db_check.query(SystemSetting).filter(SystemSetting.key == "po_creation_ocr_enabled").first()
        if not setting or not setting.value:
            raise HTTPException(
                status_code=403,
                detail="Draft PO OCR digitization is currently disabled by administrator. Please use manual PO creation."
            )
    finally:
        db_check.close()

    try:
        user_branch = get_branch_from_username(current_user.username) or _extract_optional_branch(request)
        target_write_sbu = resolve_write_sbu(user_branch)

        po_data = await extract_draft_po_ocr_data(file)
        po_data["mode"] = "OCR"
        po_data["branch"] = user_branch or "spareparts"
        po_data["date"] = _normalize_date_str(po_data.get("date"))
        po_data["strict_qty_limit"] = _get_po_strict_qty_limit_setting()

        raw_items = po_data.get("items", [])
        catalog = await fetch_all_erp_items()
        learned_mappings = _get_learned_mappings(po_data.get("supplier"))

        # 1. Match each OCR item against learned mappings or ERP catalog
        matched_codes = []
        for item in raw_items:
            ocr_code = str(item.get("code") or "").strip()
            ocr_name = str(item.get("name") or "").strip()
            ocr_qty = item.get("ordered_qty", 0)
            ocr_price = item.get("unit_price", 0.0)

            item["ocr_code"] = ocr_code
            item["ocr_name"] = ocr_name
            item["ocr_qty"] = ocr_qty
            item["ocr_unit_price"] = ocr_price

            ocr_norm = ocr_code.upper()
            if ocr_norm and ocr_norm in learned_mappings:
                mapped_code = learned_mappings[ocr_norm]
                cat_entry = next((c for c in catalog if str(c.get("item_code") or "").strip().upper() == mapped_code.upper()), None)
                item["code"] = mapped_code
                item["name"] = (cat_entry.get("description") if cat_entry else None) or ocr_name
                item["match_confidence"] = 1.0
                item["is_learned_mapping"] = True
                item["candidates"] = [
                    {"item_code": mapped_code, "description": item["name"], "score": 1.0, "reason": "Learned supplier part mapping"}
                ]
            else:
                match_res = await match_ocr_item_to_catalog(
                    ocr_code, ocr_name, catalog, top_k=6, supplier=po_data.get("supplier") or "", use_ai=True
                )
                best = match_res.get("best_match")
                candidates = match_res.get("candidates") or []

                if best and best.get("item_code"):
                    item["code"] = best["item_code"]
                    item["name"] = best.get("description") or ocr_name
                    item["match_confidence"] = best.get("score", 0.0)
                    item["conflict_warning"] = best.get("conflict_warning")
                    item["conflict_detected"] = best.get("conflict_detected", False)
                    item["match_reason"] = best.get("match_reason")
                else:
                    item["code"] = ocr_code
                    item["name"] = ocr_name
                    item["match_confidence"] = 0.0
                    item["conflict_warning"] = None
                    item["conflict_detected"] = False
                    item["match_reason"] = None

                item["candidates"] = candidates

            if item.get("code"):
                matched_codes.append(item["code"])

        # 2. Fetch cross-branch item analytics & check item existence in target ERP SBU
        unique_codes = list(dict.fromkeys([c for c in matched_codes if c]))
        analytics_map, existing_codes = await asyncio.gather(
            resolve_best_item_analytics(unique_codes, preferred_branch=user_branch),
            check_items_exist(unique_codes, sbu=target_write_sbu),
        )
        existing_codes_upper = {str(c).upper() for c in existing_codes}

        # Hydrate Last Supplier in parallel during OCR upload so saved OCR drafts open with it immediately
        pending_sup_queries = [
            {
                "item_code": str(an.get("item_code") or c_k).strip(),
                "sbu": str(an.get("selected_branch") or "").strip(),
                "last_po_date": str(an.get("last_po_date") or "").strip(),
                "last_po_no": str(an.get("last_po_no") or "").strip(),
            }
            for c_k, an in analytics_map.items()
            if isinstance(an, dict) and an.get("last_supplier_pending") and an.get("selected_branch")
        ]
        ocr_last_suppliers = await resolve_last_suppliers_batch(pending_sup_queries) if pending_sup_queries else {}

        new_items = []
        seen_new_codes = set()
        for item in raw_items:
            code = str(item.get("code") or "").strip()
            analytics = analytics_map.get(code) or {}

            # If analytics resolved a canonical Central Master Ledger code (e.g. '5E-N581' -> 'SE-N581'), snap to it
            resolved_canonical = str(analytics.get("item_code") or "").strip()
            if resolved_canonical and resolved_canonical.upper() != code.upper():
                item["code"] = resolved_canonical
                code = resolved_canonical

            sold_since_last = analytics.get("sold_since_last", 0)
            last_cost = analytics.get("last_cost", 0.0)
            ocr_qty = item.get("ocr_qty", 0)
            ocr_price = item.get("ocr_unit_price", 0.0)

            # Enrich description if ERP get_item_details found an official description
            erp_desc = analytics.get("description") or ""
            if erp_desc and (not item.get("name") or item.get("name", "").upper() == code.upper() or item.get("name") == "Tie Rod Set"):
                item["name"] = erp_desc

            item["sold_since_last"] = sold_since_last
            item["last_cost"] = last_cost
            has_history = bool(
                analytics.get("last_po_date")
                or float(analytics.get("last_cost") or 0) > 0
                or float(analytics.get("sold_since_last") or 0) > 0
                or (analytics.get("description") and analytics.get("description").strip().upper() != code.upper())
                or analytics.get("exists_in_catalog")
            )
            item["analytics_branch"] = analytics.get("selected_branch") if has_history else None
            item["last_po_date"] = analytics.get("last_po_date") or ""
            item["last_po_no"] = analytics.get("last_po_no") or ""
            sup_resolved = ocr_last_suppliers.get(code) or {}
            item["last_supplier"] = str(sup_resolved.get("last_supplier") or analytics.get("last_supplier") or "").strip()
            item["last_grn_no"] = str(sup_resolved.get("last_grn_no") or analytics.get("last_grn_no") or "").strip()
            item["current_stock"] = analytics.get("current_stock", 0)
            item["total_kth_stock"] = analytics.get("total_kth_stock", 0)
            item["branch_stock_breakdown"] = analytics.get("branch_stock_breakdown") or []
            item["all_branches"] = analytics.get("all_branches") or {}

            # Determine if genuinely a new item not registered anywhere in ERP
            is_new = bool(code and code.upper() not in existing_codes_upper and not has_history and not analytics.get("exists_in_erp"))
            item["is_new_item"] = is_new

            # Unit Price rule: keep ERP last_cost as the unit price, preserve ocr_unit_price for message box
            item["unit_price"] = last_cost if last_cost > 0 else ocr_price

            # Quantity rule: if OCR qty > sold_since_last, cap to sold_since_last (when strict limit is ON and item has history)
            # Genuinely new products do not have prior sales history, so do not cap them to 0.
            if not is_new and has_history and sold_since_last > 0 and ocr_qty > sold_since_last:
                item["ordered_qty"] = sold_since_last
                item["qty_capped"] = True
            elif not is_new and has_history and sold_since_last == 0 and po_data.get("strict_qty_limit", True):
                item["ordered_qty"] = 0
                item["qty_capped"] = True
            else:
                item["ordered_qty"] = ocr_qty if ocr_qty > 0 else (sold_since_last if sold_since_last > 0 else 1)
                item["qty_capped"] = False

            if is_new and code.upper() not in seen_new_codes:
                new_items.append({
                    "code": code.upper(),
                    "name": item.get("name") or code.upper(),
                    "price": item.get("unit_price"),
                })
                seen_new_codes.add(code.upper())

        draft_record = {
            "id": str(uuid.uuid4()),
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
            "status": "PENDING",
            "supplier": po_data.get("supplier"),
            "date": po_data.get("date"),
            "branch": po_data["branch"],
            "po_data": po_data,
            "new_items": new_items,
            "official_po_number": None,
        }

        drafts = _load_draft_pos()
        drafts.insert(0, draft_record)
        _save_draft_pos(drafts)

        return draft_record

    except Exception as exc:
        import traceback
        print(f"Error extracting draft PO: {exc}")
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=str(exc))


class ImmediateSalesPOItem(BaseModel):
    manager_number: str
    vehicle_number: str
    item_name: str
    item: Optional[str] = ""
    part_number: Optional[str] = ""
    vehicle_model: Optional[str] = ""
    item_date: Optional[str] = None
    ordered_qty: float
    unit_price: float = 0.0
    code: Optional[str] = None
    name: Optional[str] = None


class ImmediateSalesDraftPORequest(BaseModel):
    supplier: str
    date: Optional[str] = None
    items: list[ImmediateSalesPOItem]
    auto_approve: bool = False
    branch: Optional[str] = None


@router.post("/v2/purchase-orders/create-immediate-draft")
async def create_immediate_sales_draft_po(
    payload: ImmediateSalesDraftPORequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """
    Create an Immediate Sales Draft PO manually without touching product databases,
    item catalogs, analytics, similarity gates, or internal item ledgers.
    If `auto_approve=True`, calls ONLY PO creation (`create_po_in_erp`) directly.
    """
    supplier_val = (payload.supplier or "").strip()
    if not supplier_val:
        raise HTTPException(status_code=400, detail="Supplier is required.")
    if not payload.items:
        raise HTTPException(status_code=400, detail="At least one line item is required.")

    role_low = str(current_user.role or "").strip().lower()
    auth_branch = get_branch_from_username(current_user.username)
    if role_low not in FULL_ACCESS_ROLES and auth_branch:
        user_branch = auth_branch
    else:
        user_branch = payload.branch or auth_branch or _extract_optional_branch(request) or "spareparts"
    norm_date = _normalize_date_str(payload.date)

    formatted_items = _format_immediate_sales_items(payload.items, norm_date)

    po_data = {
        "mode": "IMMEDIATE_SALES",
        "po_type": "IMMEDIATE_SALES",
        "branch": user_branch,
        "supplier": supplier_val,
        "date": norm_date,
        "strict_qty_limit": False,
        "items": formatted_items,
    }

    draft_id = str(uuid.uuid4())
    draft_record = {
        "id": draft_id,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
        "status": "PENDING",
        "supplier": supplier_val,
        "date": norm_date,
        "branch": user_branch,
        "po_data": po_data,
        "new_items": [],
        "official_po_number": None,
    }

    drafts = _load_draft_pos()
    drafts.insert(0, draft_record)
    _save_draft_pos(drafts)

    if payload.auto_approve:
        return await approve_draft_po(draft_id, request=request, body=po_data, current_user=current_user)

    return draft_record


class ManualDraftPORequest(BaseModel):
    supplier: str
    date: Optional[str] = None
    items: list[dict]
    strict_qty_limit: bool = True
    auto_approve: bool = False
    branch: Optional[str] = None


@router.post("/v2/purchase-orders/create-manual-draft")
async def create_manual_draft_po(
    payload: ManualDraftPORequest,
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """
    Create a Draft PO manually via Search & Select.
    If `auto_approve=True`, immediately syncs to the ERP and returns the approved PO.
    """
    role_low = str(current_user.role or "").strip().lower()
    auth_branch = get_branch_from_username(current_user.username)
    if role_low not in FULL_ACCESS_ROLES and auth_branch:
        user_branch = auth_branch
    else:
        user_branch = payload.branch or auth_branch or _extract_optional_branch(request) or "spareparts"
    target_write_sbu = resolve_write_sbu(user_branch)
    norm_date = _normalize_date_str(payload.date)

    item_codes = [str(it.get("code") or "").strip() for it in payload.items if str(it.get("code") or "").strip()]
    analytics_map = await resolve_best_item_analytics(item_codes, preferred_branch=user_branch) if item_codes else {}
    existing_codes = await check_items_exist(item_codes, sbu=target_write_sbu) if item_codes else []
    existing_upper = {str(c).upper() for c in existing_codes}

    new_items = []
    seen_new = set()
    for it in payload.items:
        c = str(it.get("code") or "").strip()
        if c:
            analytics = analytics_map.get(c) or {}
            resolved_c = str(analytics.get("item_code") or "").strip()
            if resolved_c and resolved_c.upper() != c.upper():
                it["code"] = resolved_c
                c = resolved_c
                if analytics.get("description"):
                    it["name"] = analytics["description"]
            has_history = bool(
                analytics.get("last_po_date")
                or float(analytics.get("last_cost") or 0) > 0
                or float(analytics.get("sold_since_last") or 0) > 0
                or (analytics.get("description") and analytics.get("description").strip().upper() != c.upper())
                or analytics.get("exists_in_catalog")
            )
            is_new = bool(it.get("is_new_item", False) and not has_history and not analytics.get("exists_in_erp")) or bool(
                c.upper() not in existing_upper and not has_history and not analytics.get("exists_in_erp")
            )
            it["is_new_item"] = is_new
            if analytics.get("last_supplier") and not it.get("last_supplier"):
                it["last_supplier"] = analytics["last_supplier"]
            if analytics.get("last_grn_no") and not it.get("last_grn_no"):
                it["last_grn_no"] = analytics["last_grn_no"]
            if analytics.get("last_po_no") and not it.get("last_po_no"):
                it["last_po_no"] = analytics["last_po_no"]
            if is_new and c.upper() not in seen_new:
                new_items.append({
                    "code": c.upper(),
                    "name": it.get("name") or c.upper(),
                    "price": it.get("unit_price", 0),
                })
                seen_new.add(c.upper())

    po_data = {
        "mode": "MANUAL",
        "branch": user_branch,
        "supplier": payload.supplier,
        "date": norm_date,
        "strict_qty_limit": payload.strict_qty_limit if payload.strict_qty_limit is not None else _get_po_strict_qty_limit_setting(),
        "items": payload.items,
    }

    draft_id = str(uuid.uuid4())
    draft_record = {
        "id": draft_id,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
        "status": "PENDING",
        "supplier": payload.supplier,
        "date": norm_date,
        "branch": user_branch,
        "po_data": po_data,
        "new_items": new_items,
        "official_po_number": None,
    }

    drafts = _load_draft_pos()
    drafts.insert(0, draft_record)
    _save_draft_pos(drafts)

    if payload.auto_approve:
        return await approve_draft_po(draft_id, request=request, body=po_data, current_user=current_user)

    return draft_record


@router.put("/v2/purchase-orders/drafts/{draft_id}")
async def update_draft_po(draft_id: str, body: dict = Body(...), current_user: User = Depends(get_current_user)):
    """Save user edits (supplier, date, items, strict_qty_limit) on a pending Draft PO."""
    drafts = _load_draft_pos()
    draft = next((d for d in drafts if d["id"] == draft_id), None)
    if not draft:
        raise HTTPException(status_code=404, detail="Draft not found")
    _assert_branch_access(draft.get("branch"), current_user)
    if draft["status"] == "APPROVED":
        raise HTTPException(status_code=400, detail="Cannot edit an already approved draft")

    po_data = draft.get("po_data") or {}
    is_immediate_sales = (
        _is_immediate_sales_po_data(po_data)
        or _is_immediate_sales_po_data(body)
    )
    if "supplier" in body:
        draft["supplier"] = body["supplier"]
        po_data["supplier"] = body["supplier"]
    if "date" in body:
        norm_date = _normalize_date_str(body["date"])
        draft["date"] = norm_date
        po_data["date"] = norm_date
    if "items" in body and isinstance(body["items"], list):
        if is_immediate_sales:
            default_item_date = _normalize_date_str(po_data.get("date") or draft.get("date"))
            po_data["items"] = _format_immediate_sales_items(body["items"], default_item_date)
        else:
            po_data["items"] = body["items"]
    if "strict_qty_limit" in body:
        po_data["strict_qty_limit"] = bool(body["strict_qty_limit"])
    if is_immediate_sales:
        po_data["mode"] = "IMMEDIATE_SALES"
        po_data["po_type"] = "IMMEDIATE_SALES"
        po_data["strict_qty_limit"] = False
        draft["new_items"] = []

    draft["po_data"] = po_data
    _save_draft_pos(drafts)
    return draft


@router.delete("/v2/purchase-orders/drafts/{draft_id}")
async def delete_draft_po(draft_id: str, current_user: User = Depends(get_current_user)):
    """Delete a Draft PO record."""
    db = SessionLocal()
    try:
        po = db.query(PurchaseOrder).filter(PurchaseOrder.id == draft_id, PurchaseOrder.is_draft == True).first()
        if po:
            po_branch = (po.po_data or {}).get("branch") if isinstance(po.po_data, dict) else None
            _assert_branch_access(po_branch, current_user)
            db.delete(po)
            db.commit()
        return {"status": "success", "id": draft_id}
    finally:
        db.close()


@router.post("/v2/purchase-orders/drafts/{draft_id}/approve")
async def approve_draft_po(
    draft_id: str,
    request: Request = None,
    body: Optional[dict] = Body(default=None),
    current_user: User = Depends(get_current_user),
):
    """
    Approve a draft: applies any latest edits from the modal, dynamically checks and syncs
    any genuinely new items to the ERP (`create_item_in_erp`), then generates the official PO in the ERP.
    For Immediate Sales POs, bypasses all product DB / similarity / item provisioning / ledger calls
    and invokes ONLY PO creation (`create_po_in_erp`).
    """
    drafts = _load_draft_pos()
    draft = next((d for d in drafts if d["id"] == draft_id), None)

    if not draft:
        raise HTTPException(status_code=404, detail="Draft not found")
    _assert_branch_access(draft.get("branch"), current_user)
    if draft["status"] == "APPROVED":
        raise HTTPException(status_code=400, detail="Draft is already approved")

    try:
        po_data = draft.get("po_data") or {}
        is_immediate_sales = _is_immediate_sales_po_data(po_data) or (
            isinstance(body, dict) and _is_immediate_sales_po_data(body)
        )

        # Apply any updated fields sent from the Review Modal
        if isinstance(body, dict):
            if body.get("supplier"):
                po_data["supplier"] = body["supplier"]
                draft["supplier"] = body["supplier"]
            if body.get("date"):
                norm_d = _normalize_date_str(body["date"])
                po_data["date"] = norm_d
                draft["date"] = norm_d
            if "items" in body and isinstance(body["items"], list):
                po_data["items"] = body["items"]
            if "strict_qty_limit" in body:
                po_data["strict_qty_limit"] = bool(body["strict_qty_limit"])
            draft["po_data"] = po_data

        items = po_data.get("items") or []
        if not items:
            raise HTTPException(status_code=400, detail="Purchase Order must contain at least one item.")

        user_branch = po_data.get("branch") or (_extract_optional_branch(request) if request else None)
        target_write_sbu = resolve_write_sbu(user_branch)

        if is_immediate_sales:
            default_item_date = _normalize_date_str(po_data.get("date") or draft.get("date"))
            formatted_immediate_items = _format_immediate_sales_items(items, default_item_date)
            po_data["mode"] = "IMMEDIATE_SALES"
            po_data["po_type"] = "IMMEDIATE_SALES"
            po_data["strict_qty_limit"] = False
            po_data["items"] = formatted_immediate_items
            draft["new_items"] = []

            # Register each Immediate Sales line as a non-stock (item_type='L') item in the target branch SBU ONLY
            # (never touches Central Master Ledger legacy_old_spareparts or the Warehouse stock catalog cache)
            from app.services.erp_adapter import create_item_in_erp
            for imm_it in formatted_immediate_items:
                await create_item_in_erp(
                    {
                        "item_code": imm_it["code"],
                        "item_name": imm_it.get("item_name") or imm_it["code"],
                        "item_type": "L",
                        "description": imm_it.get("name") or imm_it["code"],
                        "non_stock": True,
                        "immediate_sale": True,
                    },
                    sbu=target_write_sbu,
                )

            erp_po_payload = {
                "supplier": po_data.get("supplier") or draft.get("supplier") or "Unknown Supplier",
                "date": default_item_date,
                "branch": user_branch,
                "po_type": "IMMEDIATE_SALES",
                "immediate_sale": True,
                "non_stock": True,
                "items": formatted_immediate_items,
            }
            po_response = await create_po_in_erp(erp_po_payload, sbu=target_write_sbu)
            official_po_number = po_response.get("po_number")

            po_data["synced_sbu"] = target_write_sbu
            draft["po_data"] = po_data
            draft["status"] = "APPROVED"
            draft["official_po_number"] = official_po_number
            _save_draft_pos(drafts)
            return draft

        from app.services.erp_adapter import check_new_item_similarity, _is_ocr_typo_code

        # Filter items with positive quantity and run Central Master Ledger similarity gate on any new/typo items
        valid_erp_items = []
        for item in items:
            code = str(item.get("code") or "").strip()
            name = str(item.get("name") or "").strip()
            qty = float(item.get("ordered_qty") or 0)
            price = float(item.get("unit_price") or 0)
            is_new = bool(item.get("is_new_item"))
            if code and qty > 0:
                if is_new or _is_ocr_typo_code(code):
                    sim_res = await check_new_item_similarity(code, name, preferred_branch=user_branch)
                    if sim_res.get("status") == "BLOCK" and sim_res.get("best_match"):
                        bm = sim_res["best_match"]
                        code = bm["item_code"]
                        name = bm.get("description") or name or code
                        is_new = False
                        item["code"] = code
                        item["name"] = name
                        item["is_new_item"] = False
                valid_erp_items.append({
                    "code": code,
                    "name": name or code,
                    "ordered_qty": int(qty) if qty.is_integer() else qty,
                    "unit_price": price,
                    "is_new_item": is_new,
                })

        if not valid_erp_items:
            raise HTTPException(
                status_code=400,
                detail="All items have quantity 0. Turn OFF the Sold-Since-Last Qty Limit to increase quantity or add items with quantity > 0."
            )

        # 1. Mode-Aware Provisioning (TEST Mode -> test_spareparts only; PROD Mode -> Central Ledger + Branch Ledger)
        for it in valid_erp_items:
            c_up = it["code"].upper()
            if it.get("is_new_item") and (not it.get("name") or str(it.get("name")).strip().upper() == c_up):
                raise HTTPException(
                    status_code=400,
                    detail=f"Item '{it['code']}' is a new ERP product and must have a valid descriptive name before approval."
                )

        provision_res = await check_and_provision_dual_sbu_items(valid_erp_items, target_write_sbu)
        created_all = provision_res.get("created_in_hub", []) + provision_res.get("created_in_spoke", [])
        draft["new_items"] = [
            {"code": c, "name": next((it["name"] for it in valid_erp_items if it["code"].upper() == c.upper()), c)}
            for c in list(dict.fromkeys(created_all))
        ]

        # 2. Compile and create PO in ERP
        erp_po_payload = {
            "supplier": po_data.get("supplier") or draft.get("supplier") or "Unknown Supplier",
            "date": _normalize_date_str(po_data.get("date") or draft.get("date")),
            "branch": user_branch,
            "items": valid_erp_items,
        }

        po_response = await create_po_in_erp(erp_po_payload, sbu=target_write_sbu)
        official_po_number = po_response.get("po_number")

        # 3. Mark approved & record synced SBU
        po_data["synced_sbu"] = target_write_sbu
        draft["po_data"] = po_data
        draft["status"] = "APPROVED"
        draft["official_po_number"] = official_po_number
        _save_draft_pos(drafts)

        # 4. Save learned part mappings for any modified or confirmed OCR items (never save OCR typo codes)
        sup_name = po_data.get("supplier") or draft.get("supplier")
        if sup_name:
            for it in items:
                ocr_c = str(it.get("ocr_code") or "").strip()
                final_c = str(it.get("code") or "").strip()
                if ocr_c and final_c and not _is_ocr_typo_code(final_c):
                    _save_learned_mapping(
                        supplier_name=sup_name,
                        supplier_part_no=ocr_c,
                        erp_item_code=final_c,
                        description=it.get("name")
                    )

        return draft

    except HTTPException:
        raise
    except Exception as exc:
        import traceback
        print(f"Error approving draft PO: {exc}")
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=str(exc))

_IN_FLIGHT_PAYMENT_INVOICE_IDS: set[str] = set()


@router.post("/v2/supplier-invoices/{invoice_id}/make-payment")
async def make_payment(invoice_id: str, payload: dict, current_user: User = Depends(require_payment_role)):
    """
    Make a supplier payment in the ERP and update the invoice record.
    """
    from app.models import SupplierInvoice
    from sqlalchemy.exc import OperationalError, DBAPIError
    from uuid import UUID

    db = _load_db()
    record, idx = _find_record(db, invoice_id)
    if not record:
        raise HTTPException(status_code=404, detail="Invoice not found.")
    _assert_branch_access(record.get("branch"), current_user)

    inv_key = str(invoice_id)
    if inv_key in _IN_FLIGHT_PAYMENT_INVOICE_IDS:
        raise HTTPException(
            status_code=409,
            detail="Payment is already in progress for this invoice. Please wait and refresh.",
        )
    _IN_FLIGHT_PAYMENT_INVOICE_IDS.add(inv_key)
    try:
        # Non-blocking double-payment guard (never blocks asyncio event loop)
        pg_check = SessionLocal()
        try:
            try:
                inv_uuid = UUID(inv_key)
                inv_row = (
                    pg_check.query(SupplierInvoice)
                    .filter(SupplierInvoice.id == inv_uuid)
                    .with_for_update(nowait=True)
                    .first()
                )
            except ValueError:
                inv_row = None
            except (OperationalError, DBAPIError):
                raise HTTPException(
                    status_code=409,
                    detail="Payment is currently locked by another transaction for this invoice.",
                )
            if (
                (inv_row and (str(inv_row.status or "").strip().upper() in ("PAID", "COMPLETED") or inv_row.payment_id is not None))
                or str(record.get("status") or "").strip().upper() in ("PAID", "COMPLETED")
                or str(record.get("payment_status") or "").strip().upper() == "COMPLETED"
                or record.get("payment_id") is not None
            ):
                raise HTTPException(
                    status_code=409,
                    detail="This invoice has already been paid and cannot be paid again.",
                )
        finally:
            pg_check.close()

        pm_low = str(payload.get("payment_method", "")).strip().lower()
        cq = str(payload.get("cheque_number", "")).strip()
        if pm_low == "cheque":
            if not cq.isdigit() or len(cq) > 8:
                raise HTTPException(
                    status_code=422,
                    detail=f"Cheque number '{cq}' is invalid. The ERP requires a numeric cheque number (up to 8 digits)."
                )
        elif not cq or not cq.isdigit() or len(cq) > 8:
            payload["cheque_number"] = str(random.randint(100000, 999999))

        try:
            from app.services.erp_adapter import make_supplier_payment
            grn_data = record.get("grn_data") or {}
            target_sbu = grn_data.get("sbu") or resolve_write_sbu(record.get("branch"))
            payload["sbu"] = payload.get("sbu") or target_sbu

            # Enrich narrative and enforce system supplier invoice number
            ocr = record.get("ocr_data") or {}
            si_data = record.get("erp_supplier_invoice_data") or {}
            system_invoice_no = str(si_data.get("supplier_invoice_number") or ocr.get("invoice_number") or "").strip()
            paper_slip_no = str(ocr.get("invoice_number") or "").strip()
            if not payload.get("supplier_invoice_number") and system_invoice_no:
                payload["supplier_invoice_number"] = system_invoice_no
            slip_ref = f" (Slip: {paper_slip_no})" if paper_slip_no and paper_slip_no != system_invoice_no else ""
            base_narrative = (payload.get("narrative") or "Supplier Payment").strip()
            if system_invoice_no and system_invoice_no not in base_narrative:
                payload["narrative"] = f"SI: {system_invoice_no}{slip_ref} | {base_narrative}"[:100]
            else:
                payload["narrative"] = base_narrative[:100]

            # Always prefer the exact WebERP supplier name recorded at GRN/SI posting so WebERP matches the SI cleanly
            resolved_erp_sup = str(grn_data.get("erp_supplier_name") or "").strip()
            if resolved_erp_sup:
                payload["supplier_name"] = resolved_erp_sup
            elif not payload.get("supplier_name"):
                payload["supplier_name"] = str(
                    ocr.get("supplier")
                    or record.get("supplier_name")
                    or "Douglas and Sons"
                ).strip()
            if "bank_account" in payload and "bank_account_code" not in payload:
                payload["bank_account_code"] = payload["bank_account"]
            if "amount" in payload and "payment_amount" not in payload:
                payload["payment_amount"] = payload["amount"]

            erp_resp = await make_supplier_payment(payload)
        except DuplicateChequeError as e:
            raise HTTPException(status_code=409, detail=str(e))
        except ValueError as e:
            raise HTTPException(status_code=422, detail=str(e))
        except Exception as e:
            print("Failed to create ERP Supplier Payment:", e)
            raise HTTPException(status_code=400, detail=str(e))

        record["erp_payment_data"] = payload
        record["erp_payment_response"] = erp_resp
        record["payment_status"] = "COMPLETED"
        record["status"] = "COMPLETED"

        # Final pipeline guarantee: ensure permanent creation-time analytics are stored before settlement completes
        if not record.get("analytics_snapshot"):
            try:
                generated_snap = await _generate_and_store_invoice_analytics(
                    invoice_id,
                    record=record,
                    all_records=db,
                    stage="payment_guarantee",
                    persist=False,
                )
                if generated_snap:
                    record["analytics_snapshot"] = generated_snap
                    record["analytics_generated_at"] = generated_snap.get("generated_at")
            except Exception as snap_err:
                print(f"Warning: payment analytics guarantee failed for {invoice_id} (non-fatal): {snap_err}")

        db[idx] = record
        _save_single_record(record)

        return {"status": "success", "record": record}
    finally:
        _IN_FLIGHT_PAYMENT_INVOICE_IDS.discard(inv_key)

# ── Payment Meta endpoints ─────────────────────────────────────────────────────

@router.get("/v2/payment-meta")
async def get_payment_meta(current_user: User = Depends(require_payment_role)):
    """Return bank accounts and payment methods from the ERP for populating dropdowns."""
    meta = await get_bank_accounts()
    return meta


@router.get("/v2/payment-meta/supplier/{supplier_name}")
async def get_supplier_payment_details(supplier_name: str, current_user: User = Depends(require_payment_role)):
    """
    Fetch full supplier details from the ERP to pre-fill the payment form.
    Tries all SBUs (including legacy_old_spareparts and test_spareparts), normalizes whitespace,
    and prefers the record that has bank_details populated.
    """
    from app.services.erp_adapter import _normalize_erp_supplier_key
    branches = ["test_spareparts", "legacy_old_spareparts", "spareparts", "borella", "maradana", "panchikawaththa"]
    target_norm = re.sub(r"\s+", " ", supplier_name or "").strip().lower()
    target_key = _normalize_erp_supplier_key(supplier_name)
    fallback_match = None

    for branch in branches:
        suppliers = await fetch_suppliers_for_branch(branch)
        for s in suppliers:
            raw_s_name = str(s.get("name") or s.get("supplier_name") or "")
            s_name_norm = re.sub(r"\s+", " ", raw_s_name).strip().lower()
            s_key = _normalize_erp_supplier_key(raw_s_name)
            if s_name_norm == target_norm or (target_key and s_key == target_key):
                bank_details = s.get("bank_details") if isinstance(s.get("bank_details"), dict) else {}
                b_name = str(s.get("bank_name") or bank_details.get("bank_name") or "").strip()
                b_acc = str(
                    s.get("bank_account_number")
                    or s.get("bank_account")
                    or bank_details.get("account_number")
                    or bank_details.get("bank_account_number")
                    or ""
                ).strip()
                candidate = {
                    "name": supplier_name.strip() or s.get("name") or s.get("supplier_name") or supplier_name,
                    "address": str(s.get("address") or s.get("supplier_address") or "").strip(),
                    "contact_person": str(s.get("contact_person") or s.get("contact") or "").strip(),
                    "contact_number": str(s.get("contact_number") or s.get("phone") or "").strip(),
                    "email": str(s.get("email") or "").strip(),
                    "bank_name": b_name,
                    "bank_account_number": b_acc,
                    "sbu": s.get("source_sbu") or branch,
                }
                if b_name or b_acc:
                    return candidate
                if fallback_match is None:
                    fallback_match = candidate

    # Helper to find best matching local supplier with bank/contact info
    def _find_best_local_supplier(db_sess, target_name: str):
        from app.models import Supplier
        t_norm = re.sub(r"\s+", " ", target_name or "").strip().lower()
        # 1. Exact or ILIKE match
        sups = db_sess.query(Supplier).filter(Supplier.name.ilike(f"%{target_name.strip()}%")).all()
        for s in sups:
            if s.bank_name or s.bank_account_number:
                return s
        # 2. Normalized whitespace match
        all_sups = db_sess.query(Supplier).all()
        for s in all_sups:
            if re.sub(r"\s+", " ", s.name or "").strip().lower() == t_norm:
                if s.bank_name or s.bank_account_number:
                    return s
        # 3. Base name match ignoring PVT, LTD, etc.
        clean_target = re.sub(r"\(.*?\)|pvt|ltd|limited|\.|\,", " ", t_norm).strip()
        clean_target = re.sub(r"\s+", " ", clean_target)
        if clean_target:
            for s in all_sups:
                clean_s = re.sub(r"\(.*?\)|pvt|ltd|limited|\.|\,", " ", (s.name or "").lower()).strip()
                clean_s = re.sub(r"\s+", " ", clean_s)
                if clean_s and (clean_target == clean_s or clean_target in clean_s or clean_s in clean_target):
                    if s.bank_name or s.bank_account_number:
                        return s
        return sups[0] if sups else None

    if fallback_match:
        # Check local PostgreSQL DB for missing bank/contact fields
        db = SessionLocal()
        try:
            local_sup = _find_best_local_supplier(db, supplier_name)
            if local_sup:
                if not fallback_match.get("bank_name") and local_sup.bank_name:
                    fallback_match["bank_name"] = local_sup.bank_name
                if not fallback_match.get("bank_account_number") and local_sup.bank_account_number:
                    fallback_match["bank_account_number"] = local_sup.bank_account_number
                if not fallback_match.get("contact_person") and local_sup.contact_person:
                    fallback_match["contact_person"] = local_sup.contact_person
                if not fallback_match.get("contact_number") and (local_sup.phone or local_sup.contact_info):
                    fallback_match["contact_number"] = local_sup.phone or local_sup.contact_info
                if not fallback_match.get("email") and local_sup.email:
                    fallback_match["email"] = local_sup.email
                if not fallback_match.get("address") and local_sup.address:
                    fallback_match["address"] = local_sup.address
        finally:
            db.close()
        return fallback_match

    # Return template enriched with local PostgreSQL DB if not in ERP
    candidate = {
        "name": supplier_name,
        "address": "", "contact_person": "", "contact_number": "",
        "email": "", "bank_name": "", "bank_account_number": "", "sbu": ""
    }
    db = SessionLocal()
    try:
        local_sup = _find_best_local_supplier(db, supplier_name)
        if local_sup:
            candidate["bank_name"] = local_sup.bank_name or ""
            candidate["bank_account_number"] = local_sup.bank_account_number or ""
            candidate["contact_person"] = local_sup.contact_person or ""
            candidate["contact_number"] = local_sup.phone or local_sup.contact_info or ""
            candidate["email"] = local_sup.email or ""
            candidate["address"] = local_sup.address or ""
    finally:
        db.close()
    return candidate


# ── Bulk Payment ───────────────────────────────────────────────────────────────

class SupplierDetailsSchema(BaseModel):
    contact_person: str = ""
    contact_number: str = ""
    email: str = ""
    bank_name: str = ""
    bank_account_number: str = ""

class BulkPaymentRequest(BaseModel):
    invoice_ids: list[str]
    payment_method: str
    bank_account_code: int
    cheque_number: str = ""
    invoice_cheque_numbers: dict[str, str] = {}
    narrative: str
    amount: float
    date: str = ""
    supplier_id: str | None = None
    supplier_name: str
    supplier_address: str
    supplier_details: SupplierDetailsSchema


@router.post("/v2/supplier-invoices/bulk-payment")
async def bulk_make_payment(payload: BulkPaymentRequest, current_user: User = Depends(require_payment_role)):
    """
    Process supplier (creditor) payment — one WebERP `make_supplier_payment` call per selected invoice,
    each with its own PO, GRN, supplier invoice number, and exact real cheque number.

    GL Payment (`action=create_gl_payment`) is intentionally BLOCKED for supplier invoice settlements:
      - Prevents duplicate bank/GL ledger postings in WebERP.
      - Ensures the real user-entered cheque number is posted directly onto the WebERP Creditor Payment
        instead of colliding in `banktrans` and falling back to a random dummy value.
      - Supports all 4 payment methods: Cash, Cheque, Credit Card, Letter of Credit.
      - For multi-invoice Cheque payments, supports distinct per-invoice cheque numbers via
        `invoice_cheque_numbers` (validated before any ERP call).
    """
    from app.models import SupplierPayment, SupplierInvoice
    from app.services.erp_adapter import (
        make_supplier_payment,
        resolve_write_sbu,
    )
    from uuid import UUID
    from datetime import date as date_type

    is_cheque_method = payload.payment_method.strip().lower() == "cheque"

    # ── Validate all required supplier fields ─────────────────────────────────
    sd = payload.supplier_details
    missing = []
    if not payload.supplier_name.strip(): missing.append("supplier_name")
    if not payload.supplier_address.strip(): missing.append("supplier_address")
    if not sd.contact_person.strip(): missing.append("contact_person")
    if not sd.contact_number.strip(): missing.append("contact_number")
    if not sd.email.strip(): missing.append("email")
    if not sd.bank_name.strip(): missing.append("bank_name")
    if not sd.bank_account_number.strip(): missing.append("bank_account_number")
    if not payload.narrative.strip(): missing.append("narrative")
    if missing:
        raise HTTPException(
            status_code=422,
            detail=f"The following required payment fields are missing: {', '.join(missing)}"
        )

    payment_date = payload.date or _colombo_today_str()

    # Deduplicate invoice_ids while preserving request order
    unique_uuids: list[UUID] = []
    seen_uuids: set[UUID] = set()
    for inv_id in payload.invoice_ids:
        try:
            inv_uuid = UUID(str(inv_id))
        except ValueError:
            continue
        if inv_uuid not in seen_uuids:
            seen_uuids.add(inv_uuid)
            unique_uuids.append(inv_uuid)

    if not unique_uuids:
        raise HTTPException(status_code=404, detail="No valid invoices found for payment.")

    # Layer 1: Event-loop-safe in-flight guard (rejects concurrent double-click instantaneously without blocking asyncio)
    lock_keys = [str(u) for u in unique_uuids]
    already_in_flight = [k for k in lock_keys if k in _IN_FLIGHT_PAYMENT_INVOICE_IDS]
    if already_in_flight:
        raise HTTPException(
            status_code=409,
            detail="Payment is already in progress for one or more selected invoices. Please wait for the first submission to finish.",
        )
    for k in lock_keys:
        _IN_FLIGHT_PAYMENT_INVOICE_IDS.add(k)

    db_session = SessionLocal()
    try:
        from sqlalchemy.exc import OperationalError, DBAPIError

        # Layer 2: Multi-worker non-blocking PostgreSQL row-level lock (FOR UPDATE NOWAIT never freezes event loop)
        try:
            locked_rows = (
                db_session.query(SupplierInvoice)
                .filter(SupplierInvoice.id.in_(unique_uuids))
                .order_by(SupplierInvoice.id.asc())
                .with_for_update(nowait=True)
                .all()
            )
        except (OperationalError, DBAPIError):
            db_session.rollback()
            raise HTTPException(
                status_code=409,
                detail="Payment is already being processed for one or more selected invoices by another session.",
            )
        locked_by_id = {row.id: row for row in locked_rows}
        invoices_to_pay = [locked_by_id[u] for u in unique_uuids if u in locked_by_id]

        if not invoices_to_pay:
            raise HTTPException(status_code=404, detail="No valid invoices found for payment.")

        # Strict pre-ERP double-payment & eligibility guard (prevents duplicate ERP creditor postings & FK orphaning)
        already_paid_labels: list[str] = []
        ineligible_labels: list[str] = []
        for inv in invoices_to_pay:
            _assert_branch_access(getattr(inv, "branch", None), current_user)
            si_d = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
            inv_label = str(si_d.get("supplier_invoice_number") or inv.invoice_no or inv.id)
            if str(inv.status or "").strip().upper() in ("PAID", "COMPLETED") or inv.payment_id is not None:
                already_paid_labels.append(inv_label)
            elif (
                str(inv.approval_status or "").strip().upper() != "APPROVED"
                or str(inv.adjustment_status or "").strip().upper() != "SENT"
            ):
                ineligible_labels.append(inv_label)

        if already_paid_labels:
            db_session.rollback()
            raise HTTPException(
                status_code=409,
                detail=f"Invoice(s) already paid and cannot be paid again: {', '.join(already_paid_labels)}.",
            )
        if ineligible_labels:
            db_session.rollback()
            raise HTTPException(
                status_code=400,
                detail=f"Invoice(s) must be approved and synced to ERP before payment: {', '.join(ineligible_labels)}.",
            )

        # ── Pre-validate cheque / voucher numbers BEFORE making any ERP calls ──
        per_invoice_cheque: dict[str, str] = {}
        raw_inv_cheques = payload.invoice_cheque_numbers or {}

        if is_cheque_method:
            seen_cheques: set[str] = set()
            dup_cheques: list[str] = []

            if len(invoices_to_pay) == 1:
                only_id = str(invoices_to_pay[0].id)
                cq = str(raw_inv_cheques.get(only_id) or payload.cheque_number or "").strip()
                if not cq:
                    raise HTTPException(
                        status_code=422,
                        detail="Cheque number is required for Cheque payments."
                    )
                if not cq.isdigit() or len(cq) > 8:
                    raise HTTPException(
                        status_code=422,
                        detail=f"Cheque number '{cq}' is invalid. WebERP requires a purely numeric cheque number (1-8 digits)."
                    )
                per_invoice_cheque[only_id] = cq
            else:
                for inv in invoices_to_pay:
                    inv_id_str = str(inv.id)
                    cq = str(raw_inv_cheques.get(inv_id_str) or "").strip()
                    if not cq:
                        raise HTTPException(
                            status_code=422,
                            detail=(
                                "Multi-invoice Cheque payments require a distinct numeric cheque number (1-8 digits) "
                                "for each selected invoice because WebERP enforces unique cheque numbers per invoice payment."
                            ),
                        )
                    if not cq.isdigit() or len(cq) > 8:
                        raise HTTPException(
                            status_code=422,
                            detail=f"Cheque number '{cq}' is invalid. WebERP requires a purely numeric cheque number (1-8 digits)."
                        )
                    if cq in seen_cheques:
                        dup_cheques.append(cq)
                    seen_cheques.add(cq)
                    per_invoice_cheque[inv_id_str] = cq

                if dup_cheques:
                    unique_dups = ", ".join(dict.fromkeys(dup_cheques))
                    raise HTTPException(
                        status_code=422,
                        detail=(
                            f"Duplicate cheque number(s) in batch ({unique_dups}). "
                            "Each selected invoice must have its own unique cheque number."
                        ),
                    )
        else:
            # Non-cheque methods (Cash, Credit Card, Letter of Credit):
            # Assign distinct numeric voucher references per invoice so batches never collide in banktrans
            base_digits = re.sub(r"\D", "", str(payload.cheque_number or ""))[:8]
            base_num = int(base_digits) if base_digits else random.randint(100000, 999900)
            for idx_i, inv in enumerate(invoices_to_pay):
                inv_id_str = str(inv.id)
                explicit_ref = re.sub(r"\D", "", str(raw_inv_cheques.get(inv_id_str) or ""))[:8]
                if explicit_ref:
                    per_invoice_cheque[inv_id_str] = explicit_ref
                else:
                    seq_ref = str((base_num + idx_i) % 100000000)
                    per_invoice_cheque[inv_id_str] = seq_ref

        first_grn = (invoices_to_pay[0].grn_data or {}) if invoices_to_pay else {}
        batch_sbu = first_grn.get("sbu") or resolve_write_sbu(getattr(invoices_to_pay[0], "branch", None))

        # NOTE: Companion GL Payment (`create_gl_payment_in_erp`) is intentionally NOT called here.
        # Creditor settlements post strictly via `make_supplier_payment` with the exact real cheque number.

        # ── Per-invoice ERP Creditor Payment loop ─────────────────────────────
        paid_ids: list[str] = []
        failed_ids: list[dict] = []
        duplicate_cheque_errors: list[str] = []
        erp_references: list[str] = []
        accepted_cheque_map: dict[str, str] = {}
        accepted_cheques_ordered: list[str] = []
        target_sbu = batch_sbu

        for inv in invoices_to_pay:
            inv_id_str = str(inv.id)
            ocr = inv.ocr_data or {}
            grn = inv.grn_data or {}
            inv_amount = float(ocr.get("grand_total") or 0)
            inv_cheque_no = per_invoice_cheque[inv_id_str]

            si_data = inv.erp_supplier_invoice_data or {}
            system_invoice_no = str(si_data.get("supplier_invoice_number") or ocr.get("invoice_number") or "")
            target_sbu = (grn.get("sbu")) or resolve_write_sbu(getattr(inv, "branch", None))
            effective_po_no = str(grn.get("po_number") or si_data.get("po_number") or ocr.get("po_number") or "")
            effective_sup_name = str(grn.get("erp_supplier_name") or payload.supplier_name or ocr.get("supplier") or "")

            paper_slip_no = str(ocr.get("invoice_number") or "").strip()
            slip_ref = f" (Slip: {paper_slip_no})" if paper_slip_no and paper_slip_no != system_invoice_no else ""
            base_narrative = (payload.narrative or "").strip()
            if system_invoice_no and system_invoice_no not in base_narrative:
                enriched_narrative = f"SI: {system_invoice_no}{slip_ref} | {base_narrative}"[:100]
            else:
                enriched_narrative = base_narrative[:100]

            erp_payload = {
                "supplier_id": getattr(inv, "erp_supplier_id", None) or payload.supplier_id,
                "supplier_name": effective_sup_name,
                "supplier_address": payload.supplier_address,
                "supplier_details": {
                    "contact_person": sd.contact_person,
                    "contact_number": sd.contact_number,
                    "email": sd.email,
                    "bank_name": sd.bank_name,
                    "bank_account_number": sd.bank_account_number,
                },
                "po_number": effective_po_no,
                "grn_number": str(grn.get("grn_number") or ""),
                "supplier_invoice_number": system_invoice_no,
                "date": payment_date,
                "amount": inv_amount,
                "payment_method": payload.payment_method,
                "bank_account_code": payload.bank_account_code,
                "cheque_number": inv_cheque_no,
                "narrative": enriched_narrative,
                "sbu": target_sbu,
            }

            try:
                erp_resp = await make_supplier_payment(erp_payload, sbu=target_sbu)
                paid_ids.append(inv_id_str)
                ref = str(
                    erp_resp.get("payment_reference")
                    or erp_resp.get("payment_number")
                    or erp_resp.get("transaction_id")
                    or "ERP_SUCCESS"
                ).strip()
                erp_references.append(ref)
                used_cq = str(erp_resp.get("cheque_number_used") or inv_cheque_no).strip()
                accepted_cheque_map[inv_id_str] = used_cq
                if used_cq not in accepted_cheques_ordered:
                    accepted_cheques_ordered.append(used_cq)
                erp_resp["payment_reference_resolved"] = ref
                erp_resp["payment_mode"] = "CREDITOR_ONLY"
                inv.erp_payment_data = erp_resp
            except DuplicateChequeError as dup_err:
                print(f"ERP duplicate cheque rejected for invoice {inv.id}: {dup_err}")
                duplicate_cheque_errors.append(str(dup_err))
                failed_ids.append({"id": inv_id_str, "invoice_no": system_invoice_no, "error": str(dup_err)})
            except Exception as e:
                print(f"ERP payment failed for invoice {inv.id}: {e}")
                failed_ids.append({"id": inv_id_str, "invoice_no": system_invoice_no, "error": str(e)})

        if not paid_ids:
            if duplicate_cheque_errors:
                raise HTTPException(status_code=409, detail=duplicate_cheque_errors[0])
            raise HTTPException(status_code=500, detail=f"All ERP payments failed: {failed_ids}")

        # ── Create a single DB payment record for all successfully paid invoices ──
        def safe_uuid(val):
            if not val: return None
            try:
                return UUID(str(val))
            except ValueError:
                return None

        combined_cheque_str = ", ".join(accepted_cheques_ordered)[:100]
        combined_ref_str = ", ".join(dict.fromkeys(erp_references))[:100] if erp_references else "ERP_SUCCESS"
        paid_total_amount = sum(
            float((inv.ocr_data or {}).get("grand_total") or 0)
            for inv in invoices_to_pay
            if str(inv.id) in paid_ids
        )
        effective_total = float(payload.amount) if not failed_ids else round(paid_total_amount, 2)

        payment_record = SupplierPayment(
            supplier_id=safe_uuid(payload.supplier_id),
            payment_method=payload.payment_method,
            bank_account_code=payload.bank_account_code,
            cheque_number=combined_cheque_str,
            narrative=payload.narrative,
            total_amount=effective_total,
            erp_reference=combined_ref_str,
        )
        db_session.add(payment_record)
        db_session.flush()

        for inv in invoices_to_pay:
            if str(inv.id) in paid_ids:
                inv.status = "COMPLETED"
                inv.payment_id = payment_record.id

        # Upsert supplier bank and contact details into local DB so they are remembered forever
        try:
            from app.models import Supplier
            local_sup = db_session.query(Supplier).filter(Supplier.name.ilike(payload.supplier_name.strip())).first()
            if not local_sup:
                local_sup = Supplier(name=payload.supplier_name.strip())
                db_session.add(local_sup)
            if payload.supplier_address.strip():
                local_sup.address = payload.supplier_address.strip()
            if sd.contact_person.strip():
                local_sup.contact_person = sd.contact_person.strip()
            if sd.contact_number.strip():
                local_sup.phone = sd.contact_number.strip()
            if sd.email.strip():
                local_sup.email = sd.email.strip()
            if sd.bank_name.strip():
                local_sup.bank_name = sd.bank_name.strip()
            if sd.bank_account_number.strip():
                local_sup.bank_account_number = sd.bank_account_number.strip()
        except Exception as upsert_err:
            print(f"Warning: could not upsert supplier details in DB: {upsert_err}")

        db_session.commit()

        # ── Update JSON cache & guarantee permanent analytics snapshot for every paid invoice ──
        json_db = _load_db()
        for inv_id in paid_ids:
            record, idx = _find_record(json_db, inv_id)
            if record:
                record["payment_status"] = "COMPLETED"
                record["payment_reference"] = combined_ref_str
                if not record.get("analytics_snapshot"):
                    try:
                        generated_snap = await _generate_and_store_invoice_analytics(
                            inv_id,
                            record=record,
                            all_records=json_db,
                            stage="payment_guarantee",
                            persist=False,
                        )
                        if generated_snap:
                            record["analytics_snapshot"] = generated_snap
                            record["analytics_generated_at"] = generated_snap.get("generated_at")
                    except Exception as snap_err:
                        print(f"Warning: bulk-payment analytics guarantee failed for {inv_id} (non-fatal): {snap_err}")
                _save_single_record(record, db=db_session)

        return {
            "status": "success" if not failed_ids else "partial",
            "paid_count": len(paid_ids),
            "failed_count": len(failed_ids),
            "failed": failed_ids,
            "payment_id": str(payment_record.id),
            "payment_reference": payment_record.erp_reference,
            "gl_payment_number": None,
            "has_gl_documents": False,
            "has_cheque_documents": is_cheque_method,
            "payment_mode": "CREDITOR_ONLY",
            "cheque_number": payment_record.cheque_number,
            "invoice_cheque_numbers": accepted_cheque_map,
            "payment_method": payload.payment_method,
            "total_amount": float(effective_total),
            "supplier_name": payload.supplier_name,
            "sbu": target_sbu,
        }
    finally:
        db_session.close()
        for k in lock_keys:
            _IN_FLIGHT_PAYMENT_INVOICE_IDS.discard(k)

# ── Payment History ──────────────────────────────────────────────────────────

@router.get("/v2/supplier-payments/history")
async def list_payment_history(current_user: User = Depends(require_payment_role)):
    """Fetch completed payments and the invoices that were paid."""
    db = SessionLocal()
    try:
        from app.models import SupplierPayment, SupplierInvoice, Supplier
        from sqlalchemy.orm import joinedload

        # Fetch payments, joining the invoices
        query = db.query(SupplierPayment).options(joinedload(SupplierPayment.invoices)).order_by(SupplierPayment.created_at.desc())
        
        # If not admin, you could filter by branch if SupplierPayment had a branch.
        # But we can filter based on the user's branch if needed.
        # For now, let's return all, or filter by user branch if implemented.
        payments = query.all()
        
        result = []
        for p in payments:
            invoice_refs = []
            supplier_name = "Unknown Supplier"
            if p.supplier_id:
                sup = db.query(Supplier).filter(Supplier.id == p.supplier_id).first()
                if sup:
                    supplier_name = sup.name
            
            # Since supplier_id might be None (due to safe_uuid fallback),
            # we try to get the supplier name from the first invoice if needed.
            for inv in p.invoices:
                if supplier_name == "Unknown Supplier":
                    # Attempt to fetch from erp_supplier_name or OCR data if available
                    if inv.ocr_data and isinstance(inv.ocr_data, dict):
                        supplier_name = inv.ocr_data.get("supplier", inv.erp_supplier_id or "Unknown Supplier")
                    elif inv.erp_supplier_id:
                        supplier_name = inv.erp_supplier_id
                         
                si_dict = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
                ocr_dict = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
                grn_dict = inv.grn_data if isinstance(inv.grn_data, dict) else {}
                resolved_inv_no = (
                    si_dict.get("supplier_invoice_number")
                    or (inv.invoice_no if inv.invoice_no and not str(inv.invoice_no).startswith("INV-") else None)
                    or ocr_dict.get("invoice_number")
                    or inv.invoice_no
                )
                resolved_po_no = (
                    inv.po_number
                    or si_dict.get("po_number")
                    or ocr_dict.get("po_number")
                    or grn_dict.get("po_number")
                )

                invoice_refs.append({
                    "id": str(inv.id),
                    "invoice_no": resolved_inv_no,
                    "po_number": resolved_po_no
                })

            explicit_gl_no = _extract_explicit_gl_number(p)
            is_cheque_pay = str(p.payment_method or "").strip().lower() == "cheque"

            result.append({
                "id": str(p.id),
                "supplier_name": supplier_name,
                "payment_method": p.payment_method,
                "bank_account_code": p.bank_account_code,
                "cheque_number": p.cheque_number,
                "narrative": p.narrative,
                "total_amount": float(p.total_amount) if p.total_amount else 0.0,
                "erp_reference": p.erp_reference,
                "has_gl_documents": bool(explicit_gl_no),
                "has_cheque_documents": bool(is_cheque_pay or explicit_gl_no),
                "payment_mode": "GL_AND_CREDITOR" if explicit_gl_no else "CREDITOR_ONLY",
                "created_at": p.created_at.isoformat() if p.created_at else None,
                "invoices": invoice_refs,
                "branch": p.invoices[0].branch if p.invoices and hasattr(p.invoices[0], "branch") else None,
            })
            
        return result
    finally:
        db.close()


# ── Payment Documents & Post-Payment ERP Audit Endpoints ───────────────────────

def _resolve_payment_sbu(p) -> str:
    """Helper to determine target ERP SBU for a payment record."""
    if p.invoices:
        first_inv = p.invoices[0]
        epd = getattr(first_inv, "erp_payment_data", None)
        if isinstance(epd, dict) and epd.get("effective_sbu"):
            return str(epd["effective_sbu"])
        if first_inv.grn_data and isinstance(first_inv.grn_data, dict):
            sbu = first_inv.grn_data.get("sbu")
            if sbu: return sbu
        branch = getattr(first_inv, "branch", None)
        if branch:
            return resolve_write_sbu(branch)
    return resolve_write_sbu()


def _extract_explicit_gl_number(p) -> Optional[str]:
    """
    Synchronously extract an EXPLICIT legacy GL payment number (only when a `GL<num>` tag exists
    in `erp_reference` or `gl_payment_number` is stored in linked invoice `erp_payment_data`).
    Never extracts bare digits from creditor references like `PAY000614` to prevent cross-matching
    unrelated WebERP GL Payments.
    """
    ref = str(getattr(p, "erp_reference", None) or "").strip()
    gl_match = re.search(r'GL#?(\d+)', ref, re.I)
    if gl_match:
        return gl_match.group(1).lstrip('0') or '0'

    for inv in (getattr(p, "invoices", None) or []):
        epd = getattr(inv, "erp_payment_data", None)
        if isinstance(epd, dict) and epd.get("gl_payment_number"):
            cand = str(epd["gl_payment_number"]).strip().lstrip('0') or '0'
            if cand.isdigit():
                return cand
    return None


async def _resolve_gl_payment_number(p, sbu: str) -> Optional[str]:
    """
    Verify an explicit legacy GL payment number against WebERP.
    Returns None for all Creditor-Only payments (no GL Payment exists).
    """
    cand_gl = _extract_explicit_gl_number(p)
    if not cand_gl:
        return None
    res = await fetch_gl_payment(gl_payment_number=cand_gl, sbu=sbu)
    if res and res.get("status") == "success":
        return str(res.get("gl_payment_number") or cand_gl)
    return None


def _resolve_payment_supplier_name(p, db_sess=None) -> str:
    """Resolve supplier / payee display name from DB Supplier, ERP payment data, or linked invoice OCR."""
    if db_sess is not None and getattr(p, "supplier_id", None):
        from app.models import Supplier
        sup = db_sess.query(Supplier).filter(Supplier.id == p.supplier_id).first()
        if sup and sup.name:
            return sup.name
    for inv in (getattr(p, "invoices", None) or []):
        epd = getattr(inv, "erp_payment_data", None)
        if isinstance(epd, dict) and epd.get("resolved_supplier_name"):
            return str(epd["resolved_supplier_name"]).strip()
        grn = getattr(inv, "grn_data", None)
        if isinstance(grn, dict) and grn.get("erp_supplier_name"):
            return str(grn["erp_supplier_name"]).strip()
        ocr = getattr(inv, "ocr_data", None)
        if isinstance(ocr, dict) and ocr.get("supplier"):
            return str(ocr["supplier"]).strip()
    return "Supplier"


def _build_cheque_entries_for_payment(p, supplier_name: str) -> list[dict]:
    """
    Build per-cheque leaf entries for local ReportLab cheque printing.
    - Single invoice / single cheque: 1 entry using p.total_amount and p.cheque_number.
    - Multi-invoice batch with distinct per-invoice cheques: 1 entry per invoice/cheque so each
      physical cheque leaf prints with its exact per-invoice amount.
    """
    default_date = p.created_at.strftime("%Y-%m-%d") if getattr(p, "created_at", None) else datetime.now().strftime("%Y-%m-%d")
    invs = list(getattr(p, "invoices", None) or [])

    if len(invs) > 1:
        distinct_entries = []
        seen_cqs: set[str] = set()
        for inv in invs:
            raw_epd = getattr(inv, "erp_payment_data", None)
            epd = raw_epd if isinstance(raw_epd, dict) else {}
            ocr = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
            inv_cq = str(epd.get("cheque_number_used") or "").strip()
            inv_amt = float(epd.get("amount_posted") or inv.grand_total or ocr.get("grand_total") or 0.0)
            inv_date = str(epd.get("payment_date") or default_date)
            if inv_cq:
                seen_cqs.add(inv_cq)
            distinct_entries.append({
                "payee": supplier_name,
                "amount": inv_amt,
                "date_str": inv_date,
                "cheque_number": inv_cq or str(p.cheque_number or ""),
            })
        if len(seen_cqs) > 1:
            return distinct_entries

    raw_first_epd = getattr(invs[0], "erp_payment_data", None) if invs else None
    first_epd = raw_first_epd if isinstance(raw_first_epd, dict) else {}
    pay_date = str(first_epd.get("payment_date") or default_date)
    return [{
        "payee": supplier_name,
        "amount": float(p.total_amount or 0.0),
        "date_str": pay_date,
        "cheque_number": str(p.cheque_number or ""),
    }]


def _build_fallback_payment_voucher_pdf(p, sbu: str, gl_num: Optional[str] = None, db_sess=None) -> bytes:
    """
    Generate an audit-ready ReportLab Creditor Payment Voucher / Remittance Advice PDF
    with real cheque number, creditor ERP reference, amount in words & figures, and settled invoices.
    """
    supplier_name = _resolve_payment_supplier_name(p, db_sess=db_sess)
    date_str = p.created_at.strftime("%d/%m/%Y") if getattr(p, "created_at", None) else datetime.now().strftime("%d/%m/%Y")

    inv_rows = []
    for inv in (getattr(p, "invoices", None) or []):
        si_dict = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
        ocr_dict = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
        grn_dict = inv.grn_data if isinstance(inv.grn_data, dict) else {}
        raw_epd = getattr(inv, "erp_payment_data", None)
        epd = raw_epd if isinstance(raw_epd, dict) else {}

        resolved_inv_no = (
            si_dict.get("supplier_invoice_number")
            or (inv.invoice_no if inv.invoice_no and not str(inv.invoice_no).startswith("INV-") else None)
            or ocr_dict.get("invoice_number")
            or inv.invoice_no
            or "—"
        )
        resolved_po_no = (
            inv.po_number
            or si_dict.get("po_number")
            or ocr_dict.get("po_number")
            or grn_dict.get("po_number")
            or "—"
        )
        inv_amt = float(epd.get("amount_posted") or inv.grand_total or ocr_dict.get("grand_total") or 0.0)
        inv_cq = str(epd.get("cheque_number_used") or p.cheque_number or "—")
        inv_erp_ref = str(
            epd.get("payment_reference_resolved")
            or epd.get("payment_reference")
            or epd.get("payment_number")
            or p.erp_reference
            or "SYNCED"
        )
        inv_rows.append({
            "invoice_no": resolved_inv_no,
            "po_number": resolved_po_no,
            "cheque_number": inv_cq,
            "erp_ref": inv_erp_ref,
            "amount": inv_amt,
        })

    return build_creditor_payment_voucher_pdf(
        supplier_name=supplier_name,
        sbu=sbu,
        payment_method=str(p.payment_method or "Payment"),
        bank_account_code=p.bank_account_code,
        cheque_number=str(p.cheque_number or "—"),
        erp_reference=str(p.erp_reference or gl_num or "SYNCED"),
        narrative=str(p.narrative or "Supplier Payment"),
        total_amount=float(p.total_amount or 0.0),
        date_str=date_str,
        invoices=inv_rows,
    )


@router.get("/v2/supplier-payments/{payment_id}/documents")
async def get_payment_documents(payment_id: str, current_user: User = Depends(get_payment_document_user)):
    """
    Fetch metadata for all printable PDFs available for a payment:
    - Legacy GL-backed payments: returns WebERP stored cheque_with_date, cheque_without_date, payment_voucher.
    - New Creditor-Only Cheque payments: returns locally calibrated pre-aligned cheque_with_date,
      cheque_without_date, and enhanced Creditor Payment Voucher PDF (zero GL payment calls).
    - Non-Cheque payments (Cash, Credit Card, Letter of Credit): returns Creditor Payment Voucher PDF.
    """
    db = SessionLocal()
    try:
        from app.models import SupplierPayment
        from sqlalchemy.orm import joinedload
        from uuid import UUID

        try:
            p_uuid = UUID(payment_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid payment ID format.")

        p = db.query(SupplierPayment).options(joinedload(SupplierPayment.invoices)).filter(SupplierPayment.id == p_uuid).first()
        if not p:
            raise HTTPException(status_code=404, detail="Payment record not found.")

        sbu = _resolve_payment_sbu(p)
        gl_num = await _resolve_gl_payment_number(p, sbu)
        is_cheque_pay = str(p.payment_method or "").strip().lower() == "cheque"

        docs_resp = await fetch_gl_payment_documents(gl_num, sbu=sbu) if gl_num else None
        doc_items = []
        if docs_resp and docs_resp.get("status") == "success" and docs_resp.get("documents"):
            for d in docs_resp.get("documents", []):
                d_name = d.get("name")
                title = "Printable Cheque (With Date)" if d_name == "cheque_with_date" else (
                    "Printable Cheque (Without Date)" if d_name == "cheque_without_date" else "Payment Voucher PDF"
                )
                desc = "Pre-aligned printable cheque leaf with date" if d_name == "cheque_with_date" else (
                    "Cheque leaf leaving century digits blank for pre-printed 20__ leaves" if d_name == "cheque_without_date" else "Official webERP payment counterfoil voucher"
                )
                doc_items.append({
                    "name": d_name,
                    "title": title,
                    "filename": d.get("filename", f"{d_name}.pdf"),
                    "description": desc,
                    "content_type": d.get("content_type", "application/pdf"),
                    "view_url": f"/api/v2/supplier-payments/{payment_id}/document/{d_name}",
                    "download_url": f"/api/v2/supplier-payments/{payment_id}/document/{d_name}?download=1",
                    "has_content": bool(d.get("content_base64"))
                })
        else:
            ref_slug = re.sub(r"[^A-Za-z0-9_-]", "", str(p.cheque_number or str(p.id)[:8]))[:20] or str(p.id)[:8]
            if is_cheque_pay:
                doc_items.append({
                    "name": "cheque_with_date",
                    "title": "Printable Cheque (With Date)",
                    "filename": f"cheque-with-date-{ref_slug}.pdf",
                    "description": "Pre-aligned printable cheque leaf with full date (calibrated to KTH cheque format)",
                    "content_type": "application/pdf",
                    "view_url": f"/api/v2/supplier-payments/{payment_id}/document/cheque_with_date",
                    "download_url": f"/api/v2/supplier-payments/{payment_id}/document/cheque_with_date?download=1",
                    "has_content": True,
                })
                doc_items.append({
                    "name": "cheque_without_date",
                    "title": "Printable Cheque (Without Date)",
                    "filename": f"cheque-without-date-{ref_slug}.pdf",
                    "description": "Pre-aligned cheque leaf formatted for pre-printed '20__' date leaves",
                    "content_type": "application/pdf",
                    "view_url": f"/api/v2/supplier-payments/{payment_id}/document/cheque_without_date",
                    "download_url": f"/api/v2/supplier-payments/{payment_id}/document/cheque_without_date?download=1",
                    "has_content": True,
                })

            doc_items.append({
                "name": "payment_voucher",
                "title": "Creditor Payment Voucher PDF",
                "filename": f"payment-voucher-{ref_slug}.pdf",
                "description": f"Creditor remittance advice & payment voucher ({p.payment_method or 'Payment'})",
                "content_type": "application/pdf",
                "view_url": f"/api/v2/supplier-payments/{payment_id}/document/payment_voucher",
                "download_url": f"/api/v2/supplier-payments/{payment_id}/document/payment_voucher?download=1",
                "has_content": True,
            })

        return {
            "status": "success",
            "payment_id": payment_id,
            "gl_payment_number": gl_num,
            "payment_mode": "GL_AND_CREDITOR" if gl_num else "CREDITOR_ONLY",
            "has_cheque_documents": bool(is_cheque_pay or gl_num),
            "payment_method": p.payment_method,
            "cheque_number": p.cheque_number,
            "sbu": sbu,
            "documents": doc_items,
        }
    finally:
        db.close()


@router.get("/v2/supplier-payments/{payment_id}/document/{doc_name}")
async def stream_payment_document(
    payment_id: str,
    doc_name: str,
    download: bool = False,
    token: Optional[str] = Query(None),
    current_user: User = Depends(get_payment_document_user)
):
    """
    Stream the raw binary PDF for inline viewing/printing or direct attachment download.
    Allowed doc_name: 'cheque_with_date', 'cheque_without_date', 'payment_voucher'.
    """
    if doc_name not in ("cheque_with_date", "cheque_without_date", "payment_voucher"):
        raise HTTPException(status_code=400, detail=f"Unsupported document type '{doc_name}'.")

    db = SessionLocal()
    try:
        from app.models import SupplierPayment
        from sqlalchemy.orm import joinedload
        from uuid import UUID

        try:
            p_uuid = UUID(payment_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid payment ID format.")

        p = db.query(SupplierPayment).options(joinedload(SupplierPayment.invoices)).filter(SupplierPayment.id == p_uuid).first()
        if not p:
            raise HTTPException(status_code=404, detail="Payment record not found.")

        sbu = _resolve_payment_sbu(p)
        gl_num = await _resolve_gl_payment_number(p, sbu)
        is_cheque_pay = str(p.payment_method or "").strip().lower() == "cheque"
        docs_resp = await fetch_gl_payment_documents(gl_num, sbu=sbu) if gl_num else None

        pdf_bytes = None
        ref_slug = re.sub(r"[^A-Za-z0-9_-]", "", str(p.cheque_number or gl_num or str(p.id)[:8]))[:20] or str(p.id)[:8]
        filename = f"{doc_name}-{ref_slug}.pdf"

        if docs_resp and docs_resp.get("status") == "success":
            target_doc = next((d for d in docs_resp.get("documents", []) if d.get("name") == doc_name), None)
            if target_doc and target_doc.get("content_base64"):
                pdf_bytes = base64.b64decode(target_doc["content_base64"])
                filename = target_doc.get("filename", filename)

        if pdf_bytes is None:
            if doc_name == "payment_voucher":
                pdf_bytes = _build_fallback_payment_voucher_pdf(p, sbu, gl_num, db_sess=db)
            elif doc_name in ("cheque_with_date", "cheque_without_date") and is_cheque_pay:
                supplier_name = _resolve_payment_supplier_name(p, db_sess=db)
                entries = _build_cheque_entries_for_payment(p, supplier_name)
                pdf_bytes = build_local_cheque_pdf(entries, with_date=(doc_name == "cheque_with_date"))

        if pdf_bytes is None:
            raise HTTPException(status_code=404, detail=f"Document '{doc_name}' not available for this payment.")

        disposition = "attachment" if download else "inline"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'{disposition}; filename="{filename}"',
                "Cache-Control": "private, max-age=3600"
            }
        )
    finally:
        db.close()


@router.get("/v2/supplier-payments/{payment_id}/erp-audit")
async def get_payment_erp_audit(payment_id: str, current_user: User = Depends(require_payment_role)):
    """
    Live ERP Audit endpoint:
      - For Creditor-Only payments: returns verified Creditor Account Settlement details
        (real ERP cheque number, ERP payment reference, SBU, bank account) + live WebERP
        supplier invoice verification (`get_supplier_invoice`). Never cross-matches unrelated GL IDs.
      - For legacy GL-backed payments (explicit GL<num>): also queries live `get_gl_payment` lines.
    """
    db = SessionLocal()
    try:
        from app.models import SupplierPayment
        from sqlalchemy.orm import joinedload
        from uuid import UUID

        try:
            p_uuid = UUID(payment_id)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid payment ID format.")

        p = db.query(SupplierPayment).options(joinedload(SupplierPayment.invoices)).filter(SupplierPayment.id == p_uuid).first()
        if not p:
            raise HTTPException(status_code=404, detail="Payment record not found.")

        sbu = _resolve_payment_sbu(p)
        supplier_name = _resolve_payment_supplier_name(p, db_sess=db)
        is_cheque_pay = str(p.payment_method or "").strip().lower() == "cheque"

        # Strictly resolve explicit legacy GL payment numbers only — never guess from PAY... digits
        gl_num = await _resolve_gl_payment_number(p, sbu)
        gl_pay_data = await fetch_gl_payment(gl_payment_number=gl_num, sbu=sbu) if gl_num else None

        invoices_audit = []
        creditor_cheques: list[str] = []
        creditor_pay_date = p.created_at.strftime("%Y-%m-%d") if p.created_at else None

        for inv in p.invoices:
            si_dict = inv.erp_supplier_invoice_data if isinstance(inv.erp_supplier_invoice_data, dict) else {}
            ocr_dict = inv.ocr_data if isinstance(inv.ocr_data, dict) else {}
            grn_dict = inv.grn_data if isinstance(inv.grn_data, dict) else {}
            raw_epd = getattr(inv, "erp_payment_data", None)
            epd = raw_epd if isinstance(raw_epd, dict) else {}

            resolved_inv_no = (
                si_dict.get("supplier_invoice_number")
                or (inv.invoice_no if inv.invoice_no and not str(inv.invoice_no).startswith("INV-") else None)
                or ocr_dict.get("invoice_number")
                or inv.invoice_no
            )
            resolved_po_no = (
                inv.po_number
                or si_dict.get("po_number")
                or ocr_dict.get("po_number")
                or grn_dict.get("po_number")
            )
            resolved_grand_total = float(inv.grand_total) if inv.grand_total else float(ocr_dict.get("grand_total") or 0.0)
            resolved_subtotal = float(inv.subtotal) if inv.subtotal else float(ocr_dict.get("subtotal") or resolved_grand_total)

            inv_erp_ref = str(
                epd.get("payment_reference_resolved")
                or epd.get("payment_reference")
                or epd.get("payment_number")
                or p.erp_reference
                or ""
            ).strip() or None
            inv_erp_cheque = str(epd.get("cheque_number_used") or p.cheque_number or "").strip() or None
            if inv_erp_cheque and inv_erp_cheque not in creditor_cheques:
                creditor_cheques.append(inv_erp_cheque)
            if epd.get("payment_date"):
                creditor_pay_date = str(epd["payment_date"])

            erp_inv_details = None
            if resolved_inv_no:
                erp_inv_details = await fetch_supplier_invoice_by_number(str(resolved_inv_no), sbu=sbu)

            invoices_audit.append({
                "id": str(inv.id),
                "invoice_no": resolved_inv_no,
                "po_number": resolved_po_no,
                "subtotal": resolved_subtotal,
                "grand_total": resolved_grand_total,
                "erp_payment_reference": inv_erp_ref,
                "erp_cheque_number": inv_erp_cheque,
                "erp_sbu": epd.get("effective_sbu") or sbu,
                "erp_payment_date": epd.get("payment_date") or creditor_pay_date,
                "erp_invoice": erp_inv_details,
            })

        creditor_settlement = {
            "erp_reference": p.erp_reference,
            "cheque_number_used": ", ".join(creditor_cheques) if creditor_cheques else p.cheque_number,
            "payment_method": p.payment_method,
            "bank_account_code": p.bank_account_code,
            "payee": supplier_name,
            "sbu": sbu,
            "payment_date": creditor_pay_date,
            "total_amount": float(p.total_amount) if p.total_amount else 0.0,
            "gl_payment_blocked": gl_num is None,
        }

        return {
            "status": "success",
            "payment_id": payment_id,
            "payment_mode": "GL_AND_CREDITOR" if gl_num else "CREDITOR_ONLY",
            "has_gl_documents": bool(gl_num),
            "has_cheque_documents": bool(is_cheque_pay or gl_num),
            "gl_payment_number": gl_num,
            "payment_method": p.payment_method,
            "bank_account_code": p.bank_account_code,
            "cheque_number": p.cheque_number,
            "total_amount": float(p.total_amount) if p.total_amount else 0.0,
            "erp_reference": p.erp_reference,
            "narrative": p.narrative,
            "sbu": sbu,
            "supplier_name": supplier_name,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "gl_payment_data": gl_pay_data,
            "creditor_settlement": creditor_settlement,
            "invoices": invoices_audit,
            "verified_at": datetime.now(timezone.utc).isoformat()
        }
    finally:
        db.close()
