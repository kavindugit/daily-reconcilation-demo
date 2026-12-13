"""
daily_slips.py
==============
Read-only Sales Summary Daily Slips API for webERP posting automation and
accounting/reconciliation workflows.

Endpoint:
  GET /api/v2/reconciliation/daily-slips?date=YYYY-MM-DD&branch=<branch>

Authentication (dual):
  - X-API-Key header matching DAILY_SLIPS_API_KEY (or ERP_AUTOMATION_API_KEY) env var
  - OR standard Authorization: Bearer <JWT> token (with branch-level RBAC)
"""

import os
import secrets
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Security, status
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import auth as auth_utils
from app import models
from app.database import get_db
from app.models import (
    CancelMismatchQueue,
    HandwritingReviewQueue,
    ReconciliationSlip,
    SalesReconciliationSession,
)
from app.routers.auth import FULL_ACCESS_ROLES
from app.services.ocr_service import normalize_slip_date

router = APIRouter()

# ---------------------------------------------------------------------------
# Branch Resolution (Single `branch` parameter)
# ---------------------------------------------------------------------------

# Maps accepted query values -> (sbu, sub_branch, canonical_branch)
BRANCH_ALIASES: Dict[str, Tuple[str, Optional[str], str]] = {
    "borella": ("borella", None, "borella"),
    "maradana": ("maradana", None, "maradana"),
    "panchikawaththa": ("panchikawaththa", None, "panchikawaththa"),
    "panchikawatta": ("panchikawaththa", None, "panchikawaththa"),
    "spareparts": ("spareparts", "spareparts", "spareparts"),
    "spareparts_spareparts": ("spareparts", "spareparts", "spareparts"),
    "spareparts_borella": ("spareparts", "borella", "spareparts_borella"),
    "spareparts_maradana": ("spareparts", "maradana", "spareparts_maradana"),
}

VALID_BRANCHES = (
    "borella",
    "maradana",
    "panchikawaththa",
    "spareparts",
    "spareparts_borella",
    "spareparts_maradana",
)


def resolve_branch(branch_raw: str) -> Tuple[str, Optional[str], str]:
    key = (branch_raw or "").strip().lower().replace("-", "_").replace(" ", "_")
    resolved = BRANCH_ALIASES.get(key)
    if not resolved:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid branch '{branch_raw}'. Valid values: {', '.join(VALID_BRANCHES)}",
        )
    return resolved


# ---------------------------------------------------------------------------
# Dual Authentication: X-API-Key OR Bearer JWT
# ---------------------------------------------------------------------------

_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)
_bearer_scheme = HTTPBearer(auto_error=False)


def _get_configured_api_keys() -> List[str]:
    keys: List[str] = []
    for env_name in ("DAILY_SLIPS_API_KEY", "ERP_AUTOMATION_API_KEY"):
        raw = os.getenv(env_name, "").strip()
        if raw:
            for part in raw.split(","):
                k = part.strip()
                if k:
                    keys.append(k)
    return keys


def verify_daily_slips_auth(
    api_key: Optional[str] = Security(_api_key_header),
    bearer: Optional[HTTPAuthorizationCredentials] = Security(_bearer_scheme),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """
    Authenticate caller via either:
      1. X-API-Key header (automation bots — full read access across branches)
      2. Authorization: Bearer <JWT> (logged-in users — role/branch RBAC enforced)
    """
    if api_key is not None and api_key.strip() != "":
        configured_keys = _get_configured_api_keys()
        if configured_keys and any(
            secrets.compare_digest(api_key.strip(), expected) for expected in configured_keys
        ):
            return {"auth_type": "api_key", "username": None, "role": "api_key", "full_access": True}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid X-API-Key.",
        )

    if bearer and bearer.credentials:
        credentials_exception = HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )
        try:
            payload = jwt.decode(
                bearer.credentials,
                auth_utils.SECRET_KEY,
                algorithms=[auth_utils.ALGORITHM],
            )
            username: Optional[str] = payload.get("sub")
            if not username:
                raise credentials_exception
        except JWTError:
            raise credentials_exception

        user = db.query(models.User).filter(models.User.username == username).first()
        if not user:
            raise credentials_exception

        return {
            "auth_type": "jwt",
            "username": user.username,
            "role": user.role,
            "full_access": user.role in FULL_ACCESS_ROLES,
        }

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required. Provide a valid Authorization Bearer token or X-API-Key header.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _enforce_branch_access(auth_ctx: Dict[str, Any], sbu: str, sub_branch: Optional[str]) -> None:
    if auth_ctx.get("full_access"):
        return
    username = (auth_ctx.get("username") or "").strip().lower()
    user_branch = username.split("@")[0] if "@" in username else username
    if user_branch == "panchikawatta":
        user_branch = "panchikawaththa"

    allowed = False
    if sbu == "spareparts":
        allowed = (sub_branch == user_branch)
    else:
        allowed = (sbu == user_branch)

    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to access slips for this branch.",
        )


