import uuid
from sqlalchemy import Column, String, Integer, Numeric, Boolean, Date, DateTime, ForeignKey, Text
from sqlalchemy.dialects.postgresql import UUID, JSONB
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base

class Supplier(Base):
    __tablename__ = "suppliers"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    contact_info = Column(Text)
    address = Column(Text, nullable=True)
    contact_person = Column(String(255), nullable=True)
    phone = Column(String(100), nullable=True)
    email = Column(String(255), nullable=True)
    bank_name = Column(String(255), nullable=True)
    bank_account_number = Column(String(100), nullable=True)
    payment_terms = Column(String(100), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class SupplierItemMapping(Base):
    __tablename__ = "supplier_item_mappings"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplier_id = Column(String(100), nullable=True, index=True)
    supplier_name = Column(String(255), nullable=True, index=True)
    supplier_part_no = Column(String(255), nullable=False, index=True)
    erp_item_code = Column(String(100), nullable=False, index=True)
    description = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

class SupplierPayment(Base):
    __tablename__ = "supplier_payments"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplier_id = Column(UUID(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"))
    payment_method = Column(String(50))
    bank_account_code = Column(Integer)
    cheque_number = Column(String(100))
    narrative = Column(Text)
    total_amount = Column(Numeric(15, 2), default=0)
    erp_reference = Column(String(100))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    
    supplier = relationship("Supplier")
    invoices = relationship("SupplierInvoice", back_populates="payment")

class User(Base):
    __tablename__ = "users"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    username = Column(String(100), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=False)
    role = Column(String(50), default="branch_user")
    full_name = Column(String(100), nullable=True)  # display name, e.g. "Amal"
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

class MasterItem(Base):
    __tablename__ = "master_items"
    item_code = Column(String(100), primary_key=True)
    item_name = Column(String(255), nullable=False)
    category = Column(String(100))
    abc_class = Column(String(10))
    reorder_level = Column(Integer, default=0)
    supplier_lead_time_days = Column(Integer, default=0)
    avg_monthly_sales = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplier_id = Column(UUID(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"))
    po_number = Column(String(100), unique=True, nullable=False)
    order_date = Column(Date)
    is_draft = Column(Boolean, default=False)
    sync_status = Column(String(50), default="SYNCED")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    
    # Extra fields for draft workflows
    supplier = Column(String(255))
    draft_status = Column(String(50))
    po_data = Column(JSONB)
    new_items = Column(JSONB)
    official_po_number = Column(String(100))
    
    items = relationship("POLineItem", back_populates="purchase_order", cascade="all, delete-orphan")

class POLineItem(Base):
    __tablename__ = "po_line_items"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    po_id = Column(UUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="CASCADE"))
    item_code = Column(String(100), ForeignKey("master_items.item_code", ondelete="RESTRICT"))
    ordered_qty = Column(Integer, nullable=False)
    unit_price = Column(Numeric(15, 2), nullable=False)
    is_new_item = Column(Boolean, default=False)
    
    purchase_order = relationship("PurchaseOrder", back_populates="items")

class CompanyGRN(Base):
    __tablename__ = "company_grns"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    po_id = Column(UUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=True)
    po_number = Column(String(100))
    grn_number = Column(String(100), unique=True, nullable=False)
    supplier_name = Column(String(255))
    received_date = Column(Date, nullable=False)
    received_by = Column(String(255))
    items_data = Column(JSONB)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class SystemSupplierInvoice(Base):
    __tablename__ = "system_supplier_invoices"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    invoice_no = Column(String(100), unique=True, nullable=False)
    po_number = Column(String(100))
    supplier_name = Column(String(255))
    total_amount = Column(Numeric(15, 2), default=0)
    items_data = Column(JSONB)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class SupplierInvoice(Base):
    __tablename__ = "supplier_invoices"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    supplier_id = Column(UUID(as_uuid=True), ForeignKey("suppliers.id", ondelete="RESTRICT"))
    invoice_no = Column(String(100), nullable=False)
    po_number = Column(String(100))
    invoice_date = Column(Date)
    due_date = Column(Date, nullable=True)
    currency = Column(String(10), default="LKR")
    subtotal = Column(Numeric(15, 2), default=0)
    grand_total = Column(Numeric(15, 2), default=0)
    status = Column(String(50), default="PENDING_REVIEW")
    uploaded_at = Column(DateTime(timezone=True), server_default=func.now())
    payment_id = Column(UUID(as_uuid=True), ForeignKey("supplier_payments.id", ondelete="SET NULL"))
    
    # Extra fields for OCR pipeline
    invoice_file = Column(String(255))
    ocr_status = Column(String(50))
    ocr_data = Column(JSONB)
    erp_po = Column(JSONB)
    adjustment_status = Column(String(50), default="PENDING")
    adjustment_history = Column(JSONB, default=list)
    grn_data = Column(JSONB)
    ocr_error = Column(Text)
    
    # Approval workflow
    approval_status = Column(String(50), default="DRAFT")
    approved_by = Column(String(100))
    
    erp_supplier_invoice_data = Column(JSONB)
    erp_payment_data = Column(JSONB)
    branch = Column(String(100), nullable=True)
    erp_supplier_id = Column(String(100), nullable=True)
    analytics_snapshot = Column(JSONB, nullable=True)
    analytics_generated_at = Column(DateTime(timezone=True), nullable=True)
    
    items = relationship("InvoiceLineItem", back_populates="invoice", cascade="all, delete-orphan")
    payment = relationship("SupplierPayment", back_populates="invoices")

class InvoiceLineItem(Base):
    __tablename__ = "invoice_line_items"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("supplier_invoices.id", ondelete="CASCADE"))
    item_code = Column(String(100), ForeignKey("master_items.item_code", ondelete="RESTRICT"))
    description = Column(String(255))
    quantity = Column(Integer, nullable=False)
    unit_price = Column(Numeric(15, 2), nullable=False)
    discount_percentage = Column(Numeric(5, 2), default=0)
    line_total = Column(Numeric(15, 2), nullable=False)
    
    invoice = relationship("SupplierInvoice", back_populates="items")

class OCRResult(Base):
    __tablename__ = "ocr_results"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("supplier_invoices.id", ondelete="CASCADE"))
    raw_text_blocks = Column(JSONB)
    layout_data = Column(JSONB)
    confidence_score = Column(Numeric(5, 2))
    extracted_at = Column(DateTime(timezone=True), server_default=func.now())

class ReconciliationHistory(Base):
    __tablename__ = "reconciliation_history"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("supplier_invoices.id", ondelete="CASCADE"))
    item_code = Column(String(100), ForeignKey("master_items.item_code", ondelete="RESTRICT"))
    issue_type = Column(String(100), nullable=False)
    resolution_action = Column(String(100), nullable=False)
    old_value = Column(String(255))
    new_value = Column(String(255))
    resolved_at = Column(DateTime(timezone=True), server_default=func.now())

class SerializedStock(Base):
    __tablename__ = "serialized_stock"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    item_code = Column(String(100), ForeignKey("master_items.item_code", ondelete="RESTRICT"))
    part_no_serial = Column(String(100), unique=True, nullable=False)
    origin_po_number = Column(String(100))
    buy_price = Column(Numeric(15, 2), nullable=False)
    sell_price = Column(Numeric(15, 2), nullable=False)
    in_stock = Column(Boolean, default=True)
    date_added = Column(DateTime(timezone=True), server_default=func.now())

class ItemAnalysisHistory(Base):
    __tablename__ = "item_analysis_history"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    item_code = Column(String(100), ForeignKey("master_items.item_code", ondelete="RESTRICT"))
    analysis_date = Column(Date, nullable=False)
    total_stock = Column(Integer, nullable=False)
    avg_buy_price = Column(Numeric(15, 2), nullable=False)
    current_margin_pct = Column(Numeric(5, 2), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class OfflineSyncQueue(Base):
    __tablename__ = "offline_sync_queue"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    action_type = Column(String(100), nullable=False)
    payload = Column(JSONB, nullable=False)
    status = Column(String(50), default="PENDING")
    retry_count = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    processed_at = Column(DateTime(timezone=True))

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
    branch           = Column(String(50), nullable=True)   # spareparts sub-branch: "borella", "maradana", "spareparts" etc. NULL for non-spareparts SBUs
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
    user_id = Column(String(100), index=True, nullable=True) # Username or email
    ip_address = Column(String(100), nullable=True)
    user_agent = Column(Text, nullable=True)
    event_category = Column(String(100), index=True) # e.g., AUTHENTICATION, DATA_MODIFICATION, UI_INTERACTION
    event_action = Column(String(255), index=True) # e.g., LOGIN_SUCCESS, APPROVE_SLIP_OVERRIDE
    action_status = Column(String(50)) # SUCCESS, FAILURE, DENIED
    resource_accessed = Column(String(500), nullable=True) # Route or component
    payload = Column(JSONB, nullable=True) # Payload, old/new values, specific context
