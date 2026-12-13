import sys
import os

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI
from fastapi import Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from app.demo import DEMO_MODE
from app import demo as demo_module  # registers the demo_sales_invoices table with SQLAlchemy
from app.routers import invoices, ocr, reconciliation, daily_slips, auth as auth_router, auditor_review, audit
if not DEMO_MODE:
    from app.routers import supplier_invoice, admin as admin_router, suppliers
from app.core.audit_middleware import AuditMiddleware
from app.core.metrics import PrometheusMetricsMiddleware, get_prometheus_metrics_response
import time
from datetime import datetime, timezone
import uvicorn
from contextlib import asynccontextmanager
from app.database import engine, Base, SessionLocal
from sqlalchemy import text
from app import models, auth
from app.config import BASE_UPLOADS_DIR
from app.scheduler import start_scheduler

@asynccontextmanager
async def lifespan(app: FastAPI):
    scheduler = start_scheduler()
    try:
        # Create tables if they don't exist
        Base.metadata.create_all(bind=engine)
        
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(50) DEFAULT 'branch_user'"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS hashed_password VARCHAR(255)"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(100)"))
            conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(100)"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS erp_supplier_invoice_data JSONB"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS erp_payment_data JSONB"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS grn_data JSONB"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS analytics_snapshot JSONB DEFAULT NULL"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS analytics_generated_at TIMESTAMPTZ DEFAULT NULL"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS branch VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS erp_supplier_id VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS approval_status VARCHAR(50) DEFAULT 'DRAFT'"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS approved_by VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE supplier_invoices ADD COLUMN IF NOT EXISTS due_date DATE DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS address TEXT DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_person VARCHAR(255) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS phone VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS email VARCHAR(255) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS bank_name VARCHAR(255) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(100) DEFAULT NULL"))
            conn.execute(text("ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS payload JSONB"))
            # Purge audit logs older than 30 days
            conn.execute(text("DELETE FROM audit_logs WHERE timestamp < NOW() - INTERVAL '30 days'"))
            conn.commit()
            print("Successfully connected to PostgreSQL database, migrated users schema, cleaned audit logs, and synced tables!")
            
        # Seed system settings
        db = SessionLocal()
        settings_to_seed = [
            {"key": "email_paused", "value": True if DEMO_MODE else False},
            {"key": "lock_date_paused", "value": True if DEMO_MODE else False},
        ]
        if DEMO_MODE:
            settings_to_seed.append({"key": "auto_set_yesterday_date", "value": False})
        for s_data in settings_to_seed:
            existing_setting = db.query(models.SystemSetting).filter(models.SystemSetting.key == s_data["key"]).first()
            if not existing_setting:
                new_setting = models.SystemSetting(key=s_data["key"], value=s_data["value"])
                db.add(new_setting)
                print(f"Created system setting: {s_data['key']} = {s_data['value']}")
            elif DEMO_MODE:
                existing_setting.value = s_data["value"]
        db.commit()
        db.close()

        # Demo build: make sure users + synthetic sales data exist (first boot).
        if DEMO_MODE:
            try:
                import threading
                from app.demo_seed import seed_if_empty
                # Run in the background so the API is reachable immediately
                threading.Thread(target=seed_if_empty, name="demo-seed", daemon=True).start()
            except Exception as seed_err:
                print(f"[DEMO_MODE] automatic seeding failed to start: {seed_err}")
    except Exception as e:
        print(f"Failed to connect to database: {e}")
    yield
    scheduler.shutdown()
    try:
        from app.services.erp_adapter import close_erp_client
        await close_erp_client()
    except Exception as e:
        print(f"Error shutting down ERP client pool: {e}")

app = FastAPI(title="KTH ERP Enhancement API", lifespan=lifespan)

# With allow_credentials=True, '*' is not valid for allow_origins.
# Keep local frontend dev origins explicit.
cors_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000",
)
allowed_origins = [o.strip() for o in cors_origins.split(",") if o.strip()]

# Serve uploaded files (supplier invoice images/PDFs)
uploads_dir = BASE_UPLOADS_DIR
os.makedirs(uploads_dir, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(uploads_dir)), name="uploads")

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(AuditMiddleware)
app.add_middleware(PrometheusMetricsMiddleware)

# Active routers
app.include_router(invoices.router, prefix="/api", tags=["Invoices"])           # Sales Summary
app.include_router(ocr.router, prefix="/api", tags=["OCR"])                     # Sales Summary OCR
if not DEMO_MODE:
    # Supplier modules are not part of the demo
    app.include_router(supplier_invoice.router, prefix="/api", tags=["Supplier Invoice V2"])
app.include_router(reconciliation.router, prefix="/api", tags=["Reconciliation"])
app.include_router(daily_slips.router, prefix="/api", tags=["Sales Summary Daily Slips"])
app.include_router(auth_router.router, prefix="/api/auth", tags=["Auth"])
if not DEMO_MODE:
    # DB-control admin tools and supplier master data must never be exposed on a public demo
    app.include_router(admin_router.router, prefix="/api/admin", tags=["Admin DB Control"])
    app.include_router(suppliers.router, prefix="/api", tags=["Suppliers"])
app.include_router(auditor_review.router, prefix="/api", tags=["Auditor Handwriting Review"])
app.include_router(audit.router, prefix="/api/audit", tags=["Audit Logs"])
if DEMO_MODE:
    app.include_router(demo_module.router, prefix="/api", tags=["Demo"])



@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    # Keep backend failures visible to frontend callers instead of opaque CORS-like failures.
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error: {str(exc)}"},
    )

@app.get("/")
async def root():
    return {"message": "KTH ERP Enhancement API is running"}


@app.get("/api/health", tags=["Monitoring"])
@app.get("/health", include_in_schema=False)
async def health_check():
    """Health & readiness endpoint verifying PostgreSQL database connectivity."""
    start = time.perf_counter()
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        latency_ms = round((time.perf_counter() - start) * 1000.0, 2)
        return {
            "status": "healthy",
            "service": "KTH ERP Enhancement API",
            "database": "connected",
            "db_latency_ms": latency_ms,
            "timestamp": now_iso,
        }
    except Exception as exc:
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "service": "KTH ERP Enhancement API",
                "database": "disconnected",
                "error": str(exc),
                "timestamp": now_iso,
            },
        )


@app.get("/api/metrics", tags=["Monitoring"])
@app.get("/metrics", include_in_schema=False)
async def prometheus_metrics():
    """Prometheus-compatible API metrics endpoint."""
    return get_prometheus_metrics_response()

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
