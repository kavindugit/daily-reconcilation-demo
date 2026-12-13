import uuid
from sqlalchemy import Column, String, Integer, Numeric, Boolean, Date, DateTime, Text
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.sql import func
from app.database import Base


class User(Base):
    __tablename__ = "users"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    username = Column(String(100), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    role = Column(String(50), default="branch_user")
    full_name = Column(String(100), nullable=True)  # display name, e.g. "Borella Branch"
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SalesInvoice(Base):
    __tablename__ = "sales_invoices"
    invoice_id = Column(String(100), primary_key=True)
    date = Column(Date, nullable=False)
    total_amount = Column(Numeric(15, 2), default=0)


class ReconciliationSlip(Base):
    __tablename__ = "reconciliation_slips"
    slip_id = Column(String(100), primary_key=True)
    reference_no = Column(String(255))
    amount = Column(Numeric(15, 2))
    extracted_data = Column(JSONB)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SalesReconciliationSession(Base):
    __tablename__ = "sales_reconciliation_sessions"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    date = Column(String(50), unique=True, nullable=False)
    session_data = Column(JSONB)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class SystemSetting(Base):
    __tablename__ = "system_settings"
    key = Column(String(100), primary_key=True)
    value = Column(Boolean, default=False)


class HandwritingReviewQueue(Base):
    """
    Holds slips that were rejected during OCR due to suspected handwriting
    in critical fields (Amount, Date, Account No, Reference No, Vehicle No).
    The file is NOT deleted — it stays on disk so the auditor can view it.
    Auditor can accept (injecting the slip into the session) or permanently reject.
    """
    __tablename__ = "handwriting_review_queue"
    id               = Column(Integer, primary_key=True, autoincrement=True)
    queue_id         = Column(String(50), unique=True, nullable=False)
    slip_id          = Column(String(100), nullable=False)
    filename         = Column(String(255), nullable=False)
    file_path        = Column(String(500), nullable=True)
    file_url         = Column(String(500), nullable=True)
    file_hash        = Column(String(64), nullable=True)
    extracted_data   = Column(JSONB, nullable=True)    # Full OCR result dict
    payment_method   = Column(String(50), nullable=False)  # "cash", "card", "amex" etc.
    sbu              = Column(String(100), nullable=False)  # "maradana", "spareparts" etc.
    session_date     = Column(String(20), nullable=False)  # "2026-08-12"
    suspected_fields = Column(JSONB, default=list)         # ["amount", "account_no"] etc.
    status           = Column(String(20), default="PENDING")  # PENDING / ACCEPTED / REJECTED
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    reviewed_at      = Column(DateTime(timezone=True), nullable=True)
    reviewed_by      = Column(String(100), nullable=True)  # auditor username


class CancelMismatchQueue(Base):
    """
    Queue for auditors to review cancel invoices where uploaded evidence slips
    have mismatches (e.g. amount, vehicle number, date) but were verified anyway.
    """
    __tablename__ = "cancel_mismatch_queue"
    id               = Column(Integer, primary_key=True, autoincrement=True)
    queue_id         = Column(String(50), unique=True, nullable=False)
    session_date     = Column(String(20), nullable=False)
    sbu              = Column(String(100), nullable=False)
    branch           = Column(String(50), nullable=True)   # spareparts sub-branch, NULL for non-spareparts SBUs
    invoice_id       = Column(String(100), nullable=False)
    mismatch_note    = Column(Text, nullable=False)
    uploaded_slips   = Column(JSONB, nullable=False)  # array of slip dicts
    status           = Column(String(20), default="PENDING")  # PENDING / REVIEWED
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    reviewed_at      = Column(DateTime(timezone=True), nullable=True)
    reviewed_by      = Column(String(100), nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    timestamp = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    correlation_id = Column(String(100), index=True, nullable=True)
    user_id = Column(String(100), index=True, nullable=True)  # Username
    ip_address = Column(String(100), nullable=True)
    user_agent = Column(Text, nullable=True)
    event_category = Column(String(100), index=True)  # e.g., AUTHENTICATION, DATA_MODIFICATION, UI_INTERACTION
    event_action = Column(String(255), index=True)    # e.g., LOGIN_SUCCESS, APPROVE_SLIP_OVERRIDE
    action_status = Column(String(50))                # SUCCESS, FAILURE, DENIED
    resource_accessed = Column(String(500), nullable=True)  # Route or component
    payload = Column(JSONB, nullable=True)            # Payload, old/new values, specific context
