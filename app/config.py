import os
import secrets


def get_database_url() -> str:
    raw = os.environ.get("DATABASE_URL", "").strip()
    if not raw:
        return "sqlite:///./unitrack.db"
    if raw.startswith("postgres://"):
        return raw.replace("postgres://", "postgresql+pg8000://", 1)
    if raw.startswith("postgresql://"):
        return raw.replace("postgresql://", "postgresql+pg8000://", 1)
    return raw


DATABASE_URL = get_database_url()
SECRET_KEY = os.environ.get("SECRET_KEY", "").strip() or secrets.token_hex(32)
SESSION_COOKIE_NAME = "unitrack_session"
SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 14  # 14 days
MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB
ALLOWED_EXTENSIONS = {
    ".pdf",
    ".doc",
    ".docx",
    ".ppt",
    ".pptx",
    ".xls",
    ".xlsx",
    ".txt",
    ".md",
    ".csv",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".zip",
}
