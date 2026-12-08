from __future__ import annotations

import json
import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Query, Request
from fastapi.responses import JSONResponse, Response

from .auth import require_internal_token
from .config import settings
from .db import close_pool, database_ready, init_pool
from .finance import (
    JournalRequest,
    JournalResponse,
    ReconciliationRequest,
    ReconciliationResponse,
    TaxRequest,
    TaxResponse,
    calculate_tax,
    reconcile,
    validate_journal,
)
from .reports import aging, financials, inventory, journal_csv, parse_range, summary

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("enterprisex-finance")


@asynccontextmanager
async def lifespan(_: FastAPI):
    await init_pool()
    logger.info("Finance service started")
    yield
    await close_pool()
    logger.info("Finance service stopped")


app = FastAPI(
    title=settings.app_name,
    version=settings.version,
    description=(
        "Read-only reporting and deterministic finance processing for EnterpriseX. "
        "Data endpoints require the x-internal-token shared with the Express API."
    ),
    lifespan=lifespan,
)


@app.middleware("http")
async def request_logging(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        logger.exception(
            json.dumps(
                {
                    "requestId": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": 500,
                    "durationMs": round((time.perf_counter() - started) * 1000, 1),
                }
            )
        )
        raise
    response.headers["x-request-id"] = request_id
    logger.info(
        json.dumps(
            {
                "requestId": request_id,
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "durationMs": round((time.perf_counter() - started) * 1000, 1),
            }
        )
    )
    return response


@app.exception_handler(Exception)
async def unhandled_exception(_: Request, error: Exception):
    logger.exception("Unhandled finance service error")
    return JSONResponse(
        status_code=500,
        content={"error": {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred"}},
    )


@app.get("/health/live", tags=["health"])
async def live():
    return {"status": "ok", "service": "enterprisex-finance", "version": settings.version}


@app.get("/health/ready", tags=["health"])
async def ready():
    database = await database_ready()
    return JSONResponse(
        status_code=200 if database else 503,
        content={"status": "ready" if database else "not_ready", "checks": {"database": database}},
    )


@app.get(
    "/api/v1/reports/summary",
    tags=["reports"],
    dependencies=[Depends(require_internal_token)],
)
async def report_summary(
    organization_id: str = Query(alias="organizationId", min_length=1, max_length=64),
    from_value: str | None = Query(default=None, alias="from"),
    to_value: str | None = Query(default=None, alias="to"),
):
    from_date, to_date = parse_range(from_value, to_value)
    return await summary(organization_id, from_date, to_date)


@app.get(
    "/api/v1/reports/financials",
    tags=["reports"],
    dependencies=[Depends(require_internal_token)],
)
async def report_financials(
    organization_id: str = Query(alias="organizationId", min_length=1, max_length=64),
    from_value: str | None = Query(default=None, alias="from"),
    to_value: str | None = Query(default=None, alias="to"),
):
    from_date, to_date = parse_range(from_value, to_value, default_days=365)
    return await financials(organization_id, from_date, to_date)


@app.get(
    "/api/v1/reports/inventory",
    tags=["reports"],
    dependencies=[Depends(require_internal_token)],
)
async def report_inventory(
    organization_id: str = Query(alias="organizationId", min_length=1, max_length=64),
):
    return await inventory(organization_id)


@app.get(
    "/api/v1/reports/aging",
    tags=["reports"],
    dependencies=[Depends(require_internal_token)],
)
async def report_aging(
    organization_id: str = Query(alias="organizationId", min_length=1, max_length=64),
):
    return await aging(organization_id)


@app.get(
    "/api/v1/reports/export/journal.csv",
    tags=["reports"],
    dependencies=[Depends(require_internal_token)],
)
async def export_journal(
    organization_id: str = Query(alias="organizationId", min_length=1, max_length=64),
    from_value: str | None = Query(default=None, alias="from"),
    to_value: str | None = Query(default=None, alias="to"),
):
    from_date, to_date = parse_range(from_value, to_value)
    content = await journal_csv(organization_id, from_date, to_date)
    return Response(
        content=content,
        media_type="text/csv",
        headers={"content-disposition": "attachment; filename=enterprisex-journal.csv"},
    )


@app.post(
    "/api/v1/finance/validate-journal",
    response_model=JournalResponse,
    tags=["finance"],
    dependencies=[Depends(require_internal_token)],
)
async def validate_journal_endpoint(request: JournalRequest):
    return validate_journal(request)


@app.post(
    "/api/v1/finance/tax",
    response_model=TaxResponse,
    tags=["finance"],
    dependencies=[Depends(require_internal_token)],
)
async def tax_endpoint(request: TaxRequest):
    return calculate_tax(request)


@app.post(
    "/api/v1/finance/reconcile",
    response_model=ReconciliationResponse,
    tags=["finance"],
    dependencies=[Depends(require_internal_token)],
)
async def reconcile_endpoint(request: ReconciliationRequest):
    return reconcile(request)
