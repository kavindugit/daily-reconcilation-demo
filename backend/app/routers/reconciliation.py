from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Depends, BackgroundTasks
from pydantic import BaseModel
from typing import List, Dict, Optional, Any
import os
import json
import uuid
import shutil
from pathlib import Path
from app.config import BASE_UPLOADS_DIR
from app.config.allowed_accounts import ALLOWED_ACCOUNTS
from app.demo import DEMO_MODE
from datetime import datetime, timezone, timedelta
from app.services.ocr_service import extract_invoice_data
from app.services.receipt_generator import generate_transfer_receipt
from app.routers.auth import get_current_auditor_or_admin, require_approver, get_current_user, FULL_ACCESS_ROLES, SURPLUS_TRANSFER_ROLES, display_name
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
router = APIRouter()

@router.get("/config/accounts")
def get_allowed_accounts():
    """Public endpoint: returns the authorized bank account numbers per branch and payment method."""
    return ALLOWED_ACCOUNTS

# ALLOWED_ACCOUNTS is now managed centrally in backend/app/config/allowed_accounts.py
# It is imported above. Do NOT re-define it here.

def validate_account(sbu: str, method: str, account_no: Optional[str]) -> bool:
    normalized_method = method.strip().lower()
    normalized_sbu = sbu.strip().lower() if sbu else "borella"
    
    sbu_config = ALLOWED_ACCOUNTS.get(normalized_sbu)
    if not sbu_config:
        return True
        
    allowed = sbu_config.get(normalized_method) if sbu_config else None
    if not allowed:
        return True
        
    if not account_no or not str(account_no).strip():
        return False
    
    import re
    clean_extracted = re.sub(r'[^a-zA-Z0-9]', '', str(account_no)).lower()
    
    if len(clean_extracted) < 5:
        return False
    
    for acc in allowed:
        clean_acc = re.sub(r'[^a-zA-Z0-9]', '', str(acc)).lower()
        if (clean_extracted == clean_acc or 
            clean_extracted.endswith(clean_acc) or 
            clean_acc.endswith(clean_extracted) or 
            clean_extracted in clean_acc or 
            clean_acc in clean_extracted):
            return True
    return False

DB_PATH = os.path.join(
    os.path.dirname(__file__), "..", "..", "data", "reconciliation_history.json"
)

# ---------------------------------------------------------------------------
# DB Helpers
# ---------------------------------------------------------------------------

from app.database import get_db, SessionLocal
from app.models import SalesReconciliationSession, CancelMismatchQueue, SystemSetting, ReconciliationSlip, HandwritingReviewQueue, User

def _load_db() -> list:
    db = SessionLocal()
    try:
        sessions = db.query(SalesReconciliationSession).all()
        return [s.session_data for s in sessions if s.session_data]
    finally:
        db.close()

def _get_pending_mismatches(session_date: str, sbu: str) -> int:
    session_db = SessionLocal()
    try:
        return session_db.query(CancelMismatchQueue).filter(
            CancelMismatchQueue.session_date == session_date,
            CancelMismatchQueue.sbu == sbu,
            CancelMismatchQueue.status == "PENDING"
        ).count()
    except Exception as e:
        print("Error checking pending mismatches:", e)
        return 0
    finally:
        session_db.close()

def _save_db(data: list) -> None:
    db = SessionLocal()
    try:
        for record in data:
            date = record.get("date")
            sbu = record.get("sbu", "borella")
            if not date:
                continue
            if sbu == "spareparts":
                aud_id = (record.get("auditor_id") or "").lower()
                submitted = record.get("submitted_branches", [])
                branch = "all"
                
                # First, check if there's a definitive branch in submitted_branches
                if "borella" in submitted: branch = "borella"
                elif "maradana" in submitted: branch = "maradana"
                elif "panchikawaththa" in submitted or "panchikawatta" in submitted: branch = "panchikawaththa"
                elif "spareparts" in submitted: branch = "spareparts"
                else:
                    # Fallback to auditor_id
                    if "borella" in aud_id: branch = "borella"
                    elif "maradana" in aud_id: branch = "maradana"
                    elif "panchikawatta" in aud_id or "panchikawaththa" in aud_id: branch = "panchikawaththa"
                    elif "spareparts" in aud_id: branch = "spareparts"
                    
                db_key = f"spareparts_{branch}_{date}"
            else:
                db_key = f"{sbu}_{date}"
            sess = db.query(SalesReconciliationSession).filter(SalesReconciliationSession.date == db_key).first()
            if not sess:
                # ── DEDUPLICATION: delete only the fallback/generic 'all' row if a specific branch creates a row ──
                # Do NOT delete other branch rows (e.g., spareparts_maradana) to prevent data loss.
                if sbu == "spareparts":
                    fallback_key = f"spareparts_all_{date}"
                    if db_key != fallback_key:
                        fallback_sess = db.query(SalesReconciliationSession).filter(
                            SalesReconciliationSession.date == fallback_key
                        ).first()
                        if fallback_sess:
                            db.delete(fallback_sess)
                            db.flush()
                else:
                    # Delete legacy rows stored under bare date key (no sbu prefix)
                    legacy_sess = db.query(SalesReconciliationSession).filter(SalesReconciliationSession.date == date).first()
                    if legacy_sess:
                        db.delete(legacy_sess)
                        db.flush()
                sess = SalesReconciliationSession(date=db_key)
                db.add(sess)
            sess.session_data = record
            flag_modified(sess, "session_data")
        db.commit()
    finally:
        db.close()

@router.get("/system-settings")
def get_public_system_settings():
    db = SessionLocal()
    try:
        settings = db.query(SystemSetting).all()
        result = {s.key: s.value for s in settings}
        try:
            from app.scheduler import get_email_trigger_time
            h, m = get_email_trigger_time()
            result["email_trigger_time"] = f"{h:02d}:{m:02d}"
        except Exception:
            result["email_trigger_time"] = "11:00"
        result["demo_mode"] = DEMO_MODE
        if DEMO_MODE:
            result["email_paused"] = True
            result["lock_date_paused"] = True
            result["auto_set_yesterday_date"] = False
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()

# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------

class Allocation(BaseModel):
    cash: float
    card: float
    amex: float
    credit: float
    cancel: float
    driver_commission: float

class InvoiceAllocation(BaseModel):
    invoice_id: str
    customer: Optional[str] = "Unknown"
    total_amount: float
    manager_name: Optional[str] = None
    allocations: Allocation

class UploadedSlipInput(BaseModel):
    slip_id: str
    filename: str
    payment_method: str
    extracted_amount: float
    uploaded_at: Optional[str] = None
    url: Optional[str] = None
    account_no: Optional[str] = None
    vehicle_no: Optional[str] = None
    reference_no: Optional[str] = None
    file_hash: Optional[str] = None
    invoice_id: Optional[str] = None
    uploader_sbu: Optional[str] = None
    date: Optional[str] = None
    slip_date: Optional[str] = None
    remarks: Optional[str] = None
    description: Optional[str] = None
    terminal_id: Optional[str] = None
    batch_no: Optional[str] = None
    invoice_no: Optional[str] = None
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    debtor_code: Optional[str] = None
    supervisor: Optional[str] = None
    po_ref: Optional[str] = None
    line_items: Optional[List[Dict[str, Any]]] = None
    is_delayed: Optional[bool] = False
    delay_reason: Optional[str] = None


_STRUCTURED_SLIP_FIELDS = (
    "date",
    "slip_date",
    "remarks",
    "description",
    "terminal_id",
    "batch_no",
    "invoice_no",
    "invoice_id",
    "customer_name",
    "customer_phone",
    "debtor_code",
    "supervisor",
    "po_ref",
    "line_items",
)


def _enrich_slips_from_recon_db(slips: List[dict]) -> None:
    """
    Backfill structured OCR fields (slip_date, remarks, terminal_id, batch_no,
    invoice_no, customer_name, debtor_code, line_items, etc.) from the
    ReconciliationSlip table by slip_id so callers that only submit legacy
    UploadedSlipInput keys never drop OCR-extracted metadata.
    """
    slip_ids = [s.get("slip_id") for s in slips if s.get("slip_id")]
    if not slip_ids:
        return
    db_sess = SessionLocal()
    try:
        rows = (
            db_sess.query(ReconciliationSlip)
            .filter(ReconciliationSlip.slip_id.in_(slip_ids))
            .all()
        )
        by_id = {
            r.slip_id: r.extracted_data
            for r in rows
            if isinstance(r.extracted_data, dict)
        }
        for slip in slips:
            ext = by_id.get(slip.get("slip_id"))
            if not ext:
                continue
            for field in _STRUCTURED_SLIP_FIELDS:
                if slip.get(field) is None and ext.get(field) is not None:
                    slip[field] = ext[field]
    except Exception as e:
        print(f"Warning: could not enrich slips from ReconciliationSlip table: {e}")
    finally:
        db_sess.close()


def _is_past_deadline(session_date_str: str) -> bool:
    """
    Returns True if the current Sri Lanka time (UTC+05:30) is past 11:00 AM
    (or configured email_trigger_time) on the day AFTER session_date_str.
    """
    try:
        sl_tz = timezone(timedelta(hours=5, minutes=30))
        parts = [int(p) for p in str(session_date_str).strip().split("-")]
        if len(parts) != 3:
            return False
        h, m = 11, 0
        try:
            from app.scheduler import get_email_trigger_time
            h, m = get_email_trigger_time()
        except Exception:
            pass
        base_dt = datetime(parts[0], parts[1], parts[2], h, m, 0, tzinfo=sl_tz)
        deadline_dt = base_dt + timedelta(days=1)
        return datetime.now(sl_tz) > deadline_dt
    except Exception:
        return False

class CommitAuditRequest(BaseModel):
    date: str
    breakdown: List[InvoiceAllocation]
    uploaded_slips: List[UploadedSlipInput]
    sbu: Optional[str] = None
    auditor_id: Optional[str] = None
    is_draft: bool = False
    is_history_edit: bool = False
    submission_status: Optional[str] = "PENDING"

class SettleIssueRequest(BaseModel):
    issue_id: str
    resolution_action: str
    resolution_note: str

class TransferItem(BaseModel):
    payment_method: str
    amount: float

class ShareSurplusRequest(BaseModel):
    receiver_date: str
    transfers: List[TransferItem]

# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@router.get("/v2/reconciliation/history")
async def get_reconciliation_history(
    sbu: Optional[str] = None,
    branch: Optional[str] = None,
    status: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    user: Optional[str] = None,
    page: int = 1,
    limit: int = 10
):
    """Return historical reconciliation sessions with advanced filtering, searching, and pagination."""
    db = _load_db()
    
    # 1. Exclude drafts
    filtered_db = [s for s in db if s.get("status") != "DRAFT"]
    
    # Helper to safely get session properties
    def get_str(s, key, default=""): return str(s.get(key) or default).lower()
    
    for session in list(filtered_db):
        sess_sbu = session.get("sbu", "borella")
        sess_date = session.get("date", "")
        sess_status = session.get("status", "")
        sess_auditor = get_str(session, "auditor_id")
        submitted_branches = session.get("submitted_branches", [])
        
        # 2. Role-Based Access Control (RBAC)
        if user:
            u = user.lower()
            is_admin = u in ("admin@kth", "accountant@kth", "accountant_higher@kth", "superadmin@kth")
            try:
                _rdb = SessionLocal()
                try:
                    _u = _rdb.query(User).filter(User.username == user).first()
                    if _u and _u.role in FULL_ACCESS_ROLES:
                        is_admin = True
                finally:
                    _rdb.close()
            except Exception:
                pass
            if not is_admin:
                if u == "borella@kth":
                    if sess_sbu != "borella" and not (sess_sbu == "spareparts" and ("borella" in submitted_branches or "borella" in sess_auditor)):
                        filtered_db.remove(session); continue
                elif u == "maradana@kth":
                    if sess_sbu != "maradana" and not (sess_sbu == "spareparts" and ("maradana" in submitted_branches or "maradana" in sess_auditor)):
                        filtered_db.remove(session); continue
                elif u in ("panchikawaththa@kth", "panchikawatta@kth"):
                    if sess_sbu != "panchikawaththa":
                        filtered_db.remove(session); continue
                elif u == "spareparts@kth":
                    if sess_sbu != "spareparts" or ("spareparts" not in submitted_branches and "spareparts" not in sess_auditor):
                        filtered_db.remove(session); continue

        # 3. Date Range Filter
        if start_date and sess_date < start_date:
            filtered_db.remove(session); continue
        if end_date and sess_date > end_date:
            filtered_db.remove(session); continue

        # 4. SBU Filter
        if sbu and sbu != "all" and sess_sbu != sbu:
            filtered_db.remove(session); continue

        # 5. Branch Filter
        if branch and branch != "all" and sess_sbu == "spareparts":
            has_branch = branch in submitted_branches or branch in sess_auditor
            if not has_branch:
                filtered_db.remove(session); continue

        # 6. Status Filter
        if status and status != "all" and sess_status != status:
            filtered_db.remove(session); continue

        # 7. Search Filter
        if search:
            q = search.lower().strip()
            if q not in get_str(session, "date") and q not in sess_auditor and q not in get_str(session, "sbu"):
                filtered_db.remove(session); continue

    # Sort by date descending
    filtered_db.sort(key=lambda x: x.get("date", ""), reverse=True)
    
    total_records = len(filtered_db)
    total_pages = (total_records + limit - 1) // limit if limit > 0 else 1
    
    # Apply pagination
    if limit > 0:
        start_idx = (page - 1) * limit
        end_idx = start_idx + limit
        paginated_data = filtered_db[start_idx:end_idx]
    else:
        paginated_data = filtered_db
        
    return {
        "data": paginated_data,
        "total": total_records,
        "page": page,
        "total_pages": total_pages,
        "limit": limit
    }

@router.get("/v2/reconciliation/history/{date}")
async def get_reconciliation_session(date: str, sbu: Optional[str] = None, username: Optional[str] = None):
    """Get the full detail of a specific reconciliation session by date and SBU."""
    db = _load_db()
    if sbu == "spareparts" and username:
        user_lower = username.lower()
        branch = None
        if "borella" in user_lower:
            branch = "borella"
        elif "maradana" in user_lower:
            branch = "maradana"
        elif "panchikawatta" in user_lower or "panchikawaththa" in user_lower:
            branch = "panchikawaththa"
        elif "spareparts" in user_lower:
            branch = "spareparts"
        
        if branch:
            # Match session by branch, supporting both panchikawatta/panchikawaththa spelling variants in auditor_id
            session = next(
                (s for s in db
                 if s.get("date") == date and s.get("sbu") == sbu
                 and (
                     branch in (s.get("auditor_id") or "").lower()
                     or (branch == "panchikawaththa" and "panchikawatta" in (s.get("auditor_id") or "").lower())
                 )),
                None
            )
            # Load ALL spareparts sessions for this date (all branches — draft, submitted, reconciled, discrepancy)
            all_s_sessions = [s for s in db if s.get("date") == date and s.get("sbu") == sbu]
            
            if not session and all_s_sessions:
                # Construct a default session by merging ALL invoices from ALL sibling branch sessions.
                # This ensures every branch's invoices appear in the breakdown even if this branch
                # has no session yet (the merge loop below will populate actual allocations).
                ref_session = all_s_sessions[0]
                # Collect all unique invoices across all sibling sessions
                seen_invoice_ids = set()
                merged_breakdown = []
                for sibling in all_s_sessions:
                    for inv in sibling.get("breakdown", []):
                        inv_id = inv.get("invoice_id")
                        if inv_id and inv_id not in seen_invoice_ids:
                            seen_invoice_ids.add(inv_id)
                            merged_breakdown.append({
                                "invoice_id": inv_id,
                                "customer": inv.get("customer"),
                                "total_amount": inv.get("total_amount"),
                                "manager_name": inv.get("manager_name"),
                                "allocations": {
                                    "cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0, "cancel": 0.0, "driver_commission": 0.0
                                }
                            })
                # Collect submitted_branches from existing sessions
                submitted_branches_merged = []
                for sibling in all_s_sessions:
                    for br in (sibling.get("submitted_branches") or []):
                        if br not in submitted_branches_merged:
                            submitted_branches_merged.append(br)
                session = {
                    "date": date,
                    "sbu": "spareparts",
                    "status": "DRAFT",
                    "submission_status": "PENDING",
                    "submitted_branches": submitted_branches_merged,
                    "created_at": ref_session.get("created_at"),
                    "updated_at": ref_session.get("updated_at"),
                    "auditor_id": f"{branch}@kth",
                    "totals": {
                        "expected_revenue": 0.0,
                        "declared_ledger": 0.0,
                        "verified_ocr": 0.0,
                        "variance": 0.0
                    },
                    "breakdown": merged_breakdown,
                    "uploaded_slips": [],
                    "issues": [],
                    "spareparts_breakdown": []
                }
                
            if session:
                import copy
                session = copy.deepcopy(session)
                
                def get_manager_branch(manager_name: str) -> str:
                    if not manager_name:
                        return None
                    import re
                    m = re.search(r"\d+", manager_name)
                    if not m:
                        return None
                    num = int(m.group())
                    if 1 <= num <= 10:
                        return "borella"
                    elif 11 <= num <= 20:
                        return "maradana"
                    elif 21 <= num <= 30:
                        return "spareparts"
                    # NOTE: If the fully spareparts branch has a distinct manager range (e.g., 31–40),
                    # add: elif 31 <= num <= 40: return "spareparts"
                    return None

                for inv in session.get("breakdown", []):
                    m_branch = get_manager_branch(inv.get("manager_name"))
                    if m_branch and m_branch != branch:
                        # Find the sibling branch session; support both panchikawatta/panchikawaththa spelling variants
                        m_session = next(
                            (s for s in all_s_sessions
                             if m_branch in (s.get("auditor_id") or "").lower()
                             or (m_branch == "panchikawaththa" and "panchikawatta" in (s.get("auditor_id") or "").lower())),
                            None
                        )
                        if m_session:
                            m_inv = next((i for i in m_session.get("breakdown", []) if i.get("invoice_id") == inv.get("invoice_id")), None)
                            if m_inv:
                                inv["allocations"] = copy.deepcopy(m_inv.get("allocations", {}))

                # Second pass: inject any sibling branch invoices that are NOT yet in this session's breakdown.
                # This handles the case where the current branch has its own saved session (only their own invoices),
                # but needs to display rows for other branches too.
                existing_invoice_ids = {inv.get("invoice_id") for inv in session.get("breakdown", [])}
                for sibling in all_s_sessions:
                    sibling_auditor = (sibling.get("auditor_id") or "").lower()
                    # Determine which branch this sibling session belongs to
                    sibling_branch = None
                    if "borella" in sibling_auditor:
                        sibling_branch = "borella"
                    elif "maradana" in sibling_auditor:
                        sibling_branch = "maradana"
                    elif "panchikawatta" in sibling_auditor or "panchikawaththa" in sibling_auditor:
                        sibling_branch = "panchikawaththa"
                    elif "spareparts" in sibling_auditor:
                        sibling_branch = "spareparts"
                    # Only inject invoices from OTHER branches (not the current user's branch)
                    if sibling_branch and sibling_branch != branch:
                        for s_inv in sibling.get("breakdown", []):
                            s_id = s_inv.get("invoice_id")
                            if s_id and s_id not in existing_invoice_ids:
                                existing_invoice_ids.add(s_id)
                                session["breakdown"].append({
                                    "invoice_id": s_id,
                                    "customer": s_inv.get("customer"),
                                    "total_amount": s_inv.get("total_amount"),
                                    "manager_name": s_inv.get("manager_name"),
                                    "allocations": copy.deepcopy(s_inv.get("allocations", {
                                        "cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0, "cancel": 0.0, "driver_commission": 0.0
                                    }))
                                })

                return session


    if sbu:
        session = next((s for s in db if s.get("date") == date and s.get("sbu") == sbu), None)
    else:
        session = next((s for s in db if s.get("date") == date), None)
        
    if not session:
        raise HTTPException(status_code=404, detail=f"Reconciliation session for date '{date}' and SBU '{sbu}' not found.")
    return session

