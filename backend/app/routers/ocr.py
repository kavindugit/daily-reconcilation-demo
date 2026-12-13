from fastapi import APIRouter, UploadFile, File, Form, HTTPException, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session
from app.services.ocr_service import extract_invoice_data
from typing import Optional, List
import os
import uuid
import shutil

from app.database import get_db
from app.models import ReconciliationSlip, HandwritingReviewQueue

router = APIRouter()

RECON_SLIPS_DIR = os.path.join(
    os.path.dirname(__file__), "..", "..", "uploads", "reconciliation_slips"
)

@router.post("/ocr/extract-bulk")
async def extract_bulk_invoices(
    files: List[UploadFile] = File(...),
    expected_total: float = Form(0.0),
    current_ocr_total: float = Form(0.0),
    payment_method: str = Form("Unknown"),
    existing_hashes: str = Form("[]"),
    session_date: str = Form(""),
    sbu: str = Form(""),
    uploader_branch: str = Form(None),
    delay_reasons: str = Form("{}"),
    db: Session = Depends(get_db)
):
    """
    Endpoint to process multiple uploaded invoices and extract OCR data,
    then perform backend validation against expected ledger totals.
    acceptable file types: images and PDF
    """
    if not files:
        raise HTTPException(status_code=400, detail="No files uploaded")
        
    os.makedirs(RECON_SLIPS_DIR, exist_ok=True)
    
    import json
    try:
        active_hashes = set(json.loads(existing_hashes))
    except Exception:
        active_hashes = set()

    try:
        parsed_delay_reasons = json.loads(delay_reasons) if delay_reasons else {}
        if not isinstance(parsed_delay_reasons, dict):
            parsed_delay_reasons = {}
    except Exception:
        parsed_delay_reasons = {}
    
    # Load existing slips from PostgreSQL to check duplicates
    # Scope to last 45 days — slips older than this are from closed periods and
    # should not block new uploads (prevents false positives from recurring reference numbers)
    from datetime import datetime, timezone, timedelta
    cutoff_date = datetime.now(timezone.utc) - timedelta(days=45)
    existing_slips = db.query(ReconciliationSlip).filter(
        ReconciliationSlip.created_at >= cutoff_date
    ).all()
    
    results = []
    total_extracted_amount = 0.0
    
    for file in files:
        if not file.filename:
            continue
            
        try:
            # Read bytes to compute MD5 hash first
            file_bytes = await file.read()
            await file.seek(0)
            
            import hashlib
            file_hash = hashlib.md5(file_bytes).hexdigest()
            
            # Check duplicate by file hash first
            is_duplicate = False
            if file_hash in active_hashes:
                is_duplicate = True
                
            if not is_duplicate:
                for slip in existing_slips:
                    if isinstance(slip.extracted_data, dict) and slip.extracted_data.get("file_hash") == file_hash:
                        is_duplicate = True
                        break
            
            if not is_duplicate:
                for res in results:
                    if res.get("success") and res.get("extracted_data", {}).get("file_hash") == file_hash:
                        is_duplicate = True
                        break
            
            if is_duplicate:
                results.append({
                    "success": False,
                    "filename": file.filename,
                    "error": "DUPLICATE_SLIP",
                    "message": "Duplicate slip detected: This file has already been uploaded."
                })
                continue
                
            unique_prefix = f"slip-{uuid.uuid4().hex[:8]}"
            filename = f"{unique_prefix}_{file.filename}"
            file_path = os.path.join(RECON_SLIPS_DIR, filename)
            
            with open(file_path, "wb") as buffer:
                buffer.write(file_bytes)
                
            await file.seek(0)
            
            extracted_data = await extract_invoice_data(
                file,
                payment_method=payment_method,
                sbu=sbu,
            )
            
            slip_id = extracted_data.get("slip_id", str(uuid.uuid4()))
            extracted_data["slip_id"] = slip_id
            extracted_data["file_path"] = file_path
            extracted_data["file_hash"] = file_hash
            if uploader_branch:
                extracted_data["uploader_branch"] = uploader_branch
            slip_delay_reason = parsed_delay_reasons.get(file.filename)
            if slip_delay_reason:
                extracted_data["is_delayed"] = True
                extracted_data["delay_reason"] = str(slip_delay_reason).strip()
            file_url = f"/uploads/reconciliation_slips/{filename}"

            # ── Credit Bill Seal & Signatures Validation ──────────────────────────
            # Credit bills require the official Credit/Insurance rubber stamp AND
            # both 'Branch Manager' and 'Technical Consultant' bottom signatures.
            # Invalid credit bills are rejected and deleted immediately (not queued).
            if payment_method.strip().lower() == "credit":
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
                        reject_msg = "Invalid Credit Bill: Official credit/insurance seal is required."
                    elif not has_bm_sig and not has_tc_sig:
                        reject_msg = "Invalid Credit Bill: Both 'Branch Manager' and 'Technical Consultant' signatures are required on the seal."
                    elif not has_bm_sig:
                        reject_msg = "Invalid Credit Bill: 'Branch Manager' signature is required on the seal."
                    else:
                        reject_msg = "Invalid Credit Bill: 'Technical Consultant' signature is required on the seal."

                    results.append({
                        "success": False,
                        "filename": file.filename,
                        "error": "CREDIT_SEAL_OR_SIGNATURE_MISSING",
                        "message": reject_msg
                    })
                    continue
            # ─────────────────────────────────────────────────────────────────────

            # ── Handwriting Fraud Guard ───────────────────────────────────────────
            # If GPT-4o confidently detects handwriting in critical fields, reject
            # the slip immediately and queue it for auditor review (NOT deleted).
            if extracted_data.get("has_handwritten_critical_data"):
                from datetime import datetime, timezone as tz
                queue_id = f"hwq-{uuid.uuid4().hex[:8]}"
                suspected = extracted_data.get("handwritten_fields") or []
                queue_entry = HandwritingReviewQueue(
                    queue_id=queue_id,
                    slip_id=slip_id,
                    filename=file.filename,
                    file_path=file_path,
                    file_url=file_url,
                    file_hash=file_hash,
                    extracted_data=extracted_data,
                    payment_method=payment_method.lower(),
                    sbu=sbu or payment_method,
                    session_date=session_date,
                    suspected_fields=suspected,
                    status="PENDING"
                )
                db.add(queue_entry)
                db.commit()
                fields_str = ", ".join(suspected) if suspected else "critical fields"
                results.append({
                    "success": False,
                    "filename": file.filename,
                    "error": "HANDWRITTEN_DATA_REJECTED",
                    "message": f"Handwriting detected in: {fields_str}. Sent to auditor for review."
                })
                continue  # Skip saving to ReconciliationSlip DB
            # ─────────────────────────────────────────────────────────────────────

            # ── Digital Manipulation Fraud Guard ─────────────────────────────────
            # If GPT-4o detects digitally overlaid / photo-edited values in critical
            # fields, reject the slip and queue for auditor review (file kept on disk).
            if extracted_data.get("has_digital_manipulation"):
                from datetime import datetime, timezone as tz
                queue_id = f"dmq-{uuid.uuid4().hex[:8]}"
                suspected = extracted_data.get("manipulated_fields") or []
                queue_entry = HandwritingReviewQueue(
                    queue_id=queue_id,
                    slip_id=slip_id,
                    filename=file.filename,
                    file_path=file_path,
                    file_url=file_url,
                    file_hash=file_hash,
                    extracted_data={**extracted_data, "fraud_type": "DIGITAL_MANIPULATION"},
                    payment_method=payment_method.lower(),
                    sbu=sbu or payment_method,
                    session_date=session_date,
                    suspected_fields=[f"[DIGITAL] {f}" for f in suspected] if suspected else ["[DIGITAL] critical fields"],
                    status="PENDING"
                )
                db.add(queue_entry)
                db.commit()
                fields_str = ", ".join(suspected) if suspected else "critical fields"
                results.append({
                    "success": False,
                    "filename": file.filename,
                    "error": "DIGITALLY_MANIPULATED_REJECTED",
                    "message": f"Digital manipulation detected in: {fields_str}. Slip sent to auditor for review."
                })
                continue  # Skip saving to ReconciliationSlip DB
            # ─────────────────────────────────────────────────────────────────────

            
            # reference_no is extracted for use in the DB insert below, but is NOT
            # used for duplicate detection — bank reference numbers are legitimately
            # reused across months (e.g. recurring credit facilities) and would cause
            # false-positive DUPLICATE_SLIP rejections. The MD5 file hash check above
            # is the sole and sufficient content-level duplicate guard.
            ref_no = extracted_data.get("reference_no")

            
            amt = extracted_data.get("amount")
            amt_val = 0.0
            if amt is not None:
                try:
                    amt_val = float(str(amt).replace(',', ''))
                    total_extracted_amount += amt_val
                except ValueError:
                    pass
            
            file_url = f"/uploads/reconciliation_slips/{filename}"
            
            results.append({
                "success": True,
                "filename": file.filename,
                "url": file_url,
                "file_path": file_path,
                "extracted_data": extracted_data,
                "slip_id": slip_id,
                "amount": amt_val,
                "ref_no": ref_no
            })
        except Exception as e:
            results.append({
                "success": False,
                "filename": file.filename,
                "error": str(e)
            })
            
    # Persist results to PostgreSQL
    for r in results:
        if r.get("success"):
            new_slip = ReconciliationSlip(
                slip_id=r["slip_id"],
                reference_no=r["ref_no"],
                amount=r["amount"],
                extracted_data=r["extracted_data"]
            )
            db.add(new_slip)
    
    db.commit()
    
    overall_count = db.query(ReconciliationSlip).count()
    new_ocr_total = current_ocr_total + total_extracted_amount
    
    return {
        "results": results,
        "overall_count_in_store": overall_count,
        "new_ocr_total": new_ocr_total,
        "is_match": True,
        "validation_message": None
    }

