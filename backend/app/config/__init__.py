import os
from pathlib import Path

# Absolute path to the backend directory
BACKEND_DIR = Path(__file__).resolve().parent.parent.parent

# The central uploads directory
# If running locally (outside docker), BACKEND_DIR is .../backend
# If running inside docker, BACKEND_DIR is /app
if BACKEND_DIR.name == "backend":
    BASE_UPLOADS_DIR = BACKEND_DIR.parent / "uploads"
else:
    BASE_UPLOADS_DIR = BACKEND_DIR / "uploads"
