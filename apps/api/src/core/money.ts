import type { Request } from "express";
import { Prisma } from "@prisma/client";
import { badRequest } from "./errors.js";

export function num(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return Number(value.toString());
}

export function money(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function qty(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return new Prisma.Decimal(value).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function round2(value: Prisma.Decimal | number | string): number {
  return Number(money(value).toString());
}

export function lineAmounts(quantity: number, unitPrice: number, taxRate: number) {
  const net = money(new Prisma.Decimal(quantity).mul(unitPrice));
  const tax = money(net.mul(taxRate).div(100));
  const gross = money(net.add(tax));
  return { net, tax, gross };
}

export function getPagination(req: Request) {
  const page = Math.max(1, Number(req.query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25) || 25));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export function paginated<T>(data: T[], total: number, page: number, pageSize: number) {
  return {
    data,
    meta: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export function parseDate(value: unknown, fieldName: string): Date {
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw badRequest(`${fieldName} must be a valid date`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw badRequest(`${fieldName} must be a valid date`);
  return date;
}

export function dateRange(req: Request, defaultDays = 30) {
  const to = req.query.to ? parseDate(req.query.to, "to") : new Date();
  const from = req.query.from
    ? parseDate(req.query.from, "from")
    : new Date(to.getTime() - defaultDays * 24 * 60 * 60 * 1000);
  if (from > to) throw badRequest("from must be before to");
  if (to.getTime() - from.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw badRequest("Date range cannot exceed 366 days");
  }
  return { from, to };
}

export function normalisePageSort(
  sort: unknown,
  allowed: Record<string, string>,
  fallback: string,
): Record<string, "asc" | "desc"> {
  if (typeof sort !== "string" || !allowed[sort]) return { [fallback]: "desc" };
  const [field, direction] = sort.split(":");
  const column = allowed[field];
  if (!column) return { [fallback]: "desc" };
  return { [column]: direction === "asc" ? "asc" : "desc" };
}
