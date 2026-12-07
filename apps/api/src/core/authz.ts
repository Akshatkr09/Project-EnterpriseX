import type { Request } from "express";
import type { Prisma, Role } from "@prisma/client";
import { forbidden } from "./errors.js";

export interface AuthUser {
  id: string;
  organizationId: string;
  branchId: string | null;
  warehouseId: string | null;
  departmentId: string | null;
  email: string;
  name: string;
  role: Role;
  approvalLimit: string | null;
}

export function authUser(req: Request): AuthUser {
  if (!req.auth) throw new Error("Authenticated route accessed without auth context");
  return req.auth;
}

const ORG_WIDE_ROLES = new Set<Role>(["ADMIN", "MANAGER", "FINANCE"]);

/** Branch-level filter for operational roles; managers/finance/admin see the org. */
export function branchFilter(auth: AuthUser): Prisma.StringFilter | string | undefined {
  if (ORG_WIDE_ROLES.has(auth.role)) return undefined;
  return auth.branchId ?? "__no_branch__";
}

export function ensureBranchAccess(auth: AuthUser, branchId: string) {
  if (ORG_WIDE_ROLES.has(auth.role)) return;
  if (!auth.branchId || auth.branchId !== branchId) {
    throw forbidden("You do not have access to this branch");
  }
}

export function ensureWarehouseAccess(auth: AuthUser, warehouseId: string) {
  if (auth.role !== "WAREHOUSE") return;
  if (!auth.warehouseId || auth.warehouseId !== warehouseId) {
    throw forbidden("You do not have access to this warehouse");
  }
}

export function assertApprovalLimit(auth: AuthUser, amount: number) {
  if (auth.role === "ADMIN") return;
  if (auth.approvalLimit === null) {
    throw forbidden("No approval limit is assigned to your account");
  }
  if (amount > Number(auth.approvalLimit)) {
    throw forbidden(`Amount exceeds your approval limit of ${auth.approvalLimit}`);
  }
}