# ---------------------------------------------------------------------------
# Response Schemas
# ---------------------------------------------------------------------------

class CategorySummary(BaseModel):
    declared_sales: float
    slips_total: float
    surplus_transfer_net: float
    reconciled_total: float
    variance: float
    slip_count: int


class CancelSummary(BaseModel):
    declared_cancel: float
    slip_count: int
    cancelled_invoice_count: int


class CashSlipItem(BaseModel):
    slip_id: str
    amount: float
    slip_date: Optional[str] = None
    destination_account_no: Optional[str] = None
    reference_no: Optional[str] = None
    remarks: Optional[str] = None
    file_url: Optional[str] = None
    is_delayed: bool = False
    delay_reason: Optional[str] = None
    is_settlement: bool = False
    is_auditor_accepted: bool = False


class CardSlipItem(BaseModel):
    slip_id: str
    amount: float
    slip_date: Optional[str] = None
    merchant_id: Optional[str] = None
    terminal_id: Optional[str] = None
    batch_no: Optional[str] = None
    file_url: Optional[str] = None
    is_delayed: bool = False
    delay_reason: Optional[str] = None
    is_settlement: bool = False
    is_auditor_accepted: bool = False


class CreditLineItem(BaseModel):
    item_code: Optional[str] = None
    description: Optional[str] = None
    qty: Optional[float] = None
    unit_price: Optional[float] = None
    amount: Optional[float] = None


class CreditSlipItem(BaseModel):
    slip_id: str
    invoice_no: Optional[str] = None
    invoice_id: Optional[str] = None
    slip_date: Optional[str] = None
    amount: float
    customer_name: Optional[str] = None
    customer_phone: Optional[str] = None
    debtor_code: Optional[str] = None
    vehicle_no: Optional[str] = None
    supervisor: Optional[str] = None
    po_ref: Optional[str] = None
    line_items: Optional[List[CreditLineItem]] = None
    file_url: Optional[str] = None
    is_delayed: bool = False
    delay_reason: Optional[str] = None
    is_settlement: bool = False
    is_auditor_accepted: bool = False


class CancelSlipItem(BaseModel):
    slip_id: str
    invoice_id: Optional[str] = None
    invoice_no: Optional[str] = None
    slip_date: Optional[str] = None
    amount: float
    vehicle_no: Optional[str] = None
    reference_no: Optional[str] = None
    file_url: Optional[str] = None
    is_delayed: bool = False
    delay_reason: Optional[str] = None
    is_settlement: bool = False
    is_auditor_accepted: bool = False


class CashCategoryBlock(BaseModel):
    summary: CategorySummary
    slips: List[CashSlipItem]


class CardCategoryBlock(BaseModel):
    summary: CategorySummary
    slips: List[CardSlipItem]


class CreditCategoryBlock(BaseModel):
    summary: CategorySummary
    slips: List[CreditSlipItem]


class CancelCategoryBlock(BaseModel):
    summary: CancelSummary
    slips: List[CancelSlipItem]


