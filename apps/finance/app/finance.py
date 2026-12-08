from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Literal

from pydantic import BaseModel, Field, field_validator


MONEY = Decimal("0.01")


def q2(value: Decimal) -> Decimal:
    return value.quantize(MONEY, rounding=ROUND_HALF_UP)


class JournalLine(BaseModel):
    account_code: str = Field(min_length=1, max_length=20)
    debit: Decimal = Field(default=Decimal("0"), ge=0)
    credit: Decimal = Field(default=Decimal("0"), ge=0)
    description: str | None = Field(default=None, max_length=300)

    @field_validator("debit", "credit")
    @classmethod
    def finite(cls, value: Decimal) -> Decimal:
        if value > Decimal("999999999999"):
            raise ValueError("amount is too large")
        return q2(value)


class JournalRequest(BaseModel):
    memo: str = Field(min_length=3, max_length=500)
    lines: list[JournalLine] = Field(min_length=2, max_length=500)


class JournalResponse(BaseModel):
    valid: bool
    total_debit: Decimal
    total_credit: Decimal
    errors: list[str]


class TaxLineInput(BaseModel):
    quantity: Decimal = Field(gt=0, le=Decimal("1000000"))
    unit_price: Decimal = Field(ge=0, le=Decimal("1000000000"))
    tax_rate: Decimal = Field(ge=0, le=100)


class TaxRequest(BaseModel):
    lines: list[TaxLineInput] = Field(min_length=1, max_length=10000)
    prices_include_tax: bool = False


class TaxLineResult(BaseModel):
    net: Decimal
    tax: Decimal
    gross: Decimal


class TaxResponse(BaseModel):
    lines: list[TaxLineResult]
    subtotal: Decimal
    tax_total: Decimal
    total: Decimal
    currency: str = "USD"


class BankLine(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    amount: Decimal = Field(gt=0)
    reference: str | None = Field(default=None, max_length=100)
    date: date


class ReconciliationRequest(BaseModel):
    payments: list[BankLine] = Field(max_length=5000)
    bank_lines: list[BankLine] = Field(max_length=5000)
    date_tolerance_days: int = Field(default=2, ge=0, le=30)


class MatchPair(BaseModel):
    payment_id: str
    bank_line_id: str
    amount: Decimal
    day_difference: int


class ReconciliationResponse(BaseModel):
    matched: list[MatchPair]
    unmatched_payments: list[str]
    unmatched_bank_lines: list[str]
    matched_amount: Decimal


def validate_journal(request: JournalRequest) -> JournalResponse:
    errors: list[str] = []
    total_debit = Decimal("0")
    total_credit = Decimal("0")
    seen_codes: set[str] = set()

    for index, line in enumerate(request.lines, start=1):
        if not line.account_code.strip():
            errors.append(f"Line {index}: account code is required")
        seen_codes.add(line.account_code)
        if line.debit > 0 and line.credit > 0:
            errors.append(f"Line {index}: debit and credit cannot both be set")
        if line.debit == 0 and line.credit == 0:
            errors.append(f"Line {index}: debit or credit is required")
        total_debit += line.debit
        total_credit += line.credit

    if q2(total_debit) != q2(total_credit):
        errors.append("Journal is not balanced")
    if q2(total_debit) <= 0:
        errors.append("Journal total must be greater than zero")
    if len(seen_codes) < 2:
        errors.append("A journal entry must use at least two accounts")

    return JournalResponse(
        valid=not errors,
        total_debit=q2(total_debit),
        total_credit=q2(total_credit),
        errors=errors,
    )


def calculate_tax(request: TaxRequest) -> TaxResponse:
    results: list[TaxLineResult] = []
    subtotal = Decimal("0")
    tax_total = Decimal("0")
    for line in request.lines:
        raw = Decimal(line.quantity) * Decimal(line.unit_price)
        if request.prices_include_tax:
            net = q2(raw / (Decimal("1") + line.tax_rate / Decimal("100")))
            gross = q2(raw)
            tax = q2(gross - net)
        else:
            net = q2(raw)
            tax = q2(net * line.tax_rate / Decimal("100"))
            gross = q2(net + tax)
        subtotal += net
        tax_total += tax
        results.append(TaxLineResult(net=net, tax=tax, gross=gross))
    return TaxResponse(
        lines=results,
        subtotal=q2(subtotal),
        tax_total=q2(tax_total),
        total=q2(subtotal + tax_total),
    )


def reconcile(request: ReconciliationRequest) -> ReconciliationResponse:
    """Deterministic greedy matching on amount, then reference, then date."""
    unmatched_bank = {line.id: line for line in request.bank_lines}
    matched: list[MatchPair] = []
    unmatched_payments: list[str] = []
    matched_amount = Decimal("0")

    for payment in sorted(request.payments, key=lambda item: item.id):
        candidates = []
        for bank in unmatched_bank.values():
            if q2(bank.amount) != q2(payment.amount):
                continue
            day_difference = abs((bank.date - payment.date).days)
            if day_difference > request.date_tolerance_days:
                continue
            reference_equal = bool(
                payment.reference
                and bank.reference
                and payment.reference.strip().lower() == bank.reference.strip().lower()
            )
            candidates.append((not reference_equal, day_difference, bank.id, bank))
        if not candidates:
            unmatched_payments.append(payment.id)
            continue
        candidates.sort(key=lambda item: (item[0], item[1], item[2]))
        _, day_difference, bank_id, bank = candidates[0]
        unmatched_bank.pop(bank_id)
        matched.append(
            MatchPair(
                payment_id=payment.id,
                bank_line_id=bank.id,
                amount=q2(payment.amount),
                day_difference=day_difference,
            )
        )
        matched_amount += payment.amount

    return ReconciliationResponse(
        matched=matched,
        unmatched_payments=unmatched_payments,
        unmatched_bank_lines=sorted(unmatched_bank.keys()),
        matched_amount=q2(matched_amount),
    )
