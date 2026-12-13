from fastapi import APIRouter, Depends, HTTPException, status, Request
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from sqlalchemy import inspect, text
from sqlalchemy.orm.attributes import flag_modified
from jose import JWTError, jwt
from app.database import get_db, Base
from app import models, auth
from app.config import BASE_UPLOADS_DIR
import json
import uuid
import datetime
import os
import shutil
import base64
from pathlib import Path
from pydantic import BaseModel
from typing import Optional

router = APIRouter()
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

def get_current_admin(token: str = Depends(oauth2_scheme)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
        username: str = payload.get("sub")
        role: str = payload.get("role")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
    if username != "superadmin@kth" and role != "superadmin":
        raise HTTPException(status_code=403, detail="Not authorized. Superadmin access only.")
    return username

def get_model_class(table_name: str):
    for mapper in Base.registry.mappers:
        cls = mapper.class_
        if cls.__tablename__ == table_name:
            return cls
    return None

def type_to_string(col_type):
    type_str = str(col_type).upper()
    if "VARCHAR" in type_str or "STRING" in type_str or "TEXT" in type_str:
        return "string"
    if "INT" in type_str:
        return "integer"
    if "NUMERIC" in type_str or "FLOAT" in type_str:
        return "float"
    if "BOOL" in type_str:
        return "boolean"
    if "DATE" in type_str or "DATETIME" in type_str:
        return "date"
    if "UUID" in type_str:
        return "uuid"
    if "JSON" in type_str:
        return "json"
    return "string"

@router.get("/models")
def list_models(admin: str = Depends(get_current_admin)):
    models_info = []
    excluded_tables = {
        "serialized_stock",
        "offline_sync_queue",
        "master_items",
        "ocr_results",
        "item_analysis_history",
        "sales_invoices"
    }
    
    sales_summary_tables = {
        "sales_reconciliation_sessions",
        "reconciliation_slips",
        "system_settings"
    }
    
    for mapper in Base.registry.mappers:
        cls = mapper.class_
        table_name = cls.__tablename__
        
        if table_name in excluded_tables:
            continue
            
        # Get columns
        columns = []
        insp = inspect(cls)
        for col in insp.columns:
            columns.append({
                "name": col.name,
                "type": type_to_string(col.type),
                "primary_key": col.primary_key,
                "nullable": col.nullable
            })
        
        if table_name == "users":
            category = "Standalone"
        elif table_name in sales_summary_tables:
            category = "Sales Summary Report"
        else:
            category = "Supplier Invoice Processing" 
        
        models_info.append({
            "table_name": table_name,
            "category": category,
            "columns": columns
        })
        
    return models_info

@router.get("/uploads")
def list_uploads(admin: str = Depends(get_current_admin)):
    uploads_dir = BASE_UPLOADS_DIR
    if not uploads_dir.exists():
        return []
    
    result = []
    for entry in uploads_dir.iterdir():
        if entry.is_dir():
            folder_info = {
                "folder": entry.name,
                "files": []
            }
            for file_entry in entry.iterdir():
                if file_entry.is_file():
                    stat = file_entry.stat()
                    folder_info["files"].append({
                        "filename": file_entry.name,
                        "size": stat.st_size,
                        "modified_at": datetime.datetime.fromtimestamp(stat.st_mtime).isoformat()
                    })
            folder_info["files"].sort(key=lambda x: x["modified_at"], reverse=True)
            result.append(folder_info)
    return result

@router.delete("/uploads/{folder}")
async def delete_upload_folder(folder: str, admin: str = Depends(get_current_admin)):
    # Security: prevent directory traversal
    if ".." in folder or "/" in folder or "\\" in folder:
        raise HTTPException(status_code=400, detail="Invalid folder name")
        
    folder_path = BASE_UPLOADS_DIR / folder
    if not folder_path.exists() or not folder_path.is_dir():
        raise HTTPException(status_code=404, detail="Folder not found")
        
    try:
        shutil.rmtree(folder_path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        
    return {"status": "success", "message": f"Deleted folder {folder} and its contents"}

@router.delete("/uploads/{folder}/{filename}")
async def delete_uploaded_file(folder: str, filename: str, admin: str = Depends(get_current_admin)):
    # Security: prevent directory traversal
    if ".." in folder or "/" in folder or "\\" in folder or ".." in filename or "/" in filename or "\\" in filename:
        raise HTTPException(status_code=400, detail="Invalid path")
        
    file_path = BASE_UPLOADS_DIR / folder / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
        
    try:
        os.remove(file_path)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        
    return {"status": "success", "message": f"Deleted {filename}"}

class SystemSettingUpdate(BaseModel):
    key: str
    value: bool

@router.get("/system-settings")
def get_system_settings(admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    settings = db.query(models.SystemSetting).all()
    return {s.key: s.value for s in settings}

@router.post("/system-settings")
def update_system_setting(payload: SystemSettingUpdate, admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    setting = db.query(models.SystemSetting).filter(models.SystemSetting.key == payload.key).first()
    if not setting:
        setting = models.SystemSetting(key=payload.key, value=payload.value)
        db.add(setting)
    else:
        setting.value = payload.value
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    return {"status": "success", "key": setting.key, "value": setting.value}

CONFIG_FILE_PATH = os.path.join(os.path.dirname(__file__), "..", "..", "data", "config.json")

class AppConfigUpdate(BaseModel):
    email_trigger_time: str

@router.get("/app-config")
def get_app_config(admin: str = Depends(get_current_admin)):
    try:
        if os.path.exists(CONFIG_FILE_PATH):
            with open(CONFIG_FILE_PATH, "r") as f:
                return json.load(f)
    except Exception as e:
        pass
    return {"email_trigger_time": "11:00"}

@router.post("/app-config")
def update_app_config(payload: AppConfigUpdate, admin: str = Depends(get_current_admin)):
    import json
    try:
        config_data = {"email_trigger_time": "11:00"}
        if os.path.exists(CONFIG_FILE_PATH):
            with open(CONFIG_FILE_PATH, "r") as f:
                config_data = json.load(f)
                
        config_data["email_trigger_time"] = payload.email_trigger_time
        
        with open(CONFIG_FILE_PATH, "w") as f:
            json.dump(config_data, f, indent=4)
            
        from app.scheduler import reload_scheduler
        reload_scheduler()
            
        return {"status": "success", "config": config_data}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

class ErpModeUpdate(BaseModel):
    production_mode: Optional[bool] = None
    use_legacy_spareparts: Optional[bool] = None


def _erp_mode_payload():
    from app.services.erp_adapter import get_supplier_erp_settings, resolve_write_sbu, resolve_read_sbu_for_branch
    settings = get_supplier_erp_settings()
    branches = ["borella", "maradana", "panchikawaththa", "spareparts"]
    return {
        **settings,
        "routing": {
            b: {"write_sbu": resolve_write_sbu(b), "read_sbu": resolve_read_sbu_for_branch(b)}
            for b in branches
        },
    }


@router.get("/erp-mode")
def admin_get_erp_mode(admin: str = Depends(get_current_admin)):
    """Supplier module ERP environment (TEST sandbox vs PRODUCTION) + Spareparts source (legacy vs new)."""
    return _erp_mode_payload()


@router.post("/erp-mode")
def admin_set_erp_mode(payload: ErpModeUpdate, admin: str = Depends(get_current_admin)):
    """Superadmin-only: switch Supplier module between TEST (test_spareparts) and PRODUCTION (live SBUs)."""
    from app.services.erp_adapter import set_supplier_erp_settings
    set_supplier_erp_settings(
        production_mode=payload.production_mode,
        use_legacy_spareparts=payload.use_legacy_spareparts,
    )
    return _erp_mode_payload()


@router.post("/fix-reconciliation-db")
def fix_reconciliation_db(dry_run: bool = True, db: Session = Depends(get_db)):
    """
    Database healer for corrupted spareparts and panchikawaththa records.
    By default, dry_run=True, which means it will only RETURN what it would do without modifying the DB.
    Set dry_run=False to actually apply the changes.
    """
    try:
        from app.models import SalesReconciliationSession
        sessions = db.query(SalesReconciliationSession).all()
        
        report = {
            "total_records_scanned": len(sessions),
            "records_to_fix": 0,
            "actions": [],
            "dry_run": dry_run
        }
        
        for s in sessions:
            changed = False
            import copy
            data = copy.deepcopy(s.session_data or {})
            old_date = str(s.date or "")
            new_date = old_date
            
            if old_date.startswith("spareparts_panchikawaththa_") or old_date.startswith("spareparts_panchikawatta_"):
                new_date = old_date.replace("spareparts_panchikawaththa_", "spareparts_spareparts_").replace("spareparts_panchikawatta_", "spareparts_spareparts_")
                changed = True
                    
            sbu = data.get("sbu")
            if sbu == "panchikawaththa" and not old_date.startswith("panchikawaththa_"):
                if len(old_date) == 10:
                    new_date = f"panchikawaththa_{old_date}"
                    changed = True

            if new_date != old_date:
                existing = db.query(SalesReconciliationSession).filter(SalesReconciliationSession.date == new_date).first()
                if existing and existing.id != s.id:
                    new_date = f"{new_date}_recovered_{str(s.id)[:4]}"
                    report["actions"].append(f"Collision avoided: Renaming {old_date} -> {new_date}")
                else:
                    report["actions"].append(f"ID Update: {old_date} -> {new_date}")

            if data.get("sbu") == "spareparts":
                submitted = data.get("submitted_branches", [])
                if "panchikawaththa" in submitted or "panchikawatta" in submitted:
                    data["submitted_branches"] = [b for b in submitted if b not in ("panchikawaththa", "panchikawatta")]
                    if "spareparts" not in data["submitted_branches"]:
                        data["submitted_branches"].append("spareparts")
                    report["actions"].append(f"JSON Update: Cleaned submitted_branches for {old_date}")
                    changed = True
                
                aud_id = data.get("auditor_id", "")
                if "panchikawaththa" in aud_id or "panchikawatta" in aud_id:
                    data["auditor_id"] = "spareparts@kth"
                    report["actions"].append(f"JSON Update: Fixed auditor_id for {old_date}")
                    changed = True
                    
            if changed:
                report["records_to_fix"] += 1
                if not dry_run:
                    s.date = new_date
                    s.session_data = data
                    flag_modified(s, "session_data")
                
        if not dry_run:
            db.commit()
            report["status"] = "SUCCESS - Database modified"
        else:
            report["status"] = "DRY RUN - No changes made to database"
            
        return report
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed safely. Database was NOT modified. Error: {str(e)}")

@router.get("/{table_name}")
def get_records(table_name: str, skip: int = 0, limit: int = 1000, admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    cls = get_model_class(table_name)
    if not cls:
        raise HTTPException(status_code=404, detail="Model not found")
    
    records = db.query(cls).offset(skip).limit(limit).all()
    result = []
    insp = inspect(cls)
    for record in records:
        row = {}
        for col in insp.columns:
            val = getattr(record, col.name)
            if isinstance(val, uuid.UUID):
                row[col.name] = str(val)
            elif isinstance(val, datetime.date) or isinstance(val, datetime.datetime):
                row[col.name] = val.isoformat()
            else:
                row[col.name] = val
        result.append(row)
    return result

@router.post("/{table_name}")
async def create_record(table_name: str, request: Request, admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    cls = get_model_class(table_name)
    if not cls:
        raise HTTPException(status_code=404, detail="Model not found")
    
    payload = await request.json()
    insp = inspect(cls)
    pk_col = insp.primary_key[0]
    
    if table_name == "users":
        raw_username = (payload.get("username") or "").strip()
        raw_password = (payload.get("password") or payload.get("hashed_password") or "").strip()
        if not raw_username:
            raise HTTPException(status_code=400, detail="Username is required.")
        if not raw_password:
            raise HTTPException(status_code=400, detail="Password is required when creating a new user.")
        existing = db.query(models.User).filter(models.User.username == raw_username).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"Username '{raw_username}' already exists.")
        payload["username"] = raw_username
        payload["hashed_password"] = raw_password
        if not payload.get("role"):
            payload["role"] = "branch_user"
        # Let database auto-generate id and created_at if not explicitly needed
        payload.pop("id", None)
        payload.pop("created_at", None)
    
    init_kwargs = {}
    for col in insp.columns:
        if col.name in payload and payload[col.name] is not None and payload[col.name] != "":
            val = payload[col.name]
            ctype = type_to_string(col.type)
            if ctype == "uuid":
                try: val = uuid.UUID(val)
                except: continue
            elif ctype == "date":
                try: val = datetime.date.fromisoformat(val[:10])
                except: continue
            init_kwargs[col.name] = val
            
    if table_name == "users" and "hashed_password" in init_kwargs:
        if not init_kwargs["hashed_password"].startswith("$2b$"):
            init_kwargs["hashed_password"] = auth.get_password_hash(init_kwargs["hashed_password"])
            
    new_record = cls(**init_kwargs)
    db.add(new_record)
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    return {"status": "success"}

@router.put("/{table_name}/{record_id}")
async def update_record(table_name: str, record_id: str, request: Request, admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    cls = get_model_class(table_name)
    if not cls:
        raise HTTPException(status_code=404, detail="Model not found")
        
    insp = inspect(cls)
    pk_col = insp.primary_key[0]
    
    parsed_id = record_id
    if type_to_string(pk_col.type) == "uuid":
        parsed_id = uuid.UUID(record_id)
    elif type_to_string(pk_col.type) == "integer":
        try:
            parsed_id = int(record_id)
        except ValueError:
            pass
        
    record = db.query(cls).filter(pk_col == parsed_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Record not found")
        
    payload = await request.json()

    if table_name == "users":
        if "username" in payload:
            new_username = (payload.get("username") or "").strip()
            if not new_username:
                raise HTTPException(status_code=400, detail="Username cannot be empty.")
            conflict = db.query(models.User).filter(
                models.User.username == new_username,
                models.User.id != record.id
            ).first()
            if conflict:
                raise HTTPException(status_code=400, detail=f"Username '{new_username}' is already taken by another user.")
            payload["username"] = new_username

        # Handle password update: only update hashed_password if a non-empty password was provided
        raw_pw = payload.get("password") if "password" in payload else payload.get("hashed_password")
        raw_pw = (raw_pw or "").strip()
        # Remove hashed_password from generic column loop so blank input never wipes existing password
        payload.pop("hashed_password", None)
        payload.pop("password", None)
        payload.pop("created_at", None)
        if raw_pw:
            if raw_pw.startswith("$2b$"):
                record.hashed_password = raw_pw
            else:
                record.hashed_password = auth.get_password_hash(raw_pw)
    
    for col in insp.columns:
        if col.name in payload and col.name != pk_col.name:
            val = payload[col.name]
            if val == "":
                val = None
            if val is not None:
                ctype = type_to_string(col.type)
                if ctype == "uuid":
                    try: val = uuid.UUID(val)
                    except: continue
                elif ctype == "date" and isinstance(val, str):
                    try: val = datetime.date.fromisoformat(val[:10])
                    except: continue
            setattr(record, col.name, val)

    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    return {"status": "success"}

@router.delete("/{table_name}/{record_id}")
def delete_record(table_name: str, record_id: str, admin: str = Depends(get_current_admin), db: Session = Depends(get_db)):
    cls = get_model_class(table_name)
    if not cls:
        raise HTTPException(status_code=404, detail="Model not found")
        
    insp = inspect(cls)
    pk_col = insp.primary_key[0]
    
    parsed_id = record_id
    if type_to_string(pk_col.type) == "uuid":
        parsed_id = uuid.UUID(record_id)
    elif type_to_string(pk_col.type) == "integer":
        try:
            parsed_id = int(record_id)
        except ValueError:
            pass
        
    record = db.query(cls).filter(pk_col == parsed_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Record not found")

    if table_name == "users" and (getattr(record, "username", None) == "superadmin@kth" or getattr(record, "role", None) == "superadmin"):
        superadmin_count = db.query(models.User).filter(
            (models.User.role == "superadmin") | (models.User.username == "superadmin@kth")
        ).count()
        if superadmin_count <= 1:
            raise HTTPException(status_code=400, detail="Cannot delete the last superadmin account.")

    # When deleting a reconciliation session, also clean up its associated slip records
    # and physical files so the user can re-upload the same files without DUPLICATE_SLIP errors
    if table_name == "sales_reconciliation_sessions":
        session_data = getattr(record, "session_data", None) or {}
        uploaded_slips = session_data.get("uploaded_slips", [])
        RECON_SLIPS_DIR = os.path.join(
            os.path.dirname(__file__), "..", "..", "uploads", "reconciliation_slips"
        )
        for slip in uploaded_slips:
            slip_id = slip.get("slip_id")
            if slip_id:
                slip_row = db.query(models.ReconciliationSlip).filter(
                    models.ReconciliationSlip.slip_id == slip_id
                ).first()
                if slip_row:
                    file_path = None
                    if isinstance(slip_row.extracted_data, dict):
                        file_path = slip_row.extracted_data.get("file_path")
                    if file_path and os.path.exists(file_path):
                        try:
                            os.remove(file_path)
                        except Exception as e:
                            print(f"Warning: could not delete slip file {file_path}: {e}")
                    db.delete(slip_row)

    db.delete(record)
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))
    return {"status": "success"}

    return {"status": "success"}
