"""
auditor_review.py
=================
Endpoints for the Auditor Handwriting Review Queue.

When a slip is rejected by the OCR system due to suspected handwriting in
critical fields (Amount, Date, Account No, Reference No, Vehicle No), it is
placed in HandwritingReviewQueue (file kept on disk). The auditor can:
  GET  /api/v2/auditor/handwriting-review-queue             → list PENDING items
  POST /api/v2/auditor/handwriting-review-queue/{id}/accept → accept slip into session
  POST /api/v2/auditor/handwriting-review-queue/{id}/reject → permanently delete
"""

import os
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Form
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.database import get_db, SessionLocal
from app.models import HandwritingReviewQueue, ReconciliationSlip, SalesReconciliationSession
from app.routers.auth import require_approver

router = APIRouter()


# ── Internal session DB helpers (mirrors reconciliation.py pattern) ───────────

def _load_db() -> list:
    db = SessionLocal()
    try:
        sessions = db.query(SalesReconciliationSession).all()
        return [s.session_data for s in sessions if s.session_data]
    finally:
        db.close()


def _save_db(data: list) -> None:
    db = SessionLocal()
    try:
        for record in data:
            date = record.get("date")
            sbu  = record.get("sbu", "borella")
            if not date:
                continue
            if sbu == "spareparts":
                aud_id = (record.get("auditor_id") or "").lower()
                branch = "all"
                if "borella" in aud_id:
                    branch = "borella"
                elif "maradana" in aud_id:
                    branch = "maradana"
                elif "spareparts" in aud_id:
                    branch = "spareparts"
                db_key = f"spareparts_{branch}_{date}"
            else:
                db_key = f"{sbu}_{date}"

            sess = db.query(SalesReconciliationSession).filter(
                SalesReconciliationSession.date == db_key
            ).first()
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


# Keys inside HandwritingReviewQueue.extracted_data that are internal/audit-only
# or normalized into canonical slip fields, so they should not be blindly copied
# onto session["uploaded_slips"].
_INTERNAL_EXTRACTED_KEYS = frozenset({
    "file_path",
    "file_url",
    "amount",
    "invoice_type",
    "uploader_branch",
    "fraud_type",
    "has_handwritten_critical_data",
    "handwritten_fields",
    "has_digital_manipulation",
    "manipulated_fields",
    "has_credit_seal",
    "has_branch_manager_signature",
    "has_technical_consultant_signature",
    "ocr_model_used",
    "ocr_escalation_reasons",
})


def _build_accepted_slip(item: HandwritingReviewQueue, amt_val: float, now_iso: str) -> dict:
    """
    Build the session uploaded_slips dict for an auditor-accepted slip while
    preserving all existing canonical keys, delay/date/branch metadata, and any
    additional OCR-extracted structured fields (e.g. batch_no, terminal_id,
    invoice_no, customer_name, debtor_code, line_items) without exposing
    internal filesystem paths or fraud-audit-only keys.
    """
    extracted = item.extracted_data if isinstance(item.extracted_data, dict) else {}

    new_slip = {
        "slip_id":              item.slip_id,
        "filename":             item.filename,
        "payment_method":       item.payment_method,
        "extracted_amount":     round(amt_val, 2),
        "uploaded_at":          now_iso,
        "url":                  item.file_url,
        "account_no":           extracted.get("account_no"),
        "vehicle_no":           extracted.get("vehicle_no"),
        "reference_no":         extracted.get("reference_no"),
        "file_hash":            item.file_hash,
        "date":                 extracted.get("date"),
        "invoice_id":           extracted.get("invoice_id"),
        "uploader_sbu":         extracted.get("uploader_sbu") or extracted.get("uploader_branch"),
        "is_delayed":           bool(extracted.get("is_delayed", False)),
        "delay_reason":         extracted.get("delay_reason"),
        "is_auditor_accepted":  True,   # Traceability: auditor explicitly approved this
    }

    for key, value in extracted.items():
        if key in _INTERNAL_EXTRACTED_KEYS or key in new_slip:
            continue
        if value is not None:
            new_slip[key] = value

    return new_slip


