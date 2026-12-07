import { describe, expect, it } from "vitest";
import { date, initials, money, quantity, titleCase } from "@/lib/format";

describe("format helpers", () => {
  it("formats currency with two decimals", () => {
    expect(money("1350")).toBe("$1,350.00");
    expect(money(0)).toBe("$0.00");
    expect(money(null)).toBe("$0.00");
  });

  it("trims trailing zeros from whole quantities only", () => {
    expect(quantity("10.000")).toBe("10");
    expect(quantity("2.500")).toBe("2.50");
    expect(quantity(null)).toBe("0");
  });

  it("converts enum-style values to readable labels", () => {
    expect(titleCase("PENDING_APPROVAL")).toBe("Pending Approval");
    expect(titleCase("BANK_TRANSFER")).toBe("Bank Transfer");
  });

  it("derives initials from a name", () => {
    expect(initials("Avery Admin")).toBe("AA");
    expect(initials("Morgan")).toBe("M");
  });

  it("renders an em dash for missing dates", () => {
    expect(date(null)).toBe("—");
    expect(date("2026-12-07T00:00:00.000Z")).toContain("2026");
  });
});
