"""Small deterministic performance benchmark for the tax calculator.

Run: python -m pytest tests/test_benchmark.py -q -s
"""

import time
from decimal import Decimal

from app.finance import TaxLineInput, TaxRequest, calculate_tax


def test_tax_benchmark_ten_thousand_lines():
    request = TaxRequest(
        lines=[
            TaxLineInput(quantity=Decimal("2"), unit_price=Decimal("19.99"), tax_rate=Decimal("7.5"))
            for _ in range(10_000)
        ]
    )
    started = time.perf_counter()
    result = calculate_tax(request)
    elapsed = time.perf_counter() - started
    print(f"10,000 tax lines calculated in {elapsed:.3f}s")
    assert len(result.lines) == 10_000
    assert elapsed < 5.0