@router.post("/v2/reconciliation/commit")
async def commit_reconciliation_audit(payload: CommitAuditRequest, background_tasks: BackgroundTasks):
    """
    Commit a daily sales reconciliation audit session to history.
    Calculates expected revenues, declared payment category allocations,
    verified OCR slip totals, and generates exceptions/discrepancies.
    """
    print(f"COMMIT TRIGGERED: date={payload.date}, sbu={payload.sbu}, is_draft={payload.is_draft}, is_history_edit={payload.is_history_edit}, submission_status={payload.submission_status}")
    db = _load_db()
    target_sbu = payload.sbu or "borella"
    submitting_branch = "all"
    if target_sbu == "spareparts":
        import re
        aud_id = (payload.auditor_id or "").lower()
        if "borella" in aud_id:
            submitting_branch = "borella"
        elif "maradana" in aud_id:
            submitting_branch = "maradana"
        elif "panchikawatta" in aud_id or "panchikawaththa" in aud_id:
            submitting_branch = "panchikawaththa"
        elif "spareparts" in aud_id:
            submitting_branch = "spareparts"
        else:
            # Fallback to check manager range in invoices
            for inv in payload.breakdown:
                manager_name = inv.manager_name or ""
                m = re.search(r"\d+", manager_name)
                if m:
                    num = int(m.group())
                    if 1 <= num <= 10:
                        submitting_branch = "borella"
                        break
                    elif 11 <= num <= 20:
                        submitting_branch = "maradana"
                        break
                    elif 21 <= num <= 30:
                        submitting_branch = "spareparts"
                        break
    
    # Check if lock date check is paused and check auto date state
    lock_paused = False
    auto_set_yesterday_date = True
    session_db = SessionLocal()
    try:
        settings = session_db.query(SystemSetting).filter(SystemSetting.key.in_(["lock_date_paused", "auto_set_yesterday_date"])).all()
        for s in settings:
            if s.key == "lock_date_paused":
                lock_paused = s.value
            elif s.key == "auto_set_yesterday_date":
                auto_set_yesterday_date = s.value
    except Exception as e:
        print(f"Failed to check lock date setting: {e}")
    finally:
        session_db.close()

    if not lock_paused and not payload.is_history_edit:
        pass # Lock check removed to allow evidence uploading at any time
        

    # Filter breakdown and slips to only contain the submitting branch's data for spareparts
    if target_sbu == "spareparts" and submitting_branch != "all":
        import re
        def is_inv_belonging_to_submitting_branch(manager_name: str) -> bool:
            if not manager_name:
                return False
            m = re.search(r"\d+", manager_name)
            if not m:
                return False
            num = int(m.group())
            if submitting_branch == "borella":
                return 1 <= num <= 10
            elif submitting_branch == "maradana":
                return 11 <= num <= 20
            elif submitting_branch == "spareparts":
                return 21 <= num <= 30
            return False

        filtered_breakdown = [
            inv for inv in payload.breakdown
            if is_inv_belonging_to_submitting_branch(inv.manager_name)
        ]
        
        filtered_slips = []
        for slip in payload.uploaded_slips:
            uploader = (slip.uploader_sbu or "").lower()
            if uploader:
                if uploader == submitting_branch or submitting_branch in uploader:
                    filtered_slips.append(slip)
                    continue
            if slip.invoice_id:
                if any(inv.invoice_id == slip.invoice_id for inv in filtered_breakdown):
                    filtered_slips.append(slip)
                    continue
                    
        # Override payload's lists so all subsequent math uses the filtered lists
        payload.breakdown = filtered_breakdown
        payload.uploaded_slips = filtered_slips

    # Enforce strict 2-slip limit per canceled invoice
    cancel_slips_by_inv = {}
    for slip in payload.uploaded_slips:
        if slip.payment_method.lower() == "cancel" and slip.invoice_id:
            cancel_slips_by_inv.setdefault(slip.invoice_id, []).append(slip)
            
    for inv_id, slips in cancel_slips_by_inv.items():
        if len(slips) > 2:
            raise HTTPException(status_code=400, detail=f"Cannot upload more than 2 slips for canceled invoice {inv_id}")

    # 1. Calculate Expected Revenues (sum of total invoice amounts)

    expected_revenue = sum(inv.total_amount for inv in payload.breakdown)
    
    # 2. Calculate Declared Ledger Totals per Payment Method
    declared_ledger = { "cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0, "driver_commission": 0.0 }
    for inv in payload.breakdown:
        declared_ledger["cash"] += inv.allocations.cash
        declared_ledger["card"] += inv.allocations.card
        declared_ledger["amex"] += inv.allocations.amex
        declared_ledger["credit"] += inv.allocations.credit
        declared_ledger["driver_commission"] += inv.allocations.driver_commission
        
    declared_ledger_total = sum(declared_ledger.values())
    
    # 3. Calculate Verified OCR slip totals per payment method
    verified_ocr = { "cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0, "driver_commission": 0.0 }
    for slip in payload.uploaded_slips:
        method = slip.payment_method.lower()
        if method in verified_ocr and method != "cancel":
            verified_ocr[method] += slip.extracted_amount
            
    verified_ocr_total = sum(verified_ocr.values())
    
    # 4. Generate Exception/Discrepancy registry entries
    # A discrepancy issue is logged if the declared ledger doesn't match verified bank evidence
    issues = []
    
    # Track all invoice IDs from breakdown allocations and uploaded slips
    invoice_ids = set()
    for inv in payload.breakdown:
        if (inv.allocations.cancel or 0) > 0:
            invoice_ids.add(inv.invoice_id)
    for slip in payload.uploaded_slips:
        if slip.invoice_id and slip.payment_method.lower() == "cancel":
            invoice_ids.add(slip.invoice_id)

    # Standard global categories
    # Standard global categories
    for method in ["cash", "card", "amex", "credit", "driver_commission"]:
        declared_amt = declared_ledger[method]
        ocr_amt = verified_ocr[method]
        variance = ocr_amt - declared_amt
        if declared_amt > 0 or ocr_amt > 0:
            if abs(variance) > 0.01:
                display_method = method
                if target_sbu == "spareparts" and submitting_branch != "all":
                    display_method = f"{method} - {submitting_branch}"
                issues.append({
                    "issue_id": f"issue-{uuid.uuid4().hex[:8]}",
                    "payment_method": display_method,
                    "expected_amount": round(declared_amt, 2),
                    "verified_amount": round(ocr_amt, 2),
                    "variance": round(variance, 2),
                    "status": "UNRESOLVED",
                    "resolved_at": None,
                    "resolution_note": None,
                    "resolution_action": None
                })

    # Split cancel issues per invoice ID
    for inv_id in sorted(invoice_ids):
        inv = next((i for i in payload.breakdown if i.invoice_id == inv_id), None)
                
        # Cancel per invoice - Detached from math, pure verification check
        declared_cancel = inv.allocations.cancel if inv else 0.0
        c_slips = [s for s in payload.uploaded_slips if s.payment_method.lower() == "cancel" and s.invoice_id == inv_id]
        
        if declared_cancel > 0 or len(c_slips) > 0:
            cancel_mismatch_note = None
            if len(c_slips) != 2:
                cancel_mismatch_note = f"Expected exactly 2 evidence slips, found {len(c_slips)}."
            else:
                s1, s2 = c_slips[0], c_slips[1]
                if abs(s1.extracted_amount - s2.extracted_amount) > 0.01:
                    cancel_mismatch_note = f"Amount mismatch: {s1.extracted_amount} vs {s2.extracted_amount}."
                elif (s1.date or "").strip() != (s2.date or "").strip():
                    cancel_mismatch_note = f"Date mismatch: Document 1 shows {s1.date or 'Missing'} but Document 2 shows {s2.date or 'Missing'}."
                elif (s1.vehicle_no or "").strip() != (s2.vehicle_no or "").strip():
                    cancel_mismatch_note = f"Vehicle mismatch: {s1.vehicle_no} vs {s2.vehicle_no}."
                else:
                    ref1 = (s1.reference_no or "").strip()
                    ref2 = (s2.reference_no or "").strip()
                    if ref1 != inv_id and ref2 != inv_id:
                        cancel_mismatch_note = f"Neither slip contains the invoice reference {inv_id}."
            
            expected_val = round(declared_cancel, 2)
            verified_val = expected_val if len(c_slips) > 0 else 0.0
            variance_val = round(verified_val - expected_val, 2)
            
            display_cancel_method = f"Cancel - {inv_id}"
            if target_sbu == "spareparts" and submitting_branch != "all":
                display_cancel_method = f"Cancel - {inv_id} ({submitting_branch})"

            if len(c_slips) == 0 and declared_cancel > 0:
                issues.append({
                    "issue_id": f"issue-{uuid.uuid4().hex[:8]}",
                    "payment_method": display_cancel_method,
                    "expected_amount": expected_val,
                    "verified_amount": verified_val,
                    "variance": variance_val,
                    "status": "UNRESOLVED",
                    "resolved_at": None,
                    "resolution_note": "Missing evidence slips for cancellation.",
                    "resolution_action": None
                })
            elif cancel_mismatch_note:
                session_db = SessionLocal()
                try:
                    existing = session_db.query(CancelMismatchQueue).filter(
                        CancelMismatchQueue.session_date == payload.date,
                        CancelMismatchQueue.sbu == target_sbu,
                        CancelMismatchQueue.invoice_id == inv_id,
                        CancelMismatchQueue.status == "PENDING"
                    ).first()
                    
                    slips_data = [s.dict() for s in c_slips]
                    
                    if existing:
                        existing.mismatch_note = cancel_mismatch_note
                        existing.uploaded_slips = slips_data
                        # Also update branch in case it was missing (e.g. legacy record)
                        if target_sbu == "spareparts" and submitting_branch != "all":
                            existing.branch = submitting_branch
                    else:
                        queue_id = f"cmq-{uuid.uuid4().hex[:8]}"
                        new_queue = CancelMismatchQueue(
                            queue_id=queue_id,
                            session_date=payload.date,
                            sbu=target_sbu,
                            branch=submitting_branch if (target_sbu == "spareparts" and submitting_branch != "all") else None,
                            invoice_id=inv_id,
                            mismatch_note=cancel_mismatch_note,
                            uploaded_slips=slips_data,
                            status="PENDING"
                        )
                        session_db.add(new_queue)
                    session_db.commit()
                except Exception as e:
                    print(f"Error saving to CancelMismatchQueue: {e}")
                finally:
                    session_db.close()
                
    if payload.is_draft:
        status = "DRAFT"
        issues = [] # Do not formally log actionable discrepancies for drafts
    else:
        status = "DISCREPANCY" if len(issues) > 0 else "RECONCILED"
    
    # Specific branch session lookup
    session_idx = -1
    for i, s in enumerate(db):
        if s.get("date") == payload.date and s.get("sbu", "borella") == target_sbu:
            if target_sbu == "spareparts" and submitting_branch != "all":
                s_auditor = (s.get("auditor_id") or "").lower()
                if submitting_branch in s_auditor:
                    session_idx = i
                    break
            else:
                session_idx = i
                break
                
    # Downgrade Protection: Never allow a finalized session to be overwritten by an empty draft
    if session_idx >= 0:
        existing_status = db[session_idx].get("status")
        if existing_status in ["RECONCILED", "DISCREPANCY", "SETTLED"]:
            if payload.is_draft or payload.submission_status == "PENDING":
                raise HTTPException(status_code=400, detail="Cannot overwrite a finalized session with a draft")
                
    now_iso = datetime.now(timezone.utc).isoformat()
    
    # Preserve existing submitted_branches so Admin edits don't wipe them
    existing_branches = db[session_idx].get("submitted_branches", []) if session_idx >= 0 else []
    final_submitted_branches = list(existing_branches)
    
    if target_sbu == "spareparts" and not payload.is_draft and payload.submission_status == "SUBMITTED" and submitting_branch != "all":
        if submitting_branch not in final_submitted_branches:
            final_submitted_branches.append(submitting_branch)
            
    # Prepare formatted data for persistence
    session_data = {
        "date": payload.date,
        "sbu": payload.sbu or "borella",
        "status": status,
        "submission_status": payload.submission_status,
        "submitted_branches": final_submitted_branches,
        "created_at": db[session_idx].get("created_at", now_iso) if session_idx >= 0 else now_iso,
        "updated_at": now_iso,
        "auditor_id": payload.auditor_id or "STATION-082",
        "totals": {
            "expected_revenue": round(expected_revenue, 2),
            "declared_ledger": round(declared_ledger_total, 2),
            "verified_ocr": round(verified_ocr_total, 2),
            "variance": round(verified_ocr_total - declared_ledger_total, 2)
        },
        "breakdown": [
            {
                "invoice_id": inv.invoice_id,
                "customer": inv.customer or "Unknown",
                "total_amount": round(inv.total_amount, 2),
                "manager_name": inv.manager_name,
                "allocations": {
                    "cash": round(inv.allocations.cash, 2),
                    "card": round(inv.allocations.card, 2),
                    "amex": round(inv.allocations.amex, 2),
                    "credit": round(inv.allocations.credit, 2),
                    "cancel": round(inv.allocations.cancel, 2),
                    "driver_commission": round(inv.allocations.driver_commission, 2)
                }
            }
            for inv in payload.breakdown
        ],
        "uploaded_slips": [
            {
                "slip_id": slip.slip_id,
                "filename": slip.filename,
                "payment_method": slip.payment_method,
                "extracted_amount": round(slip.extracted_amount, 2),
                "uploaded_at": slip.uploaded_at or now_iso,
                "url": slip.url,
                "account_no": slip.account_no,
                "vehicle_no": slip.vehicle_no,
                "reference_no": slip.reference_no,
                "file_hash": slip.file_hash,
                "invoice_id": slip.invoice_id,
                "uploader_sbu": slip.uploader_sbu,
                "date": slip.date,
                "slip_date": slip.slip_date,
                "remarks": slip.remarks,
                "description": slip.description,
                "terminal_id": slip.terminal_id,
                "batch_no": slip.batch_no,
                "invoice_no": slip.invoice_no,
                "customer_name": slip.customer_name,
                "customer_phone": slip.customer_phone,
                "debtor_code": slip.debtor_code,
                "supervisor": slip.supervisor,
                "po_ref": slip.po_ref,
                "line_items": slip.line_items,
                "is_delayed": bool(slip.is_delayed),
                "delay_reason": slip.delay_reason
            }
            for slip in payload.uploaded_slips
        ],
        "issues": issues,
        "spareparts_breakdown": []
    }

    # Backfill structured OCR fields from ReconciliationSlip DB for any fields not sent by the UI
    _enrich_slips_from_recon_db(session_data["uploaded_slips"])
    
    # ── SPAREPARTS MAPPING ──
    if target_sbu != "spareparts":
        spare_session = next((s for s in db if s.get("date") == payload.date and s.get("sbu") == "spareparts"), None)
        if spare_session:
            import re
            BRANCH_MANAGER_MAP = {
                "borella":          lambda n: 1 <= n <= 10,
                "maradana":         lambda n: 11 <= n <= 20,
                "spareparts":       lambda n: 21 <= n <= 30,
            }
            map_func = BRANCH_MANAGER_MAP.get(target_sbu)
            if map_func:
                for inv in spare_session.get("breakdown", []):
                    manager_name = inv.get("manager_name") or ""
                    m_match = re.search(r"\d+", manager_name)
                    if m_match and map_func(int(m_match.group())):
                        session_data["spareparts_breakdown"].append(inv)
                        
    # ── EMAIL TRIGGER ──
    if not DEMO_MODE and not payload.is_draft and not payload.is_history_edit and payload.submission_status == "SUBMITTED":
        async def delayed_email(target_date, t_sbu):
            import asyncio
            from app.scheduler import generate_daily_consolidated_email_task
            await asyncio.sleep(5)
            await generate_daily_consolidated_email_task(target_date, t_sbu)
        background_tasks.add_task(delayed_email, payload.date, target_sbu)
    
    if session_idx >= 0:
        # On history edits only: preserve slips not re-sent in this payload
        # On full fresh commits (is_history_edit=False), slips are fully replaced as expected
        if payload.is_history_edit:
            existing_slips = db[session_idx].get("uploaded_slips", [])
            new_slip_ids = {s["slip_id"] for s in session_data["uploaded_slips"]}
            preserved_slips = [s for s in existing_slips if s["slip_id"] not in new_slip_ids]
            session_data["uploaded_slips"] = preserved_slips + session_data["uploaded_slips"]
            
        # Preserve original auditor_id to ensure the branch DB key doesn't change
        session_data["auditor_id"] = db[session_idx].get("auditor_id") or payload.auditor_id

        # Preserve accountant activity tracking that a re-commit would otherwise wipe
        prev_session = db[session_idx]
        if prev_session.get("transfers"):
            session_data["transfers"] = prev_session["transfers"]
        _track_keys = (
            "performed_by", "performed_by_name", "performed_at",
            "uploaded_by", "uploaded_by_name", "is_settlement", "is_auditor_accepted",
            *_STRUCTURED_SLIP_FIELDS,
        )
        prev_slips = {s.get("slip_id"): s for s in prev_session.get("uploaded_slips", [])}
        for new_slip in session_data["uploaded_slips"]:
            old = prev_slips.get(new_slip.get("slip_id"))
            if old:
                for k in _track_keys:
                    if k in old and (k not in new_slip or new_slip.get(k) is None):
                        new_slip[k] = old[k]
        prev_issues = {i.get("payment_method"): i for i in prev_session.get("issues", [])}
        for new_issue in session_data.get("issues", []):
            old_issue = prev_issues.get(new_issue.get("payment_method"))
            if old_issue and old_issue.get("settlement_log"):
                new_issue["settlement_log"] = old_issue["settlement_log"]
        db[session_idx] = session_data
    else:
        db.insert(0, session_data)
        
    _save_db(db)
    return session_data

@router.post("/v2/reconciliation/history/{sender_date}/share")
async def share_surplus(sender_date: str, payload: ShareSurplusRequest, sbu: str = "borella", username: Optional[str] = None, auditor_id: Optional[str] = None, current_user = Depends(get_current_user)):
    """Transfer surplus from one date to another. Accountant, Accountant (Higher) and superadmin only."""
    if current_user.role not in SURPLUS_TRANSFER_ROLES:
        raise HTTPException(status_code=403, detail="Only accountants are authorized to transfer surplus funds.")
    username = current_user.username
        
    if not payload.transfers:
        raise HTTPException(status_code=400, detail="No transfers provided.")
        
    for t in payload.transfers:
        if t.amount <= 0:
            raise HTTPException(status_code=400, detail="Amount must be greater than 0.")
            
    db = _load_db()
    
    if auditor_id:
        sender_idx = next((i for i, s in enumerate(db) if s.get("date") == sender_date and s.get("sbu", "borella") == sbu and s.get("auditor_id") == auditor_id), -1)
    else:
        if sbu == "spareparts" and username:
            user_lower = username.lower()
            branch = None
            if "borella" in user_lower:
                branch = "borella"
            elif "maradana" in user_lower:
                branch = "maradana"
            elif "panchikawatta" in user_lower or "panchikawaththa" in user_lower:
                branch = "panchikawaththa"
            elif "spareparts" in user_lower:
                branch = "spareparts"
                
            if branch:
                sender_idx = next((i for i, s in enumerate(db) if s.get("date") == sender_date and s.get("sbu") == sbu and (branch in (s.get("auditor_id") or "").lower() or (branch == "panchikawaththa" and "panchikawatta" in (s.get("auditor_id") or "").lower()))), -1)
            else:
                sender_idx = next((i for i, s in enumerate(db) if s.get("date") == sender_date and s.get("sbu") == sbu), -1)
        else:
            sender_idx = next((i for i, s in enumerate(db) if s.get("date") == sender_date and s.get("sbu", "borella") == sbu), -1)
            
    if sender_idx < 0:
        raise HTTPException(status_code=404, detail=f"Sender session '{sender_date}' and SBU '{sbu}' not found.")
        
    if auditor_id:
        receiver_idx = next((i for i, s in enumerate(db) if s.get("date") == payload.receiver_date and s.get("sbu", "borella") == sbu and s.get("auditor_id") == auditor_id), -1)
    else:
        if sbu == "spareparts" and username:
            user_lower = username.lower()
            branch = None
            if "borella" in user_lower:
                branch = "borella"
            elif "maradana" in user_lower:
                branch = "maradana"
            elif "panchikawatta" in user_lower or "panchikawaththa" in user_lower:
                branch = "panchikawaththa"
            elif "spareparts" in user_lower:
                branch = "spareparts"
                
            if branch:
                receiver_idx = next((i for i, s in enumerate(db) if s.get("date") == payload.receiver_date and s.get("sbu") == sbu and (branch in (s.get("auditor_id") or "").lower() or (branch == "panchikawaththa" and "panchikawatta" in (s.get("auditor_id") or "").lower()))), -1)
            else:
                receiver_idx = next((i for i, s in enumerate(db) if s.get("date") == payload.receiver_date and s.get("sbu") == sbu), -1)
        else:
            receiver_idx = next((i for i, s in enumerate(db) if s.get("date") == payload.receiver_date and s.get("sbu", "borella") == sbu), -1)
        
    if receiver_idx < 0:
        raise HTTPException(status_code=404, detail=f"Receiver session '{payload.receiver_date}' and SBU '{sbu}' not found.")
        
    sender_session = db[sender_idx]
    receiver_session = db[receiver_idx]
    
    # Validate sender has enough surplus for all transfers
    for t in payload.transfers:
        method = t.payment_method.lower()
        amount = t.amount
        sender_issue = next((i for i in sender_session.get("issues", []) if i.get("payment_method") == method), None)
        if not sender_issue or sender_issue.get("variance", 0) < amount:
            raise HTTPException(status_code=400, detail=f"Insufficient surplus for {method} on {sender_date}.")
            
    transaction_id = f"tx-{uuid.uuid4().hex[:8]}"
    
    transfers_for_pdf = [{"method": t.payment_method.lower(), "amount": t.amount} for t in payload.transfers]
    
    # Generate receipts
    sender_url, sender_filename = generate_transfer_receipt(transaction_id, sender_date, payload.receiver_date, transfers_for_pdf, True)
    receiver_url, receiver_filename = generate_transfer_receipt(transaction_id, sender_date, payload.receiver_date, transfers_for_pdf, False)
    
    now_iso = datetime.now(timezone.utc).isoformat()
    performed = {"performed_by": current_user.username, "performed_by_name": display_name(current_user), "performed_at": now_iso}
    
    # Update sessions
    for t in payload.transfers:
        method = t.payment_method.lower()
        amount = t.amount
        
        # 1. Update Sender
        if "uploaded_slips" not in sender_session:
            sender_session["uploaded_slips"] = []
        sender_session["uploaded_slips"].append({
            "slip_id": f"transfer-out-{transaction_id}-{method}",
            "filename": sender_filename,
            "payment_method": method,
            "extracted_amount": -amount,
            "uploaded_at": now_iso,
            "url": sender_url,
            "account_no": f"To {payload.receiver_date}",
            "vehicle_no": None,
            **performed
        })
        sender_issue = next((i for i in sender_session.get("issues", []) if i.get("payment_method") == method), None)
        if sender_issue:
            sender_issue["variance"] = round(sender_issue["variance"] - amount, 2)
            sender_issue["verified_amount"] = round(sender_issue["verified_amount"] - amount, 2)
            if abs(sender_issue["variance"]) < 0.01:
                sender_issue["variance"] = 0
                sender_issue["status"] = "RESOLVED"
                sender_issue["resolved_at"] = now_iso
                sender_issue["resolution_action"] = "TRANSFERRED_OUT"
            
        if "totals" in sender_session:
            sender_session["totals"]["verified_ocr"] = round(sender_session["totals"].get("verified_ocr", 0) - amount, 2)
            sender_session["totals"]["variance"] = round(sender_session["totals"].get("variance", 0) - amount, 2)

        # 2. Update Receiver
        receiver_issue = next((i for i in receiver_session.get("issues", []) if i.get("payment_method") == method), None)
        if "uploaded_slips" not in receiver_session:
            receiver_session["uploaded_slips"] = []
        receiver_session["uploaded_slips"].append({
            "slip_id": f"transfer-in-{transaction_id}-{method}",
            "filename": receiver_filename,
            "payment_method": method,
            "extracted_amount": amount,
            "uploaded_at": now_iso,
            "url": receiver_url,
            "account_no": f"From {sender_date}",
            "vehicle_no": None,
            **performed
        })
        if receiver_issue:
            receiver_issue["variance"] = round(receiver_issue["variance"] + amount, 2)
            receiver_issue["verified_amount"] = round(receiver_issue["verified_amount"] + amount, 2)
            if abs(receiver_issue["variance"]) < 0.01:
                receiver_issue["variance"] = 0
                receiver_issue["status"] = "RESOLVED"
                receiver_issue["resolved_at"] = now_iso
                receiver_issue["resolution_action"] = "TRANSFERRED_IN"
        else:
            if "issues" not in receiver_session:
                receiver_session["issues"] = []
            receiver_session["issues"].append({
                "issue_id": f"issue-{uuid.uuid4().hex[:8]}",
                "payment_method": method,
                "expected_amount": 0.0,
                "verified_amount": amount,
                "variance": amount,
                "status": "UNRESOLVED",
                "resolved_at": None,
                "resolution_note": None,
                "resolution_action": None
            })
                
        if "totals" in receiver_session:
            receiver_session["totals"]["verified_ocr"] = round(receiver_session["totals"].get("verified_ocr", 0) + amount, 2)
            receiver_session["totals"]["variance"] = round(receiver_session["totals"].get("variance", 0) + amount, 2)

    # Update overall status
    for s_sess in [sender_session, receiver_session]:
        has_unresolved = any(i.get("status") == "UNRESOLVED" for i in s_sess.get("issues", []))
        is_balanced = abs(s_sess.get("totals", {}).get("variance", 0)) <= 0.01
        pending_mismatches = _get_pending_mismatches(s_sess.get("date"), s_sess.get("sbu", "borella"))
        if has_unresolved or pending_mismatches > 0 or not is_balanced:
            s_sess["status"] = "DISCREPANCY"
        elif s_sess.get("status") == "DISCREPANCY":
            s_sess["status"] = "SETTLED"
            
    # Permanent record of who performed this transfer (stored inside both sessions)
    items_log = [{"method": t.payment_method.lower(), "amount": t.amount} for t in payload.transfers]
    for sess_obj, direction in ((sender_session, "OUT"), (receiver_session, "IN")):
        sess_obj.setdefault("transfers", []).append({
            "transaction_id": transaction_id,
            "direction": direction,
            "from_date": sender_date,
            "to_date": payload.receiver_date,
            "sbu": sbu,
            "items": items_log,
            **performed
        })

    _save_db(db)
    
    return {"status": "success", "transaction_id": transaction_id, "sender_session": sender_session, **performed}

@router.post("/v2/reconciliation/history/{date}/settle")
async def settle_reconciliation_issue(
    date: str,
    sbu: str = "borella",
    issue_id: str = Form(...),
    resolution_action: str = Form(...),
    resolution_note: str = Form(...),
    files: List[UploadFile] = File(default=[]),
    current_user = Depends(get_current_user)
):
    """
    Settle/Resolve an active discrepancy issue for a specific audited date.
    Audits details notes and formal adjustment actions (e.g. WRITE_OFF).
    Updates overall session status to SETTLED if all issues are resolved.
    Also accepts multiple uploaded document/image evidence attachments.
    """
    db = _load_db()
    if sbu == "spareparts":
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu") == sbu and any(iss.get("issue_id") == issue_id for iss in s.get("issues", []))), -1)
    else:
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu", "borella") == sbu), -1)
    if session_idx < 0:
        raise HTTPException(status_code=404, detail=f"Reconciliation session for date '{date}' and SBU '{sbu}' not found.")
        
    session = db[session_idx]
    sbu = session.get("sbu", "borella")
    issues = session.get("issues", [])
    
    # Find the issue
    issue = next((issue for issue in issues if issue.get("issue_id") == issue_id), None)
    if not issue:
        raise HTTPException(status_code=404, detail=f"Discrepancy issue '{issue_id}' not found in this session.")
        
    if issue.get("status") == "RESOLVED":
        raise HTTPException(status_code=400, detail="This discrepancy issue has already been resolved.")
        
    # Store original discrepancy values for historical reference
    if "original_verified_amount" not in issue:
        issue["original_verified_amount"] = issue["verified_amount"]
    if "original_variance" not in issue:
        issue["original_variance"] = issue["variance"]
        
    # Calculate required adjustment (absolute variance shortfall/surplus)
    adjustment = issue["expected_amount"] - issue["verified_amount"]
    
    is_cancel_issue = issue["payment_method"].lower().startswith("cancel")
    
    if is_cancel_issue and len(files) != 2:
        raise HTTPException(status_code=400, detail="Must upload exactly 2 evidence slips to settle a cancel issue.")
    
    # Process uploaded settlement documents/images
    SETTLEMENTS_UPLOADS_DIR = BASE_UPLOADS_DIR / "reconciliation_settlements"
    os.makedirs(SETTLEMENTS_UPLOADS_DIR, exist_ok=True)
    uploaded_docs = []
    settle_now_iso = datetime.now(timezone.utc).isoformat()
    actor = {"by": current_user.username, "by_name": display_name(current_user)}
    actor_upload = {"uploaded_by": current_user.username, "uploaded_by_name": display_name(current_user)}
    
    # 1. If files were uploaded, process them using vision OCR
    total_ocr_amount = 0.0
    ocr_results = []
    
    for f in files:
        if not f.filename:
            continue
            
        # Read bytes to compute MD5 hash first
        await f.seek(0)
        file_bytes = await f.read()
        await f.seek(0)
        
        import hashlib
        file_hash = hashlib.md5(file_bytes).hexdigest()
        
        # Check duplicate by file hash first
        is_duplicate = False
        
        # 1. Check against DB reconciliation slips
        db_session = SessionLocal()
        try:
            existing_slips = db_session.query(ReconciliationSlip).all()
            for slip in existing_slips:
                if isinstance(slip.extracted_data, dict) and slip.extracted_data.get("file_hash") == file_hash:
                    is_duplicate = True
                    break
        finally:
            db_session.close()
            
        # 2. Check against existing slips in the session
        if not is_duplicate:
            for existing_slip in session.get("uploaded_slips", []):
                if existing_slip.get("file_hash") == file_hash:
                    is_duplicate = True
                    break
        
        if not is_duplicate:
            for ocr_res in ocr_results:
                if ocr_res.get("file_hash") == file_hash:
                    is_duplicate = True
                    break
                    
        if is_duplicate:
            raise HTTPException(status_code=400, detail=f"Duplicate slip: The file '{f.filename}' has already been uploaded in this session.")
            
        unique_prefix = f"settle-{uuid.uuid4().hex[:8]}"
        filename = f"{unique_prefix}_{f.filename}"
        file_path = os.path.join(SETTLEMENTS_UPLOADS_DIR, filename)
        
        with open(file_path, "wb") as buffer:
            buffer.write(file_bytes)
            
        # Reset pointer and run vision OCR
        await f.seek(0)
        try:
            issue_pm = issue["payment_method"]
            norm_method = issue_pm.split(" - ")[0].strip().lower() if " - " in issue_pm else issue_pm.lower()
            
            extracted_data = await extract_invoice_data(f, payment_method=norm_method, sbu=sbu)

            # --- CREDIT BILL SEAL & SIGNATURES VALIDATION ---
            if norm_method == "credit":
                has_seal = bool(extracted_data.get("has_credit_seal", False))
                has_bm_sig = bool(extracted_data.get("has_branch_manager_signature", False))
                has_tc_sig = bool(extracted_data.get("has_technical_consultant_signature", False))

                if not has_seal or not has_bm_sig or not has_tc_sig:
                    if os.path.exists(file_path):
                        try:
                            os.remove(file_path)
                        except Exception:
                            pass

                    if not has_seal:
                        reject_msg = f"Rejected ({f.filename}): Invalid Credit Bill — Official credit/insurance seal is required."
                    elif not has_bm_sig and not has_tc_sig:
                        reject_msg = f"Rejected ({f.filename}): Invalid Credit Bill — Both 'Branch Manager' and 'Technical Consultant' signatures are required on the seal."
                    elif not has_bm_sig:
                        reject_msg = f"Rejected ({f.filename}): Invalid Credit Bill — 'Branch Manager' signature is required on the seal."
                    else:
                        reject_msg = f"Rejected ({f.filename}): Invalid Credit Bill — 'Technical Consultant' signature is required on the seal."

                    raise HTTPException(status_code=400, detail=reject_msg)
            # ------------------------------------------------

            # --- NEW HANDWRITING GUARD ---
            if extracted_data.get("has_handwritten_critical_data"):
                queue_id = f"hwq-{uuid.uuid4().hex[:8]}"
                suspected = extracted_data.get("handwritten_fields") or []
                is_late_settle_q = _is_past_deadline(date)
                queued_extracted = {
                    **extracted_data,
                    "is_settlement": True,
                    "is_delayed": is_late_settle_q,
                    "delay_reason": str(resolution_note or "").strip() if is_late_settle_q else None,
                    **actor_upload,
                }
                queue_entry = HandwritingReviewQueue(
                    queue_id=queue_id,
                    slip_id=extracted_data.get("slip_id", str(uuid.uuid4())),
                    filename=f.filename,
                    file_path=file_path,
                    file_url=f"/uploads/reconciliation_settlements/{filename}",
                    file_hash=file_hash,
                    extracted_data=queued_extracted,
                    payment_method=norm_method,
                    sbu=sbu,
                    session_date=date,
                    suspected_fields=suspected,
                    status="PENDING"
                )
                hw_db = SessionLocal()
                try:
                    hw_db.add(queue_entry)
                    hw_db.commit()
                finally:
                    hw_db.close()

                fields_str = ", ".join(suspected) if suspected else "critical fields"
                raise HTTPException(
                    status_code=400, 
                    detail=f"Handwriting detected in: {fields_str}. Slip '{f.filename}' has been sent to the auditor review queue."
                )
            # -----------------------------
            
            ref_no = extracted_data.get("reference_no")
            
            # Check for duplicate slips in this batch or the session's upload history
            if ref_no and not is_duplicate:
                # Check against existing slips in the session
                for existing_slip in session.get("uploaded_slips", []):
                    if existing_slip.get("reference_no") == ref_no or existing_slip.get("slip_id") == ref_no:
                        is_duplicate = True
                        break
                # Check against already processed slips in the current upload batch
                if not is_duplicate:
                    for ocr_res in ocr_results:
                        if ocr_res.get("reference_no") == ref_no:
                            is_duplicate = True
                            break
            
            if is_duplicate:
                if os.path.exists(file_path):
                    os.remove(file_path)
                raise HTTPException(status_code=400, detail=f"Duplicate slip: reference number '{ref_no}' in '{f.filename}' has already been uploaded.")
                
            # Check account number verification
            issue_pm = issue["payment_method"]
            norm_method = issue_pm.split(" - ")[0].strip().lower() if " - " in issue_pm else issue_pm.lower()
            acc_no = extracted_data.get("account_no")
            if norm_method in ALLOWED_ACCOUNTS.get(sbu, {}):
                if not validate_account(sbu, norm_method, acc_no):
                    if os.path.exists(file_path):
                        os.remove(file_path)
                    raise HTTPException(
                        status_code=400, 
                        detail=f"Account Mismatch: Slip '{f.filename}' has invalid account '{acc_no}'"
                    )

            amt = extracted_data.get("amount")
            amt_val = 0.0
            if amt is not None:
                try:
                    amt_val = float(str(amt).replace(',', ''))
                except ValueError:
                    pass
                    
            if not is_cancel_issue:
                total_ocr_amount += amt_val
            ocr_results.append({
                "filename": f.filename,
                "url": f"/uploads/reconciliation_settlements/{filename}",
                "extracted_amount": amt_val,
                "slip_id": extracted_data.get("slip_id"),
                "reference_no": ref_no,
                "account_no": extracted_data.get("account_no"),
                "vehicle_no": extracted_data.get("vehicle_no"),
                "date": extracted_data.get("date"),
                "slip_date": extracted_data.get("slip_date"),
                "remarks": extracted_data.get("remarks"),
                "description": extracted_data.get("description"),
                "terminal_id": extracted_data.get("terminal_id"),
                "batch_no": extracted_data.get("batch_no"),
                "invoice_no": extracted_data.get("invoice_no"),
                "invoice_id": extracted_data.get("invoice_id"),
                "customer_name": extracted_data.get("customer_name"),
                "customer_phone": extracted_data.get("customer_phone"),
                "debtor_code": extracted_data.get("debtor_code"),
                "supervisor": extracted_data.get("supervisor"),
                "po_ref": extracted_data.get("po_ref"),
                "line_items": extracted_data.get("line_items"),
                "file_hash": file_hash
            })
            
        except HTTPException:
            raise
        except Exception as e:
            if os.path.exists(file_path):
                os.remove(file_path)
            raise HTTPException(status_code=400, detail=f"OCR analysis failed for slip {f.filename}: {str(e)}")
            
    # 2. Add OCR-processed slips to the session and update the issue's verified amount
    if len(ocr_results) > 0:
        for ocr_res in ocr_results:
            uploaded_docs.append({
                "filename": ocr_res["filename"],
                "url": ocr_res["url"],
                "uploaded_at": datetime.now(timezone.utc).isoformat(),
                **actor_upload
            })
            
            issue_pm = issue["payment_method"]
            norm_method = issue_pm.split(" - ")[0].strip().lower() if " - " in issue_pm else issue_pm.lower()
            cancel_invoice_id = issue_pm.split(" - ")[1].strip() if (is_cancel_issue and " - " in issue_pm) else None
            resolved_invoice_id = cancel_invoice_id or ocr_res.get("invoice_id") or ocr_res.get("reference_no")
            is_late_settlement = _is_past_deadline(date)
            settlement_delay_reason = str(resolution_note or "").strip() if is_late_settlement else None
            
            rec_slip_id = ocr_res["slip_id"] or f"settle-slip-{uuid.uuid4().hex[:8]}"
            structured_extras = {
                "date": ocr_res.get("date"),
                "slip_date": ocr_res.get("slip_date"),
                "remarks": ocr_res.get("remarks"),
                "description": ocr_res.get("description"),
                "terminal_id": ocr_res.get("terminal_id"),
                "batch_no": ocr_res.get("batch_no"),
                "invoice_no": ocr_res.get("invoice_no"),
                "customer_name": ocr_res.get("customer_name"),
                "customer_phone": ocr_res.get("customer_phone"),
                "debtor_code": ocr_res.get("debtor_code"),
                "supervisor": ocr_res.get("supervisor"),
                "po_ref": ocr_res.get("po_ref"),
                "line_items": ocr_res.get("line_items"),
            }
            session["uploaded_slips"].append({
                "slip_id": rec_slip_id,
                "filename": ocr_res["filename"],
                "payment_method": norm_method,
                "extracted_amount": round(ocr_res["extracted_amount"], 2),
                "uploaded_at": datetime.now(timezone.utc).isoformat(),
                "is_settlement": True,
                "is_delayed": is_late_settlement,
                "delay_reason": settlement_delay_reason,
                "url": ocr_res["url"],
                "reference_no": ocr_res["reference_no"],
                "account_no": ocr_res.get("account_no"),
                "vehicle_no": ocr_res.get("vehicle_no"),
                "file_hash": ocr_res.get("file_hash"),
                "invoice_id": resolved_invoice_id,
                **structured_extras,
                **actor_upload
            })

            # Save into global ReconciliationSlip DB table for system-wide duplication prevention
            db_session = SessionLocal()
            try:
                rec_slip = ReconciliationSlip(
                    slip_id=rec_slip_id,
                    reference_no=ocr_res.get("reference_no"),
                    amount=round(ocr_res["extracted_amount"], 2),
                    extracted_data={
                        "filename": ocr_res["filename"],
                        "url": ocr_res["url"],
                        "extracted_amount": round(ocr_res["extracted_amount"], 2),
                        "slip_id": rec_slip_id,
                        "reference_no": ocr_res.get("reference_no"),
                        "account_no": ocr_res.get("account_no"),
                        "vehicle_no": ocr_res.get("vehicle_no"),
                        "file_hash": ocr_res.get("file_hash"),
                        "invoice_id": resolved_invoice_id,
                        "sbu": sbu,
                        "payment_method": norm_method,
                        "is_settlement": True,
                        "is_delayed": is_late_settlement,
                        "delay_reason": settlement_delay_reason,
                        **structured_extras,
                        **actor_upload
                    }
                )
                db_session.add(rec_slip)
                db_session.commit()
                print(f"Registered new ReconciliationSlip in DB: '{rec_slip_id}'")
            except Exception as db_err:
                print(f"Failed to record ReconciliationSlip in DB: {db_err}")
                db_session.rollback()
            finally:
                db_session.close()
            
        if is_cancel_issue:
            # Strict 2-slip Cancel Validation Check
            invoice_id = issue["payment_method"].split(" - ")[1].strip() if " - " in issue["payment_method"] else None
            s1, s2 = ocr_results[0], ocr_results[1]
            
            cancel_mismatch_note = None
            if abs(s1["extracted_amount"] - s2["extracted_amount"]) > 0.01:
                cancel_mismatch_note = f"Amount mismatch: {s1['extracted_amount']} vs {s2['extracted_amount']}."
            elif (s1.get("vehicle_no") or "").strip() != (s2.get("vehicle_no") or "").strip():
                cancel_mismatch_note = f"Vehicle mismatch: {s1.get('vehicle_no')} vs {s2.get('vehicle_no')}."
            else:
                ref1 = (s1.get("reference_no") or "").strip()
                ref2 = (s2.get("reference_no") or "").strip()
                if ref1 != invoice_id and ref2 != invoice_id:
                    cancel_mismatch_note = f"Neither slip contains the invoice reference {invoice_id}."
            
            issue["resolution_documents"] = (issue.get("resolution_documents") or []) + uploaded_docs
            if cancel_mismatch_note:
                raise HTTPException(status_code=400, detail=f"Cannot settle: {cancel_mismatch_note}")
            else:
                issue["verified_amount"] = round((s1["extracted_amount"] + s2["extracted_amount"]) / 2.0, 2)
                issue["variance"] = round(issue["verified_amount"] - issue["expected_amount"], 2)
                issue["status"] = "VERIFIED"
                issue["resolved_at"] = datetime.now(timezone.utc).isoformat()
                issue["resolution_note"] = "Cancellation verified by Auditor."
                issue["resolution_action"] = "SYSTEM_VERIFIED"
                issue["resolved_by"] = current_user.username
                issue["resolved_by_name"] = display_name(current_user)
                
        else:
            # Increment verified amount dynamically with actual OCR extracted total
            issue["verified_amount"] = round(issue["verified_amount"] + total_ocr_amount, 2)
            issue["variance"] = round(issue["verified_amount"] - issue["expected_amount"], 2)
            
            # If the variance is resolved (within a 0.01 float margin), mark it as resolved
            if abs(issue["variance"]) <= 0.01:
                issue["status"] = "RESOLVED"
                issue["variance"] = 0.0
                issue["verified_amount"] = issue["expected_amount"]
                issue["resolved_at"] = datetime.now(timezone.utc).isoformat()
                issue["resolution_note"] = resolution_note
                issue["resolution_action"] = resolution_action
                issue["resolution_documents"] = uploaded_docs
                issue["resolved_by"] = current_user.username
                issue["resolved_by_name"] = display_name(current_user)
            else:
                # Variance still exists (mismatch or partial upload)
                issue["status"] = "UNRESOLVED"
                issue["last_updated_by"] = current_user.username
                issue["last_updated_by_name"] = display_name(current_user)
                issue["resolution_documents"] = (issue.get("resolution_documents") or []) + uploaded_docs
                # Log temporary/partial notes
                if not issue.get("resolution_note"):
                    issue["resolution_note"] = f"Partial Upload: {resolution_note}"
                else:
                    issue["resolution_note"] += f" | Next Upload: {resolution_note}"
                
    # 3. Handle manual adjustments without slips (virtual slip generation)
    elif len(files) == 0:
        session["uploaded_slips"].append({
            "slip_id": f"settle-virtual-{uuid.uuid4().hex[:8]}",
            "filename": f"Settlement_Journal_{issue['payment_method'].upper()}_{resolution_action}.pdf",
            "payment_method": issue["payment_method"].upper(),
            "extracted_amount": round(adjustment, 2),
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
            "is_settlement": True,
            "url": None,
            **actor_upload
        })
        
        # Resolve manually
        issue["status"] = "RESOLVED"
        issue["resolved_at"] = datetime.now(timezone.utc).isoformat()
        issue["resolution_note"] = resolution_note
        issue["resolution_action"] = resolution_action
        issue["resolution_documents"] = []
        issue["verified_amount"] = issue["expected_amount"]
        issue["variance"] = 0.0
        issue["resolved_by"] = current_user.username
        issue["resolved_by_name"] = display_name(current_user)

    # Permanent per-issue log of every settlement action and who did it
    issue.setdefault("settlement_log", []).append({
        **actor,
        "at": settle_now_iso,
        "action": resolution_action,
        "note": resolution_note,
        "files": [o["filename"] for o in ocr_results],
        "amount_added": round(total_ocr_amount, 2),
        "resulting_status": issue.get("status")
    })
    # Recalculate verified_ocr sum based on all uploaded slips (original and settlement)
    verified_ocr_total = sum(
        slip.get("extracted_amount", 0.0)
        for slip in session.get("uploaded_slips", [])
        if slip.get("payment_method", "").lower() != "cancel"
    )
    session["totals"]["verified_ocr"] = round(verified_ocr_total, 2)
    session["totals"]["variance"] = round(session["totals"]["verified_ocr"] - session["totals"]["declared_ledger"], 2)
    
    # Re-evaluate session status
    all_resolved = all(i.get("status") in ("RESOLVED", "VERIFIED") for i in issues)
    is_balanced = abs(session["totals"].get("variance", 0)) <= 0.01
    pending_mismatches = _get_pending_mismatches(session.get("date"), session.get("sbu", "borella"))
    
    if all_resolved and is_balanced and pending_mismatches == 0:
        session["status"] = "SETTLED" if len(issues) > 0 else "RECONCILED"
    else:
        session["status"] = "DISCREPANCY"
        
    session["updated_at"] = datetime.now(timezone.utc).isoformat()
    db[session_idx] = session
    _save_db(db)
    
    return session

@router.delete("/v2/reconciliation/history/{date}/slips/{slip_id}")
async def delete_reconciliation_slip(date: str, slip_id: str, sbu: str = "borella"):
    """
    Physically delete a specific evidence slip from a committed historical session.
    Adjusts verified totals, increases variance, and reverts issue status back to UNRESOLVED.
    """
    db = _load_db()
    if sbu == "spareparts":
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu") == sbu and any(slip.get("slip_id") == slip_id for slip in s.get("uploaded_slips", []))), -1)
    else:
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu", "borella") == sbu), -1)
    if session_idx < 0:
        raise HTTPException(status_code=404, detail=f"Reconciliation session for date '{date}' and SBU '{sbu}' not found.")
        
    primary_session = db[session_idx]
    
    # Locate slip to delete
    primary_slip = next((s for s in primary_session.get("uploaded_slips", []) if s.get("slip_id") == slip_id), None)
    if not primary_slip:
        raise HTTPException(status_code=404, detail=f"Slip '{slip_id}' not found in this session.")
        
    sessions_to_update = [(primary_session, slip_id, primary_slip)]
    
    if slip_id.startswith("transfer-out-") or slip_id.startswith("transfer-in-"):
        parts = slip_id.split("-")
        if len(parts) >= 4:
            tx_id = parts[2]
            method = parts[3]
            if slip_id.startswith("transfer-out-"):
                linked_slip_id = f"transfer-in-{tx_id}-{method}"
                linked_date = primary_slip.get("account_no", "").replace("To ", "")
            else:
                linked_slip_id = f"transfer-out-{tx_id}-{method}"
                linked_date = primary_slip.get("account_no", "").replace("From ", "")
                
            linked_session = next((s for s in db if s.get("date") == linked_date and s.get("sbu", "borella") == sbu), None)
            if linked_session:
                linked_slip = next((s for s in linked_session.get("uploaded_slips", []) if s.get("slip_id") == linked_slip_id), None)
                if linked_slip:
                    sessions_to_update.append((linked_session, linked_slip_id, linked_slip))
                    
    for current_session, current_slip_id, current_slip in sessions_to_update:
        uploaded_slips = current_session.get("uploaded_slips", [])
        current_session["uploaded_slips"] = [s for s in uploaded_slips if s.get("slip_id") != current_slip_id]
        
        payment_method = current_slip.get("payment_method", "").lower()
        
        # Delete file physically
        if current_slip.get("url"):
            fn = current_slip["url"].split("/")[-1]
            fp1 = os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "reconciliation_slips", fn)
            fp2 = os.path.join(os.path.dirname(__file__), "..", "..", "uploads", "reconciliation_settlements", fn)
            for fp in [fp1, fp2]:
                if os.path.exists(fp):
                    try:
                        os.remove(fp)
                    except Exception as e:
                        print(f"Failed to delete slip file: {e}")

        # Purge from global ReconciliationSlip database to allow clean re-uploads
        db_session = SessionLocal()
        try:
            slip_file_hash = current_slip.get("file_hash")
            slip_ref_no = current_slip.get("reference_no")
            slip_filename = current_slip.get("filename")
            
            db_slips = db_session.query(ReconciliationSlip).filter(ReconciliationSlip.slip_id == current_slip_id).all()
            
            if not db_slips:
                all_rec_slips = db_session.query(ReconciliationSlip).all()
                for rs in all_rec_slips:
                    ext_data = rs.extracted_data if isinstance(rs.extracted_data, dict) else {}
                    matches_hash = slip_file_hash and ext_data.get("file_hash") == slip_file_hash
                    matches_ref = slip_ref_no and (rs.reference_no == slip_ref_no or ext_data.get("reference_no") == slip_ref_no)
                    matches_fn = slip_filename and (ext_data.get("filename") == slip_filename or ext_data.get("file_name") == slip_filename)
                    if matches_hash or matches_ref or matches_fn:
                        db_slips.append(rs)
                        
            for rs in db_slips:
                db_session.delete(rs)
            db_session.commit()
            print(f"Successfully purged {len(db_slips)} record(s) from ReconciliationSlip DB for slip '{current_slip_id}'.")
        except Exception as db_err:
            print(f"Failed to purge ReconciliationSlip from DB: {db_err}")
            db_session.rollback()
        finally:
            db_session.close()
                        
        issues = current_session.get("issues", [])
        issue = next((i for i in issues if i.get("payment_method", "").lower() == payment_method), None)
        
        category_slips_sum = sum(
            (s.get("extracted_amount", 0.0) / 2.0 if s.get("payment_method", "").lower() == "cancel" else s.get("extracted_amount", 0.0))
            for s in current_session.get("uploaded_slips", []) if s.get("payment_method", "").lower() == payment_method
        )
        
        expected_amount = sum(inv.get("allocations", {}).get(payment_method, 0.0) for inv in current_session.get("breakdown", []))
        new_variance = round(category_slips_sum - expected_amount, 2)
        
        if issue:
            issue["verified_amount"] = round(category_slips_sum, 2)
            issue["variance"] = new_variance
            if abs(new_variance) > 0.01:
                issue["status"] = "UNRESOLVED"
                issue["resolved_at"] = None
            else:
                issue["status"] = "RESOLVED"
                issue["variance"] = 0.0
                issue["resolved_at"] = datetime.now(timezone.utc).isoformat()
                issue["resolution_action"] = "SURPLUS_REMOVAL"
                if not issue.get("resolution_note"):
                    issue["resolution_note"] = "Resolved via slip removal (surplus adjusted)"
                else:
                    if "Resolved via slip removal" not in issue["resolution_note"]:
                        issue["resolution_note"] += " | Resolved via slip removal"
        else:
            if abs(new_variance) > 0.01:
                new_issue = {
                    "issue_id": f"issue-{uuid.uuid4().hex[:8]}",
                    "payment_method": payment_method,
                    "expected_amount": round(expected_amount, 2),
                    "verified_amount": round(category_slips_sum, 2),
                    "variance": new_variance,
                    "status": "UNRESOLVED",
                    "resolved_at": None,
                    "resolution_note": None,
                    "resolution_action": None
                }
                if "issues" not in current_session:
                    current_session["issues"] = []
                current_session["issues"].append(new_issue)
                
        verified_ocr_total = sum(
            (s.get("extracted_amount", 0.0) / 2.0 if s.get("payment_method", "").lower() == "cancel" else s.get("extracted_amount", 0.0))
            for s in current_session.get("uploaded_slips", [])
        )
        current_session["totals"]["verified_ocr"] = round(verified_ocr_total, 2)
        current_session["totals"]["variance"] = round(current_session["totals"]["verified_ocr"] - current_session["totals"]["declared_ledger"], 2)
        

        all_resolved = True

        for i in current_session.get("issues", []):
            if i.get("status") == "UNRESOLVED":
                all_resolved = False
                break
                
        is_balanced = abs(current_session["totals"].get("variance", 0)) <= 0.01
        pending_mismatches = _get_pending_mismatches(current_session.get("date"), current_session.get("sbu", "borella"))
        if all_resolved and is_balanced and pending_mismatches == 0:
            current_session["status"] = "SETTLED" if len(current_session.get("issues", [])) > 0 else "RECONCILED"
        else:
            current_session["status"] = "DISCREPANCY"
            
        current_session["updated_at"] = datetime.now(timezone.utc).isoformat()

    _save_db(db)
    return primary_session


@router.post("/v2/reconciliation/history/{date}/audit-review")
async def add_audit_review(
    date: str,
    issue_id: str = Form(...),
    resolved_amount: float = Form(...),
    resolution_note: str = Form(...),
    file: Optional[UploadFile] = File(None),
    sbu: str = "borella",
    current_user = Depends(get_current_auditor_or_admin)
):
    """
    Auditor specific endpoint to add a partial or full resolution to a discrepancy.
    """
    db = _load_db()
    if sbu == "spareparts":
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu") == sbu and any(iss.get("issue_id") == issue_id for iss in s.get("issues", []))), -1)
    else:
        session_idx = next((i for i, s in enumerate(db) if s.get("date") == date and s.get("sbu", "borella") == sbu), -1)
    
    if session_idx < 0:
        raise HTTPException(status_code=404, detail=f"Session for date '{date}' not found.")
        
    session = db[session_idx]
    issues = session.get("issues", [])
    
    issue = next((i for i in issues if i.get("issue_id") == issue_id), None)
    if not issue:
        raise HTTPException(status_code=404, detail=f"Issue '{issue_id}' not found in this session.")
        
    # Handle optional file upload
    file_url = None
    if file:
        upload_dir = os.path.join(BASE_UPLOADS_DIR, "auditor_evidence", sbu, date)
        os.makedirs(upload_dir, exist_ok=True)
        unique_filename = f"{uuid.uuid4().hex[:8]}_{file.filename}"
        file_path = os.path.join(upload_dir, unique_filename)
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        file_url = f"/api/uploads/auditor_evidence/{sbu}/{date}/{unique_filename}"
        
    if "reviews" not in issue:
        issue["reviews"] = []
        
    review = {
        "review_id": f"rev-{uuid.uuid4().hex[:8]}",
        "resolved_amount": resolved_amount,
        "note": resolution_note,
        "file_url": file_url,
        "auditor": current_user.username,
        "timestamp": datetime.now(timezone.utc).isoformat()
    }
    
    issue["reviews"].append(review)
    
    # Check if fully resolved
    total_resolved = sum(r.get("resolved_amount", 0) for r in issue.get("reviews", []))
    variance = abs(issue.get("variance", 0))
    
    if total_resolved >= variance - 0.01:
        issue["status"] = "RESOLVED"
        issue["resolved_at"] = review["timestamp"]
        issue["resolution_action"] = "AUDITOR_REVIEW"
        
    # Check overall session status
    all_resolved = all(i.get("status") in ("RESOLVED", "VERIFIED") for i in issues)
    if all_resolved and len(issues) > 0:
        session["status"] = "SETTLED"
    else:
        session["status"] = "DISCREPANCY"
        
    session["updated_at"] = datetime.now(timezone.utc).isoformat()
    db[session_idx] = session
    
    _save_db(db)
    
    return {"status": "success", "message": "Issue verified manually.", "session": session}

@router.get("/v2/reconciliation/cancel-mismatches")
async def get_cancel_mismatches(db_session: Session = Depends(get_db)):
    """Fetch pending or reviewed cancel mismatches for auditors."""
    mismatches = db_session.query(CancelMismatchQueue).order_by(CancelMismatchQueue.created_at.desc()).all()
    return [
        {
            "queue_id": item.queue_id,
            "session_date": item.session_date,
            "sbu": item.sbu,
            "branch": item.branch,
            "invoice_id": item.invoice_id,
            "mismatch_note": item.mismatch_note,
            "uploaded_slips": item.uploaded_slips,
            "status": item.status,
            "created_at": item.created_at.isoformat() if item.created_at else None,
            "reviewed_at": item.reviewed_at.isoformat() if item.reviewed_at else None,
            "reviewed_by": item.reviewed_by,
        }
        for item in mismatches
    ]

@router.post("/v2/reconciliation/cancel-mismatches/{queue_id}/resolve")
async def resolve_cancel_mismatch(queue_id: str, username: str = Form(...), db_session: Session = Depends(get_db), approver = Depends(require_approver)):
    """Mark a cancel mismatch as reviewed. Approver roles only."""
    username = approver.username  # trust the token, not the form field
    mismatch = db_session.query(CancelMismatchQueue).filter(CancelMismatchQueue.queue_id == queue_id).first()
    if not mismatch:
        raise HTTPException(status_code=404, detail="Mismatch not found")
    
    mismatch.status = "REVIEWED"
    mismatch.reviewed_at = datetime.now(timezone.utc)
    mismatch.reviewed_by = username
    db_session.commit()
    
    # Check if we should settle the corresponding session
    db = _load_db()
    
    # ── Branch-aware session lookup ──────────────────────────────────────────────
    # For spareparts sessions, mismatch.branch tells us the exact sub-branch
    # (e.g. "maradana") so we can find the correct session via auditor_id.
    # Without this, a generic sbu=="spareparts" match could resolve the wrong session.
    if mismatch.sbu == "spareparts" and mismatch.branch and mismatch.branch != "all":
        session_idx = next(
            (i for i, s in enumerate(db)
             if s.get("date") == mismatch.session_date
             and s.get("sbu") == "spareparts"
             and mismatch.branch in (s.get("auditor_id") or "").lower()),
            -1
        )
        # Fallback: if no branch match found (e.g. legacy session without auditor_id), revert to generic
        if session_idx < 0:
            session_idx = next(
                (i for i, s in enumerate(db)
                 if s.get("date") == mismatch.session_date
                 and s.get("sbu", "borella") == mismatch.sbu),
                -1
            )
    else:
        session_idx = next(
            (i for i, s in enumerate(db)
             if s.get("date") == mismatch.session_date
             and s.get("sbu", "borella") == mismatch.sbu),
            -1
        )
    # ────────────────────────────────────────────────────────────────────────────
    
    if session_idx >= 0:
        session = db[session_idx]
        issues = session.get("issues", [])
        
        # Clean up legacy JSON issue entries (if they exist from before the fix)
        for issue in issues:
            pm = issue.get("payment_method", "").lower()
            if pm.startswith("cancel - ") and mismatch.invoice_id.lower() in pm:
                if issue.get("status") in ("VERIFIED", "UNRESOLVED"):
                    issue["status"] = "RESOLVED"
                    issue["resolution_action"] = "ACCOUNTANT_REVIEWED"
                    issue["resolved_at"] = datetime.now(timezone.utc).isoformat()
        
        all_resolved = True
        if len(issues) > 0:
            all_resolved = all(i.get("status") in ("RESOLVED", "VERIFIED") for i in issues)
        
        # ── Branch-aware pending mismatches count ────────────────────────────────
        # Filter by branch so Borella's pending items don't block Maradana from settling.
        pending_query = db_session.query(CancelMismatchQueue).filter(
            CancelMismatchQueue.session_date == mismatch.session_date,
            CancelMismatchQueue.sbu == mismatch.sbu,
            CancelMismatchQueue.status == "PENDING"
        )
        if mismatch.sbu == "spareparts" and mismatch.branch and mismatch.branch != "all":
            pending_query = pending_query.filter(CancelMismatchQueue.branch == mismatch.branch)
        pending_mismatches = pending_query.count()
        # ────────────────────────────────────────────────────────────────────────
        
        if all_resolved and pending_mismatches == 0:
            if session.get("status") == "DISCREPANCY":
                session["status"] = "SETTLED"
                session["updated_at"] = datetime.now(timezone.utc).isoformat()
                
        db[session_idx] = session
        _save_db(db)

    return {"status": "success", "message": "Marked as reviewed"}


@router.get("/v2/reconciliation/accountant-activity")
async def get_accountant_activity(
    user: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    type: Optional[str] = None,
    current_user = Depends(get_current_user)
):
    """Fund transfers and settlement actions per accountant. Admin / superadmin only."""
    if current_user.role not in ("admin", "superadmin"):
        raise HTTPException(status_code=403, detail="Only Admin or Super Admin can view accountant activity.")

    rows = []
    for s in _load_db():
        sess_date = s.get("date", "")
        sess_sbu = s.get("sbu", "borella")
        for t in (s.get("transfers") or []):
            if t.get("direction") != "OUT":
                continue  # each transfer is stored in both sessions; report it once
            rows.append({
                "type": "TRANSFER",
                "at": t.get("performed_at"),
                "by": t.get("performed_by"),
                "by_name": t.get("performed_by_name"),
                "session_date": sess_date,
                "sbu": sess_sbu,
                "detail": f"Transferred to {t.get('to_date')}: " + ", ".join(
                    f"{str(i.get('method')).upper()} {i.get('amount')}" for i in (t.get("items") or [])),
                "amount": round(sum(float(i.get("amount") or 0) for i in (t.get("items") or [])), 2),
            })
        for issue in (s.get("issues") or []):
            for log in (issue.get("settlement_log") or []):
                rows.append({
                    "type": "SETTLEMENT",
                    "at": log.get("at"),
                    "by": log.get("by"),
                    "by_name": log.get("by_name"),
                    "session_date": sess_date,
                    "sbu": sess_sbu,
                    "detail": f"{issue.get('payment_method')} - {log.get('action')} ({log.get('resulting_status')})",
                    "amount": log.get("amount_added") or 0,
                })

    if user:
        q = user.lower()
        rows = [r for r in rows if q in (r.get("by") or "").lower() or q in (r.get("by_name") or "").lower()]
    if type and type.upper() in ("TRANSFER", "SETTLEMENT"):
        rows = [r for r in rows if r["type"] == type.upper()]
    if start_date:
        rows = [r for r in rows if (r.get("at") or "")[:10] >= start_date]
    if end_date:
        rows = [r for r in rows if (r.get("at") or "")[:10] <= end_date]
    rows.sort(key=lambda r: r.get("at") or "", reverse=True)
    return {"data": rows, "total": len(rows)}
