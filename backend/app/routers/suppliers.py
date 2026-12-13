from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel
from typing import List, Optional
from uuid import UUID
import uuid
from datetime import datetime

from app.database import SessionLocal
from app.models import Supplier, User
from app.routers.auth import get_current_user
from app.routers.supplier_invoice import get_branch_from_username
from app.services.erp_adapter import fetch_suppliers_for_branch, fetch_all_erp_suppliers

router = APIRouter(tags=["Suppliers"])

class SupplierCreate(BaseModel):
    name: str
    contact_info: Optional[str] = None
    address: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    bank_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    payment_terms: Optional[str] = None

class SupplierResponse(BaseModel):
    id: UUID
    name: str
    contact_info: Optional[str] = None
    created_at: datetime
    erp_id: Optional[str] = None
    branch: Optional[str] = None
    source_sbu: Optional[str] = None
    address: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    bank_name: Optional[str] = None
    bank_account_number: Optional[str] = None
    payment_terms: Optional[str] = None

    class Config:
        from_attributes = True

@router.get("/v2/suppliers", response_model=List[SupplierResponse])
async def list_suppliers(branch: Optional[str] = None):
    if branch:
        erp_sups = await fetch_suppliers_for_branch(branch)
        for s in erp_sups:
            s["branch"] = branch
    else:
        erp_sups = await fetch_all_erp_suppliers()

    db = SessionLocal()
    try:
        existing_rows = db.query(Supplier).all()
        sup_by_name = { (row.name or "").strip().upper(): row for row in existing_rows if row.name }

        new_rows = []
        for s in erp_sups:
            s_name = (s.get("name") or "").strip()
            if not s_name:
                continue
            key = s_name.upper()
            if key not in sup_by_name:
                new_sup = Supplier(
                    name=s_name,
                    contact_info=s.get("contact_info", f"{s.get('id', 'sup')}@example.com"),
                    address=s.get("address"),
                    payment_terms=s.get("payment_terms")
                )
                db.add(new_sup)
                sup_by_name[key] = new_sup
                new_rows.append(new_sup)

        if new_rows:
            db.commit()
            for nr in new_rows:
                db.refresh(nr)

        synced = []
        seen_ids = set()
        for s in erp_sups:
            s_name = (s.get("name") or "").strip()
            if not s_name:
                continue
            sup = sup_by_name.get(s_name.upper())
            if not sup or sup.id in seen_ids:
                continue
            seen_ids.add(sup.id)
            synced.append(
                SupplierResponse(
                    id=sup.id,
                    name=sup.name,
                    contact_info=s.get("contact_info") or sup.contact_info,
                    created_at=sup.created_at or datetime.utcnow(),
                    erp_id=str(s.get("id") or ""),
                    branch=s.get("branch"),
                    source_sbu=s.get("source_sbu"),
                    address=sup.address or s.get("address"),
                    contact_person=sup.contact_person,
                    phone=sup.phone or s.get("phone"),
                    email=sup.email or s.get("email"),
                    bank_name=sup.bank_name or s.get("bank_name"),
                    bank_account_number=sup.bank_account_number or s.get("bank_account_number"),
                    payment_terms=sup.payment_terms or s.get("payment_terms"),
                )
            )
        synced.sort(key=lambda r: (r.name or "").upper())
        return synced
    finally:
        db.close()

@router.post("/v2/suppliers", response_model=SupplierResponse)
async def create_supplier(supplier: SupplierCreate):
    db = SessionLocal()
    try:
        # Check if exists
        existing = db.query(Supplier).filter(Supplier.name.ilike(supplier.name)).first()
        if existing:
            return existing
            
        new_supplier = Supplier(
            name=supplier.name,
            contact_info=supplier.contact_info,
            address=supplier.address,
            contact_person=supplier.contact_person,
            phone=supplier.phone,
            email=supplier.email,
            bank_name=supplier.bank_name,
            bank_account_number=supplier.bank_account_number,
            payment_terms=supplier.payment_terms
        )
        db.add(new_supplier)
        db.commit()
        db.refresh(new_supplier)
        return new_supplier
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        db.close()
