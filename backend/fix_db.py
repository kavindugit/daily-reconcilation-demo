from app.database import SessionLocal
from app.models import SalesReconciliationSession

db = SessionLocal()
try:
    sessions = db.query(SalesReconciliationSession).all()
    count = 0
    for s in sessions:
        if s.session_data.get("submission_status") == "PENDING" and s.session_data.get("status") != "DRAFT":
            s.session_data["status"] = "DRAFT"
            count += 1
            # SQLAlchemy jsonb mutation detection requires assigning a new dict or using flag_modified
            from sqlalchemy.orm.attributes import flag_modified
            flag_modified(s, "session_data")
    db.commit()
    print(f"Fixed {count} corrupted sessions.")
finally:
    db.close()
