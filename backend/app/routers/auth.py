from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm, OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session
from datetime import timedelta
from app import models, auth
from app.database import get_db

router = APIRouter()

# ── Shared role groups (single source of truth for the backend) ──────────────
# Roles that can see every branch / SBU and edit every slip.
FULL_ACCESS_ROLES = ["admin", "accountant", "accountant_higher", "superadmin"]
# Roles considered accountants.
ACCOUNTANT_ROLES = ["accountant", "accountant_higher"]
# Roles that may transfer surplus funds.
SURPLUS_TRANSFER_ROLES = ["accountant", "accountant_higher", "superadmin"]
# Roles that may approve supplier invoices (Owner Approvals).
INVOICE_APPROVER_ROLES = ["admin", "accountant_higher", "superadmin"]


def display_name(user) -> str:
    """Human-readable name for activity tracking (falls back to the username)."""
    return (getattr(user, "full_name", None) or getattr(user, "username", None) or "Unknown")

@router.post("/login")
def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.username == form_data.username).first()
    if not user or not auth.verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    access_token_expires = timedelta(minutes=auth.ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = auth.create_access_token(
        data={"sub": user.username, "role": user.role, "name": display_name(user)}, expires_delta=access_token_expires
    )
    return {"access_token": access_token, "token_type": "bearer", "username": user.username, "role": user.role, "full_name": user.full_name}

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")

def get_current_auditor_or_admin(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
        
    user = db.query(models.User).filter(models.User.username == username).first()
    if not user:
        raise credentials_exception
        
    if user.role not in FULL_ACCESS_ROLES:
        raise HTTPException(status_code=403, detail="Not authorized. Accountant or Admin access required.")
    return user

def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
        
    user = db.query(models.User).filter(models.User.username == username).first()
    if not user:
        raise credentials_exception
    return user

# Roles allowed to ACCEPT / REJECT / APPROVE (handwriting queue, cancel mismatches,
# supplier invoice approval, surplus transfer). Plain accountants and admins are read-only here.
APPROVER_ROLES = ["accountant_higher", "superadmin"]

def require_approver(current_user: models.User = Depends(get_current_user)):
    if current_user.role not in APPROVER_ROLES:
        raise HTTPException(status_code=403, detail="Only the Accountant (Higher) or Super Admin can accept, reject or approve.")
    return current_user
