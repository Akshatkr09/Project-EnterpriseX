from __future__ import annotations

import secrets

from fastapi import Header, HTTPException, status

from .config import settings


async def require_internal_token(
    x_internal_token: str | None = Header(default=None, alias="x-internal-token"),
) -> None:
    """Only the Express API (or an operator) may call data endpoints."""
    if not x_internal_token or not secrets.compare_digest(x_internal_token, settings.internal_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid internal service token is required",
        )
