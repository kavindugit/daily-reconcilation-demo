"""
Demo-mode support.

When DEMO_MODE=true the application never talks to the live ERP:
  * /api/invoices is served from the local `demo_sales_invoices` table
    (and deterministically backfills any date not yet seeded so the demo
    continues working months after initial deploy)
  * e-mail sending is a no-op
  * supplier / payment / admin DB-control routers are not mounted
  * /api/demo/info exposes demo accounts and downloadable sample slips
  * /api/demo/reset lets an Admin / Super Admin restore fresh demo data
"""
import json
import os
import threading
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Column, Date, Integer, Numeric, String

from app.config import BASE_UPLOADS_DIR
from app.database import Base, SessionLocal
from app.routers.auth import get_current_user

DEMO_MODE = os.getenv("DEMO_MODE", "").strip().lower() in ("1", "true", "yes", "on")
DEMO_PASSWORD = os.getenv("DEMO_USER_PASSWORD", "Demo@2026")
COLOMBO_TZ = timezone(timedelta(hours=5, minutes=30))

DEMO_ACCOUNTS = [
    {
        "username": "borella@kth",
        "role": "branch_user",
        "full_name": "Borella Branch",
        "group": "Branch Users",
        "description": "Daily sales entry & slip upload for Borella + Borella Spareparts",
    },
    {
        "username": "maradana@kth",
        "role": "branch_user",
        "full_name": "Maradana Branch",
        "group": "Branch Users",
        "description": "Daily sales entry & slip upload for Maradana + Maradana Spareparts",
    },
    {
        "username": "panchikawaththa@kth",
        "role": "branch_user",
        "full_name": "Panchikawaththa Branch",
        "group": "Branch Users",
        "description": "Daily sales entry & slip upload for Panchikawaththa",
    },
    {
        "username": "spareparts@kth",
        "role": "branch_user",
        "full_name": "Spareparts Branch",
        "group": "Branch Users",
        "description": "Daily sales entry & slip upload for Spareparts division",
    },
    {
        "username": "accountant@kth",
        "role": "accountant",
        "full_name": "Demo Accountant",
        "group": "Finance & Audit",
        "description": "All-branch history, discrepancy settlement & surplus transfers",
    },
    {
        "username": "accountant_higher@kth",
        "role": "accountant_higher",
        "full_name": "Demo Accountant (Higher)",
        "group": "Finance & Audit",
        "description": "Approver: accept/reject Handwriting & Cancellation queues + surplus transfer",
    },
    {
        "username": "admin@kth",
        "role": "admin",
        "full_name": "Demo Admin",
        "group": "Management",
        "description": "All-branch reconciliation oversight & Accountant Activity tracker",
    },
    {
        "username": "superadmin@kth",
        "role": "superadmin",
        "full_name": "Demo Super Admin",
        "group": "Management",
        "description": "Full Sales Summary access, approvals, Accountant Activity & Audit Logs",
    },
]

_reset_lock = threading.Lock()
router = APIRouter()


class DemoSalesInvoice(Base):
    """Synthetic sales invoices that replace the live ERP sales list in the demo."""

    __tablename__ = "demo_sales_invoices"

    id = Column(Integer, primary_key=True, autoincrement=True)
    sbu = Column(String(50), index=True, nullable=False)
    date = Column(Date, index=True, nullable=False)
    invoice_id = Column(String(100), nullable=False)
    total_amount = Column(Numeric(15, 2), nullable=False)
    manager_name = Column(String(100))


def get_demo_invoices(sbu: str, date: str) -> dict:
    """Return the same payload shape as the live /api/invoices endpoint."""
    day = datetime.strptime(date, "%Y-%m-%d").date()
    key = (sbu or "borella").strip().lower()
    if key == "panchikawatta":
        key = "panchikawaththa"
    if key == "legacy_old_spareparts":
        key = "spareparts"

    db = SessionLocal()
    try:
        rows = (
            db.query(DemoSalesInvoice)
            .filter(DemoSalesInvoice.sbu == key, DemoSalesInvoice.date == day)
            .order_by(DemoSalesInvoice.id)
            .all()
        )
        # Auto-backfill if the user picks a newer/older date outside the initial seed range
        if not rows:
            from app.demo_seed import STREAMS, gen_invoices

            matching_streams = [st for st in STREAMS if st["sbu"] == key]
            if not matching_streams:
                raise HTTPException(status_code=404, detail="No invoices found for this date")

            epoch = datetime(2026, 1, 1).date()
            for stream in matching_streams:
                for inv in gen_invoices(stream, day, epoch):
                    db.add(
                        DemoSalesInvoice(
                            sbu=key,
                            date=day,
                            invoice_id=inv["invoice_id"],
                            total_amount=inv["total_amount"],
                            manager_name=inv["manager_name"],
                        )
                    )
            db.commit()
            rows = (
                db.query(DemoSalesInvoice)
                .filter(DemoSalesInvoice.sbu == key, DemoSalesInvoice.date == day)
                .order_by(DemoSalesInvoice.id)
                .all()
            )

        if not rows:
            raise HTTPException(status_code=404, detail="No invoices found for this date")

        return {
            "date": date,
            "invoices": [
                {
                    "invoice_id": r.invoice_id,
                    "total_amount": float(r.total_amount),
                    "manager_name": r.manager_name,
                }
                for r in rows
            ],
        }
    finally:
        db.close()


@router.get("/demo/info")
def get_demo_info():
    """Public demo metadata: test accounts, open demo date, and sample slips manifest."""
    if not DEMO_MODE:
        raise HTTPException(status_code=404, detail="Demo mode is disabled")

    today = datetime.now(COLOMBO_TZ).date()
    open_date = (today - timedelta(days=1)).isoformat()

    manifest = {"open_date": open_date, "branches": []}
    manifest_path = BASE_UPLOADS_DIR / "demo_samples" / "manifest.json"
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    return {
        "demo_mode": True,
        "password": DEMO_PASSWORD,
        "open_date": manifest.get("open_date", open_date),
        "accounts": DEMO_ACCOUNTS,
        "samples": manifest.get("branches", []),
    }


@router.post("/demo/reset")
def reset_demo_data(current_user=Depends(get_current_user)):
    """Wipe and re-seed all demo data. Admin / Super Admin only."""
    if not DEMO_MODE:
        raise HTTPException(status_code=404, detail="Demo mode is disabled")
    if current_user.role not in ("admin", "superadmin"):
        raise HTTPException(status_code=403, detail="Only Admin or Super Admin can reset demo data.")

    if not _reset_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="Demo reset is already in progress.")
    try:
        from app.demo_seed import seed

        seed(reset=True)
        return {"status": "ok", "message": "Demo database and sample slips have been reset."}
    finally:
        _reset_lock.release()