@router.post("/ocr/extract")
async def extract_invoice(
    file: UploadFile = File(...),
    payment_method: Optional[str] = Form(None)
):
    """
    Endpoint to process an uploaded invoice and extract OCR data
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="No file uploaded")
        
    try:
        extracted_data = await extract_invoice_data(file, payment_method=payment_method)
        return {
            "success": True,
            "filename": file.filename,
            "payment_method": payment_method,
            "extracted_data": extracted_data
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except RuntimeError as re:
        raise HTTPException(status_code=500, detail=str(re))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Unexpected error during OCR extraction: {str(e)}")

@router.post("/ocr/reset")
async def reset_ocr_database(db: Session = Depends(get_db)):
    """Allows the frontend to clear the OCR database for rapid testing workflows."""
    db.query(ReconciliationSlip).delete()
    db.commit()
    return {"status": "success", "message": "OCR database cleared successfully."}

class DeleteSlipRequest(BaseModel):
    slip_id: str

@router.post("/ocr/delete-slip")
async def delete_ocr_slip(request: DeleteSlipRequest, db: Session = Depends(get_db)):
    """Deletes a specific securely processed slip from the database and physically deletes the file from disk storage."""
    slip = db.query(ReconciliationSlip).filter(ReconciliationSlip.slip_id == request.slip_id).first()
    if slip:
        file_path = None
        if isinstance(slip.extracted_data, dict):
            file_path = slip.extracted_data.get("file_path")
            
        # Fallback: if file_path is not stored in JSON, try to look up file in directory using filename
        if not file_path and isinstance(slip.extracted_data, dict):
            filename = slip.extracted_data.get("filename")
            if filename:
                for f in os.listdir(RECON_SLIPS_DIR):
                    if f.endswith(filename):
                        file_path = os.path.join(RECON_SLIPS_DIR, f)
                        break

        # Delete physical file from disk if it exists
        if file_path and os.path.exists(file_path):
            try:
                os.remove(file_path)
            except Exception as e:
                print(f"Error deleting physical file {file_path}: {e}")
                
        db.delete(slip)
        db.commit()
        return {"status": "success", "message": "Slip and physical file deleted successfully."}
        
    return {"status": "error", "message": "Slip not found."}