class DailySlipsCategories(BaseModel):
    cash: CashCategoryBlock
    card: CardCategoryBlock
    amex: CardCategoryBlock
    credit: CreditCategoryBlock
    cancel: CancelCategoryBlock


class DailySlipsTotals(BaseModel):
    expected_revenue: float
    declared_sales: float
    real_slips_total: float
    surplus_transfer_net: float
    reconciled_total: float
    variance: float


class DailySlipsResponse(BaseModel):
    date: str
    branch: str
    sbu: str
    sub_branch: Optional[str] = None
    session_status: str
    submission_status: Optional[str] = None
    pending_review_count: int
    pending_cancel_mismatches: int
    is_ready_for_erp: bool
    totals: DailySlipsTotals
    categories: DailySlipsCategories


# ---------------------------------------------------------------------------
# Internal Helpers
# ---------------------------------------------------------------------------

def _is_surplus_transfer(slip: dict) -> bool:
    sid = str(slip.get("slip_id") or "")
    return sid.startswith("transfer-out-") or sid.startswith("transfer-in-")


def _is_virtual_settlement(slip: dict) -> bool:
    sid = str(slip.get("slip_id") or "")
    return sid.startswith("settle-virtual-") and not slip.get("url")


def _normalize_payment_method(raw: Optional[str]) -> str:
    pm = str(raw or "").strip().lower()
    if " - " in pm:
        pm = pm.split(" - ")[0].strip()
    if pm == "debit":
        return "card"
    return pm


