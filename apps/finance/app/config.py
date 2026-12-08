"""EnterpriseX finance and reporting service (FastAPI).

This service owns computation and read-only analytics. PostgreSQL remains the
system of record and is written exclusively by the Express API.
"""

from pathlib import Path
import os

from dotenv import load_dotenv


# Load local env files for development; container env vars always win.
# The service root is apps/finance both locally and in the image (/srv).
_service_root = Path(__file__).resolve().parents[1]
_candidates = [_service_root / ".env"]
if len(_service_root.parents) > 1:
    _candidates.append(_service_root.parents[1] / ".env")
for candidate in _candidates:
    load_dotenv(candidate, override=False)


class Settings:
    database_url: str = os.getenv(
        "FINANCE_DATABASE_URL",
        "postgresql://enterprisex:enterprisex@localhost:5450/enterprisex",
    )
    internal_token: str = os.getenv("FINANCE_SERVICE_TOKEN", "dev-internal-token-change-me")
    # Empty means "auto": TLS for remote hosts, no TLS for localhost.
    database_ssl: str = os.getenv("FINANCE_DATABASE_SSL", "").strip().lower()
    app_name: str = "EnterpriseX Finance Service"
    version: str = "1.0.0"


settings = Settings()
