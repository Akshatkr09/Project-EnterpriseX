from datetime import date
from decimal import Decimal

import pytest

from app.finance import (
    BankLine,
    JournalLine,
    JournalRequest,
    ReconciliationRequest,
    TaxLineInput,
    TaxRequest,
    calculate_tax,
    reconcile,
    validate_journal,
)


def test_balanced_journal_is_valid():
    result = validate_journal(
        JournalRequest(
            memo="Test entry",
            lines=[
                JournalLine(account_code="1200", debit=Decimal("100.00")),
                JournalLine(account_code="2100", credit=Decimal("100.00")),
            ],
        )
    )
    assert result.valid is True
    assert result.total_debit == Decimal("100.00")
    assert result.total_credit == Decimal("100.00")
    assert result.errors == []


def test_unbalanced_journal_is_rejected():
    result = validate_journal(
        JournalRequest(
            memo="Broken entry",
            lines=[
                JournalLine(account_code="1200", debit=Decimal("100.00")),
                JournalLine(account_code="2100", credit=Decimal("99.99")),
            ],
        )
    )
    assert result.valid is False
    assert "Journal is not balanced" in result.errors


def test_journal_rejects_same_account_and_double_sided_lines():
    result = validate_journal(
        JournalRequest(
            memo="Invalid lines",
            lines=[
                JournalLine(account_code="1200", debit=Decimal("10"), credit=Decimal("10")),
                JournalLine(account_code="1200", credit=Decimal("10")),
            ],
        )
    )
    assert result.valid is False
    assert any("both be set" in error for error in result.errors)
    assert any("at least two accounts" in error for error in result.errors)


def test_tax_calculation_uses_half_up_rounding():
    result = calculate_tax(
        TaxRequest(
            lines=[TaxLineInput(quantity=Decimal("3"), unit_price=Decimal("19.99"), tax_rate=Decimal("7.5"))]
        )
    )
    assert result.subtotal == Decimal("59.97")
    assert result.tax_total == Decimal("4.50")
    assert result.total == Decimal("64.47")


def test_tax_inclusive_prices_are_back_calculated():
    result = calculate_tax(
        TaxRequest(
            prices_include_tax=True,
            lines=[TaxLineInput(quantity=Decimal("1"), unit_price=Decimal("100"), tax_rate=Decimal("10"))],
        )
    )
    assert result.subtotal == Decimal("90.91")
    assert result.tax_total == Decimal("9.09")
    assert result.total == Decimal("100.00")


def test_reconciliation_prefers_reference_and_respects_tolerance():
    request = ReconciliationRequest(
        payments=[
            BankLine(id="p1", amount=Decimal("500"), reference="INV-1", date=date(2026, 1, 1)),
            BankLine(id="p2", amount=Decimal("200"), reference=None, date=date(2026, 1, 10)),
        ],
        bank_lines=[
            BankLine(id="b1", amount=Decimal("500"), reference="inv-1", date=date(2026, 1, 2)),
            BankLine(id="b2", amount=Decimal("200"), reference=None, date=date(2026, 2, 10)),
        ],
    )
    result = reconcile(request)
    assert [match.payment_id for match in result.matched] == ["p1"]
    assert result.unmatched_payments == ["p2"]
    assert result.unmatched_bank_lines == ["b2"]
    assert result.matched_amount == Decimal("500")


@pytest.mark.parametrize(
    "lines",
    [
        [],
        [JournalLine(account_code="1200", debit=Decimal("1"))],
    ],
)
def test_journal_requires_two_lines_at_schema_level(lines):
    with pytest.raises(ValueError):
        JournalRequest(memo="short", lines=lines)