# ── GET — List pending review items ──────────────────────────────────────────
@router.get("/v2/auditor/handwriting-review-queue")
def list_handwriting_review_queue(
    status: Optional[str] = "PENDING",
    db: Session = Depends(get_db)
):
    """Returns all items in the handwriting review queue. Default: PENDING only."""
    query = db.query(HandwritingReviewQueue)
    if status and status.upper() != "ALL":
        query = query.filter(HandwritingReviewQueue.status == status.upper())
    items = query.order_by(HandwritingReviewQueue.created_at.desc()).all()
    return [
        {
            "queue_id":         item.queue_id,
            "slip_id":          item.slip_id,
            "filename":         item.filename,
            "file_url":         item.file_url,
            "payment_method":   item.payment_method,
            "sbu":              item.sbu,
            "session_date":     item.session_date,
            "suspected_fields": item.suspected_fields or [],
            "extracted_data":   item.extracted_data or {},
            "status":           item.status,
            "created_at":       item.created_at.isoformat() if item.created_at else None,
            "reviewed_at":      item.reviewed_at.isoformat() if item.reviewed_at else None,
            "reviewed_by":      item.reviewed_by,
        }
        for item in items
    ]


# ── POST — Accept a queued slip ───────────────────────────────────────────────
@router.post("/v2/auditor/handwriting-review-queue/{queue_id}/accept")
def accept_handwriting_review(
    queue_id: str,
    reviewed_by: str = Form(...),
    db: Session = Depends(get_db),
    approver = Depends(require_approver)
):
    """
    Auditor accepts the slip as legitimate (no real handwriting).
    The slip is injected into the reconciliation session.
    Variance is recalculated. Session status moves to SETTLED only if
    all issues are resolved AND overall variance == 0.
    """
    reviewed_by = approver.username  # trust the token, not the form field
    item = db.query(HandwritingReviewQueue).filter(
        HandwritingReviewQueue.queue_id == queue_id
    ).first()
    if not item:
        raise HTTPException(status_code=404, detail=f"Queue item '{queue_id}' not found.")
    if item.status != "PENDING":
        raise HTTPException(status_code=400, detail=f"Item is already {item.status}.")

    # ── Locate session ────────────────────────────────────────────────────────
    recon_db = _load_db()
    candidate_indices = [
        i for i, s in enumerate(recon_db)
        if s.get("date") == item.session_date and s.get("sbu") == item.sbu
    ]
    
    session_idx = -1
    if candidate_indices:
        if len(candidate_indices) == 1 or item.sbu != "spareparts":
            session_idx = candidate_indices[0]
        else:
            uploader_branch = (item.extracted_data or {}).get("uploader_branch")
            if uploader_branch:
                for idx in candidate_indices:
                    auditor = (recon_db[idx].get("auditor_id") or "").lower()
                    if uploader_branch in auditor:
                        session_idx = idx
                        break
            
            # Fallback if uploader_branch wasn't recorded or didn't match
            if session_idx == -1:
                pm = item.payment_method.lower()
                for idx in candidate_indices:
                    if any(iss.get("payment_method", "").lower().startswith(pm) for iss in recon_db[idx].get("issues", [])):
                        session_idx = idx
                        break
                if session_idx == -1:
                    for idx in candidate_indices:
                        if any(inv.get("allocations", {}).get(pm, 0.0) > 0 for inv in recon_db[idx].get("breakdown", [])):
                            session_idx = idx
                            break
                if session_idx == -1:
                    session_idx = candidate_indices[0]

    # ── Parse extracted amount ────────────────────────────────────────────────
    extracted = item.extracted_data or {}
    raw_amt = extracted.get("amount")
    try:
        amt_val = float(str(raw_amt).replace(",", "")) if raw_amt is not None else 0.0
    except (ValueError, TypeError):
        amt_val = 0.0

    now_iso = datetime.now(timezone.utc).isoformat()

    new_slip = _build_accepted_slip(item, amt_val, now_iso)

    final_session_status = "SESSION_NOT_FOUND"

    if session_idx >= 0:
        session = recon_db[session_idx]

        # 1. Inject the slip
        if "uploaded_slips" not in session:
            session["uploaded_slips"] = []
        session["uploaded_slips"].append(new_slip)

        payment_method = item.payment_method.lower()
        issues = session.get("issues", [])

        # 2. Recalculate this payment method's total from all slips
        category_sum = sum(
            s.get("extracted_amount", 0.0)
            for s in session["uploaded_slips"]
            if s.get("payment_method", "").lower() == payment_method
        )
        expected_amount = sum(
            inv.get("allocations", {}).get(payment_method, 0.0)
            for inv in session.get("breakdown", [])
        )
        new_variance = round(category_sum - expected_amount, 2)

        # 3. Update or create the relevant issue
        issue = next(
            (iss for iss in issues
             if iss.get("payment_method", "").lower() == payment_method
             or iss.get("payment_method", "").lower().startswith(f"{payment_method} -")),
            None
        )
        if issue:
            issue["verified_amount"] = round(category_sum, 2)
            issue["variance"] = new_variance
            if abs(new_variance) <= 0.01:
                issue["variance"] = 0.0
                issue["status"] = "RESOLVED"
                issue["resolved_at"] = now_iso
                issue["resolution_action"] = "AUDITOR_ACCEPTED_SLIP"
                issue["resolution_note"] = (
                    f"Slip accepted by auditor '{reviewed_by}' after handwriting review."
                )
            else:
                # Slip accepted but doesn't fully cover the variance
                issue["status"] = "UNRESOLVED"
        else:
            if abs(new_variance) > 0.01:
                issues.append({
                    "issue_id":         f"issue-{uuid.uuid4().hex[:8]}",
                    "payment_method":   payment_method,
                    "expected_amount":  round(expected_amount, 2),
                    "verified_amount":  round(category_sum, 2),
                    "variance":         new_variance,
                    "status":           "UNRESOLVED",
                    "resolved_at":      None,
                    "resolution_note":  None,
                    "resolution_action": None
                })
            session["issues"] = issues

        # 4. Recalculate overall verified_ocr total
        verified_ocr_total = sum(
            s.get("extracted_amount", 0.0)
            for s in session["uploaded_slips"]
            if s.get("payment_method", "").lower() != "cancel"
        )
        if "totals" in session:
            session["totals"]["verified_ocr"] = round(verified_ocr_total, 2)
            declared = session["totals"].get("declared_ledger", 0.0)
            session["totals"]["variance"] = round(verified_ocr_total - declared, 2)

        # 5. Re-evaluate session status
        unresolved = [iss for iss in session.get("issues", []) if iss.get("status") == "UNRESOLVED"]
        overall_variance = abs(session.get("totals", {}).get("variance", 1))
        if not unresolved and overall_variance <= 0.01:
            session["status"] = "SETTLED"
        else:
            session["status"] = "DISCREPANCY"

        session["updated_at"] = now_iso
        recon_db[session_idx] = session
        _save_db(recon_db)
        final_session_status = session["status"]

    # ── Register in global ReconciliationSlip table (duplicate prevention) ───
    try:
        rec_slip = ReconciliationSlip(
            slip_id=item.slip_id,
            reference_no=extracted.get("reference_no"),
            amount=round(amt_val, 2),
            extracted_data={
                **extracted,
                "file_url":            item.file_url,
                "file_hash":           item.file_hash,
                "sbu":                 item.sbu,
                "payment_method":      item.payment_method,
                "is_auditor_accepted": True
            }
        )
        db.add(rec_slip)
    except Exception as e:
        print(f"Warning: Could not register ReconciliationSlip for auditor-accepted slip: {e}")

    # ── Mark queue item as ACCEPTED ───────────────────────────────────────────
    item.status      = "ACCEPTED"
    item.reviewed_at = datetime.now(timezone.utc)
    item.reviewed_by = reviewed_by
    db.commit()

    return {
        "status":         "success",
        "message":        f"Slip accepted. Injected into session {item.session_date} ({item.sbu}).",
        "session_status": final_session_status,
        "slip_id":        item.slip_id
    }


