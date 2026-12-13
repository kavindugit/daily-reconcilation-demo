from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List, Dict, Any, Optional
from datetime import datetime, timedelta
from app.database import get_db
from app.models import AuditLog
from pydantic import BaseModel, Field

router = APIRouter()

class AuditEvent(BaseModel):
    user_id: Optional[str] = None
    session_id: Optional[str] = None
    timestamp: datetime
    event_category: str
    event_action: str
    element_identifier: Optional[str] = None
    route: Optional[str] = None
    event_metadata: Optional[Dict[str, Any]] = None

@router.post("/batch", status_code=201)
async def submit_audit_logs_batch(events: List[AuditEvent], db: Session = Depends(get_db)):
    try:
        db_events = []
        for event in events:
            # We don't save UI events to DB here if backend middleware is the source of truth, 
            # BUT the plan says "Frontend logs can be bypassed... The backend (API) is the primary source of truth... 
            # while the Frontend supplements this with specific behavioral interactions".
            # Therefore we do save them!
            log_entry = AuditLog(
                correlation_id=event.event_metadata.get('correlation_id', event.session_id) if event.event_metadata else event.session_id,
                user_id=event.user_id,
                timestamp=event.timestamp,
                event_category=event.event_category,
                event_action=event.event_action,
                action_status="SUCCESS",
                resource_accessed=event.route or event.element_identifier,
                payload={"frontend_data": event.event_metadata}
            )
            db_events.append(log_entry)
        
        if db_events:
            db.bulk_save_objects(db_events)
            db.commit()
            
        return {"status": "success", "inserted": len(db_events)}
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/")
async def get_audit_logs(
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=1000),
    user_id: Optional[str] = None,
    event_type: Optional[str] = None,
    start_date: Optional[datetime] = None,
    end_date: Optional[datetime] = None,
    db: Session = Depends(get_db)
):
    query = db.query(AuditLog)
    
    if user_id:
        query = query.filter(AuditLog.user_id == user_id)
    if event_type:
        query = query.filter(AuditLog.event_category == event_type)
    if start_date:
        query = query.filter(AuditLog.timestamp >= start_date)
    if end_date:
        query = query.filter(AuditLog.timestamp <= end_date)
        
    total = query.count()
    logs = query.order_by(AuditLog.timestamp.desc()).offset(skip).limit(limit).all()
    
    return {
        "total": total,
        "logs": [
            {
                "id": str(log.id),
                "user_id": log.user_id,
                "correlation_id": log.correlation_id,
                "timestamp": log.timestamp.isoformat() if log.timestamp else None,
                "event_category": log.event_category,
                "event_action": log.event_action,
                "action_status": log.action_status,
                "resource_accessed": log.resource_accessed,
                "event_metadata": log.payload
            } for log in logs
        ]
    }
