import type { NextFunction, Request, Response } from "express";
import { prisma } from "../core/db.js";
import { unauthorized } from "../core/errors.js";
import { verifyAccessToken } from "../core/jwt.js";
import type { AuthUser } from "../core/authz.js";

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) throw unauthorized();
    const token = header.slice("Bearer ".length).trim();
    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw unauthorized("Access token is invalid or expired");
    }
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        organizationId: true,
        branchId: true,
        warehouseId: true,
        departmentId: true,
        email: true,
        name: true,
        role: true,
        approvalLimit: true,
        isActive: true,
      },
    });
    if (!user || !user.isActive || user.organizationId !== payload.org) {
      throw unauthorized("Account is inactive or no longer valid");
    }
    const { isActive: _isActive, ...safe } = user;
    req.auth = {
      ...safe,
      approvalLimit: safe.approvalLimit?.toString() ?? null,
    } satisfies AuthUser;
    next();
  } catch (error) {
    next(error);
  }
}
