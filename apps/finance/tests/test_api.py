from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

client = TestClient(app)


def test_health_live():
    response = client.get("/health/live")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_reports_require_internal_token():
    response = client.get("/api/v1/reports/summary?organizationId=org_demo")
    assert response.status_code == 401
    assert "internal service token" in response.json()["detail"]


def test_journal_validation_endpoint():
    response = client.post(
        "/api/v1/finance/validate-journal",
        headers={"x-internal-token": settings.internal_token},
        json={
            "memo": "API validation",
            "lines": [
                {"account_code": "1200", "debit": 50},
                {"account_code": "2100", "credit": 50},
            ],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["total_debit"] == "50.00"


def test_invalid_payload_returns_422():
    response = client.post(
        "/api/v1/finance/validate-journal",
        headers={"x-internal-token": settings.internal_token},
        json={"memo": "x", "lines": [{"account_code": "1200", "debit": -1}]},
    )
    assert response.status_code == 422


def test_tax_endpoint_is_deterministic():
    payload = {
        "lines": [{"quantity": 2, "unit_price": 10, "tax_rate": 10}],
        "prices_include_tax": False,
    }
    first = client.post(
        "/api/v1/finance/tax",
        headers={"x-internal-token": settings.internal_token},
        json=payload,
    )
    second = client.post(
        "/api/v1/finance/tax",
        headers={"x-internal-token": settings.internal_token},
        json=payload,
    )
    assert first.status_code == 200
    assert first.json() == second.json()
    assert first.json()["total"] == "22.00"