def _safe_float(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        return round(float(str(val).replace(",", "")), 2)
    except (ValueError, TypeError):
        return default


def _find_session(
    db: Session, target_date: str, sbu: str, sub_branch: Optional[str]
) -> Optional[dict]:
    """Locate the exact SalesReconciliationSession JSON for (date, sbu, sub_branch)."""
    if sbu == "spareparts":
        preferred_keys = [f"spareparts_{sub_branch}_{target_date}"]
        if sub_branch == "spareparts":
            preferred_keys.append(f"spareparts_all_{target_date}")
    else:
        preferred_keys = [f"{sbu}_{target_date}", target_date]
        if sbu == "panchikawaththa":
            preferred_keys.insert(1, f"panchikawatta_{target_date}")

    # 1. Fast indexed lookup by primary key pattern
    for key in preferred_keys:
        row = (
            db.query(SalesReconciliationSession)
            .filter(SalesReconciliationSession.date == key)
            .first()
        )
        if row and isinstance(row.session_data, dict):
            sd = row.session_data
            if key == target_date and (sd.get("sbu") or "borella") != sbu:
                continue
            return sd

    # 2. Fallback scan for legacy keys / auditor_id matching
    all_rows = db.query(SalesReconciliationSession).all()
    for row in all_rows:
        sd = row.session_data
        if not isinstance(sd, dict):
            continue
        if sd.get("date") != target_date:
            continue
        if (sd.get("sbu") or "borella").lower() != sbu:
            continue
        if sbu != "spareparts":
            return sd
        aud = (sd.get("auditor_id") or "").lower()
        submitted = [str(b).lower() for b in (sd.get("submitted_branches") or [])]
        if sub_branch and (sub_branch in aud or sub_branch in submitted):
            return sd

    return None


def _load_recon_slip_map(db: Session, slips: List[dict]) -> Dict[str, dict]:
    """Batch-fetch ReconciliationSlip.extracted_data for enrichment of legacy/committed slips."""
    slip_ids = [
        str(s["slip_id"])
        for s in slips
        if s.get("slip_id") and not _is_surplus_transfer(s) and not _is_virtual_settlement(s)
    ]
    if not slip_ids:
        return {}
    rows = (
        db.query(ReconciliationSlip)
        .filter(ReconciliationSlip.slip_id.in_(slip_ids))
        .all()
    )
    return {
        r.slip_id: r.extracted_data
        for r in rows
        if isinstance(r.extracted_data, dict)
    }


def _count_pending_reviews(
    db: Session, target_date: str, sbu: str, sub_branch: Optional[str]
) -> int:
    rows = (
        db.query(HandwritingReviewQueue)
        .filter(
            HandwritingReviewQueue.session_date == target_date,
            HandwritingReviewQueue.sbu == sbu,
            HandwritingReviewQueue.status == "PENDING",
        )
        .all()
    )
    if sbu != "spareparts" or not sub_branch:
        return len(rows)

    count = 0
    for r in rows:
        ext = r.extracted_data if isinstance(r.extracted_data, dict) else {}
        up_branch = str(ext.get("uploader_branch") or ext.get("uploader_sbu") or "").strip().lower()
        # Include exact sub-branch matches and unassigned spareparts queue items (conservative readiness)
        if not up_branch or up_branch == sub_branch:
            count += 1
    return count


def _count_pending_cancel_mismatches(
    db: Session, target_date: str, sbu: str, sub_branch: Optional[str]
) -> int:
    q = db.query(CancelMismatchQueue).filter(
        CancelMismatchQueue.session_date == target_date,
        CancelMismatchQueue.sbu == sbu,
        CancelMismatchQueue.status == "PENDING",
    )
    if sbu == "spareparts" and sub_branch:
        q = q.filter(CancelMismatchQueue.branch == sub_branch)
    return q.count()


def _merge_slip_data(slip: dict, recon_ext: Optional[dict]) -> dict:
    """Merge session slip dict with fallback OCR fields from ReconciliationSlip."""
    merged = dict(slip)
    if recon_ext:
        for key in (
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
            "vehicle_no",
            "supervisor",
            "po_ref",
            "line_items",
            "reference_no",
            "account_no",
        ):
            if merged.get(key) is None and recon_ext.get(key) is not None:
                merged[key] = recon_ext[key]
    return merged


def _build_line_items(raw_items: Any) -> Optional[List[CreditLineItem]]:
    if not isinstance(raw_items, list) or not raw_items:
        return None
    out: List[CreditLineItem] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        out.append(
            CreditLineItem(
                item_code=item.get("item_code") or item.get("stock_code") or item.get("code"),
                description=item.get("description") or item.get("name"),
                qty=_safe_float(item.get("qty"), 1.0) if item.get("qty") is not None else None,
                unit_price=_safe_float(item.get("unit_price")) if item.get("unit_price") is not None else None,
                amount=_safe_float(item.get("amount")) if item.get("amount") is not None else None,
            )
        )
    return out or None


def _build_category_summary(
    declared: float,
    real_slips: List[Any],
    surplus_transfer_net: float,
) -> CategorySummary:
    slips_total = round(sum(s.amount for s in real_slips), 2)
    transfer_net = round(surplus_transfer_net, 2)
    reconciled_total = round(slips_total + transfer_net, 2)
    declared_clean = round(declared, 2)
    return CategorySummary(
        declared_sales=declared_clean,
        slips_total=slips_total,
        surplus_transfer_net=transfer_net,
        reconciled_total=reconciled_total,
        variance=round(reconciled_total - declared_clean, 2),
        slip_count=len(real_slips),
    )


# ---------------------------------------------------------------------------
# Endpoint
# ---------------------------------------------------------------------------

@router.get(
    "/v2/reconciliation/daily-slips",
    response_model=DailySlipsResponse,
    summary="Get categorized daily sales slips by date and branch",
)
def get_daily_slips(
    date: str = Query(..., description="Sales session date in YYYY-MM-DD format (e.g. 2026-12-08)"),
    branch: str = Query(
        ...,
        description=(
            "Branch identifier: borella, maradana, panchikawaththa, spareparts, "
            "spareparts_borella, spareparts_maradana"
        ),
    ),
    auth_ctx: Dict[str, Any] = Depends(verify_daily_slips_auth),
    db: Session = Depends(get_db),
):
    """
    Returns all accepted sales reconciliation slips for a given date and branch,
    categorized into cash, card, amex, credit, and cancel.

    - Surplus transfers between dates are excluded from postable `slips` arrays and
      summarized in each category's `summary.surplus_transfer_net`.
    - Pending/rejected fraud-review queue slips are never included; `pending_review_count`
      and `is_ready_for_erp` indicate whether the day is finalized and safe for ERP posting.
    """
    try:
        datetime.strptime(date.strip(), "%Y-%m-%d")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")

    target_date = date.strip()
    sbu, sub_branch, canonical_branch = resolve_branch(branch)
    _enforce_branch_access(auth_ctx, sbu, sub_branch)

    session = _find_session(db, target_date, sbu, sub_branch)
    if not session:
        raise HTTPException(
            status_code=404,
            detail=f"No reconciliation session found for date '{target_date}' and branch '{canonical_branch}'.",
        )

    breakdown = session.get("breakdown") or []
    raw_slips = session.get("uploaded_slips") or []
    recon_map = _load_recon_slip_map(db, raw_slips)

    # 1. Declared sales per category from daily invoice breakdown
    declared = {"cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0, "cancel": 0.0}
    expected_revenue = 0.0
    for inv in breakdown:
        if not isinstance(inv, dict):
            continue
        expected_revenue += _safe_float(inv.get("total_amount"))
        alloc = inv.get("allocations") or {}
        for cat in declared:
            declared[cat] += _safe_float(alloc.get(cat))

    # 2. Partition slips into categories; keep surplus transfers out of postable slip lists
    surplus_net = {"cash": 0.0, "card": 0.0, "amex": 0.0, "credit": 0.0}
    cash_slips: List[CashSlipItem] = []
    card_slips: List[CardSlipItem] = []
    amex_slips: List[CardSlipItem] = []
    credit_slips: List[CreditSlipItem] = []
    cancel_slips: List[CancelSlipItem] = []

    for raw_slip in raw_slips:
        if not isinstance(raw_slip, dict):
            continue
        if _is_virtual_settlement(raw_slip):
            continue

        cat = _normalize_payment_method(raw_slip.get("payment_method"))
        amt = _safe_float(raw_slip.get("extracted_amount"))

        if _is_surplus_transfer(raw_slip):
            if cat in surplus_net:
                surplus_net[cat] += amt
            continue

        slip = _merge_slip_data(raw_slip, recon_map.get(str(raw_slip.get("slip_id") or "")))
        slip_date = normalize_slip_date(slip.get("slip_date") or slip.get("date"))
        common_flags = {
            "file_url": slip.get("url") or slip.get("file_url"),
            "is_delayed": bool(slip.get("is_delayed", False)),
            "delay_reason": slip.get("delay_reason"),
            "is_settlement": bool(slip.get("is_settlement", False)),
            "is_auditor_accepted": bool(slip.get("is_auditor_accepted", False)),
        }

        if cat == "cash":
            cash_slips.append(
                CashSlipItem(
                    slip_id=str(slip.get("slip_id") or ""),
                    amount=amt,
                    slip_date=slip_date,
                    destination_account_no=slip.get("account_no"),
                    reference_no=slip.get("reference_no"),
                    remarks=slip.get("remarks") or slip.get("description"),
                    **common_flags,
                )
            )
        elif cat == "card":
            card_slips.append(
                CardSlipItem(
                    slip_id=str(slip.get("slip_id") or ""),
                    amount=amt,
                    slip_date=slip_date,
                    merchant_id=slip.get("account_no"),
                    terminal_id=slip.get("terminal_id"),
                    batch_no=slip.get("batch_no") or slip.get("reference_no"),
                    **common_flags,
                )
            )
        elif cat == "amex":
            amex_slips.append(
                CardSlipItem(
                    slip_id=str(slip.get("slip_id") or ""),
                    amount=amt,
                    slip_date=slip_date,
                    merchant_id=slip.get("account_no"),
                    terminal_id=slip.get("terminal_id"),
                    batch_no=slip.get("batch_no") or slip.get("reference_no"),
                    **common_flags,
                )
            )
        elif cat == "credit":
            credit_slips.append(
                CreditSlipItem(
                    slip_id=str(slip.get("slip_id") or ""),
                    invoice_no=slip.get("invoice_no"),
                    invoice_id=slip.get("invoice_id"),
                    slip_date=slip_date,
                    amount=amt,
                    customer_name=slip.get("customer_name"),
                    customer_phone=slip.get("customer_phone"),
                    debtor_code=slip.get("debtor_code"),
                    vehicle_no=slip.get("vehicle_no"),
                    supervisor=slip.get("supervisor"),
                    po_ref=slip.get("po_ref"),
                    line_items=_build_line_items(slip.get("line_items")),
                    **common_flags,
                )
            )
        elif cat == "cancel":
            cancel_slips.append(
                CancelSlipItem(
                    slip_id=str(slip.get("slip_id") or ""),
                    invoice_id=slip.get("invoice_id"),
                    invoice_no=slip.get("invoice_no"),
                    slip_date=slip_date,
                    amount=amt,
                    vehicle_no=slip.get("vehicle_no"),
                    reference_no=slip.get("reference_no"),
                    **common_flags,
                )
            )

    cash_summary = _build_category_summary(declared["cash"], cash_slips, surplus_net["cash"])
    card_summary = _build_category_summary(declared["card"], card_slips, surplus_net["card"])
    amex_summary = _build_category_summary(declared["amex"], amex_slips, surplus_net["amex"])
    credit_summary = _build_category_summary(declared["credit"], credit_slips, surplus_net["credit"])

    cancelled_inv_ids = {
        s.invoice_id or s.reference_no
        for s in cancel_slips
        if (s.invoice_id or s.reference_no)
    }
    cancel_summary = CancelSummary(
        declared_cancel=round(declared["cancel"], 2),
        slip_count=len(cancel_slips),
        cancelled_invoice_count=len(cancelled_inv_ids),
    )

    session_status = str(session.get("status") or "DRAFT")
    pending_review_count = _count_pending_reviews(db, target_date, sbu, sub_branch)
    pending_cancel_mismatches = _count_pending_cancel_mismatches(db, target_date, sbu, sub_branch)
    is_ready_for_erp = (
        session_status in ("RECONCILED", "SETTLED")
        and pending_review_count == 0
    )

    total_declared = round(
        cash_summary.declared_sales
        + card_summary.declared_sales
        + amex_summary.declared_sales
        + credit_summary.declared_sales,
        2,
    )
    total_real_slips = round(
        cash_summary.slips_total
        + card_summary.slips_total
        + amex_summary.slips_total
        + credit_summary.slips_total,
        2,
    )
    total_transfer_net = round(
        cash_summary.surplus_transfer_net
        + card_summary.surplus_transfer_net
        + amex_summary.surplus_transfer_net
        + credit_summary.surplus_transfer_net,
        2,
    )
    total_reconciled = round(total_real_slips + total_transfer_net, 2)

    return DailySlipsResponse(
        date=target_date,
        branch=canonical_branch,
        sbu=sbu,
        sub_branch=sub_branch,
        session_status=session_status,
        submission_status=session.get("submission_status"),
        pending_review_count=pending_review_count,
        pending_cancel_mismatches=pending_cancel_mismatches,
        is_ready_for_erp=is_ready_for_erp,
        totals=DailySlipsTotals(
            expected_revenue=round(expected_revenue, 2),
            declared_sales=total_declared,
            real_slips_total=total_real_slips,
            surplus_transfer_net=total_transfer_net,
            reconciled_total=total_reconciled,
            variance=round(total_reconciled - total_declared, 2),
        ),
        categories=DailySlipsCategories(
            cash=CashCategoryBlock(summary=cash_summary, slips=cash_slips),
            card=CardCategoryBlock(summary=card_summary, slips=card_slips),
            amex=CardCategoryBlock(summary=amex_summary, slips=amex_slips),
            credit=CreditCategoryBlock(summary=credit_summary, slips=credit_slips),
            cancel=CancelCategoryBlock(summary=cancel_summary, slips=cancel_slips),
        ),
    )
