import type { NextFunction, Request, Response } from "express";
import { forbidden } from "../core/errors.js";
import { can } from "../core/permissions.js";

export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(forbidden());
    if (!can(req.auth.role, permission)) {
      return next(forbidden(`Missing permission: ${permission}`));
    }
    next();
  };
}

export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) return next(forbidden());
    next();
  };
}