# ── POST — Permanently reject a queued slip ──────────────────────────────────
@router.post("/v2/auditor/handwriting-review-queue/{queue_id}/reject")
def reject_handwriting_review(
    queue_id: str,
    reviewed_by: str = Form(...),
    db: Session = Depends(get_db),
    approver = Depends(require_approver)
):
    """
    Auditor confirms handwriting is real and permanently rejects the slip.
    File is deleted from disk. Session is NOT changed.
    """
    reviewed_by = approver.username  # trust the token, not the form field
    item = db.query(HandwritingReviewQueue).filter(
        HandwritingReviewQueue.queue_id == queue_id
    ).first()
    if not item:
        raise HTTPException(status_code=404, detail=f"Queue item '{queue_id}' not found.")
    if item.status != "PENDING":
        raise HTTPException(status_code=400, detail=f"Item is already {item.status}.")

    # Physically delete the file
    if item.file_path and os.path.exists(item.file_path):
        try:
            os.remove(item.file_path)
        except Exception as e:
            print(f"Warning: Could not delete file {item.file_path}: {e}")

    item.status      = "REJECTED"
    item.reviewed_at = datetime.now(timezone.utc)
    item.reviewed_by = reviewed_by
    db.commit()

    return {
        "status":   "success",
        "message":  f"Slip permanently rejected and deleted by '{reviewed_by}'.",
        "queue_id": queue_id
    }
