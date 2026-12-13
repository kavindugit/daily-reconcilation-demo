from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware
from jose import jwt
from app import auth
from app.database import SessionLocal
from app.models import AuditLog
import uuid
import json
import traceback

class AuditMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # Generate or extract correlation ID
        correlation_id = request.headers.get("X-Correlation-ID") or str(uuid.uuid4())
        
        # Prepare basic info
        ip_address = request.client.host if request.client else None
        user_agent = request.headers.get("user-agent", "Unknown")
        route = request.url.path
        method = request.method
        
        # We try to extract user from headers or auth middleware if available
        # Usually auth happens later in the route, but let's try to get it if set
        # Actually in FastAPI, request.state.user might be set if there is an auth middleware before this
        user_id = "Anonymous"
        
        event_category = "DATA_ACCESS" if method == "GET" else "DATA_MODIFICATION"
        if route.startswith("/api/auth"):
            event_category = "AUTHENTICATION"

        action_status = "SUCCESS"
        metadata = {
            "method": method,
            "query_params": dict(request.query_params)
        }
        
        # Note: reading body in middleware can consume the stream and hang the app
        # So we stick to logging the route and outcome.
        
        try:
            response = await call_next(request)
            
            # Update status based on response
            if response.status_code >= 500:
                action_status = "FAILURE"
            elif response.status_code >= 400:
                action_status = "DENIED" if response.status_code in [401, 403] else "FAILURE"
                
            metadata["status_code"] = response.status_code
            
            # Inject correlation ID into response headers
            response.headers["X-Correlation-ID"] = correlation_id
            
        except Exception as e:
            action_status = "FAILURE"
            metadata["error"] = str(e)
            metadata["traceback"] = traceback.format_exc()
            raise
        finally:
            # Only log API calls (skip static files/uploads/docs)
            if route.startswith("/api/") and route not in ("/api/health", "/api/metrics"):
                db = SessionLocal()
                try:
                    # In a real scenario we'd try to get the user from request.state
                    if hasattr(request.state, "user") and request.state.user:
                        user_id = getattr(request.state.user, "username", "Anonymous")
                    else:
                        auth_header = request.headers.get("authorization") or request.headers.get("Authorization")
                        if auth_header and auth_header.lower().startswith("bearer "):
                            token = auth_header.split(" ", 1)[1].strip()
                            try:
                                payload = jwt.decode(token, auth.SECRET_KEY, algorithms=[auth.ALGORITHM])
                                user_id = payload.get("sub") or "Anonymous"
                            except Exception:
                                user_id = "Anonymous"
                    
                    log_entry = AuditLog(
                        correlation_id=correlation_id,
                        user_id=user_id,
                        ip_address=ip_address,
                        user_agent=user_agent,
                        event_category=event_category,
                        event_action=f"{method} {route}",
                        action_status=action_status,
                        resource_accessed=route,
                        payload=metadata
                    )
                    db.add(log_entry)
                    db.commit()
                except Exception as db_e:
                    print(f"Failed to save audit log: {db_e}")
                finally:
                    db.close()
                    
        return response
