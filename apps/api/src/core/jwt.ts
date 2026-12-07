import crypto from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { config } from "./config.js";
import type { Role } from "@prisma/client";

export interface AccessPayload {
  sub: string;
  org: string;
  role: Role;
}

export interface RefreshPayload {
  sub: string;
  jti: string;
}

export function signAccessToken(user: { id: string; organizationId: string; role: Role }) {
  return jwt.sign({ org: user.organizationId, role: user.role }, config.JWT_ACCESS_SECRET, {
    subject: user.id,
    issuer: "enterprisex",
    expiresIn: config.ACCESS_TOKEN_TTL as SignOptions["expiresIn"],
  });
}

export function signRefreshToken(userId: string) {
  return jwt.sign({ jti: crypto.randomUUID() }, config.JWT_REFRESH_SECRET, {
    subject: userId,
    issuer: "enterprisex",
    expiresIn: `${config.REFRESH_TOKEN_TTL_DAYS}d`,
  });
}

export function verifyAccessToken(token: string): AccessPayload {
  return jwt.verify(token, config.JWT_ACCESS_SECRET, {
    issuer: "enterprisex",
  }) as AccessPayload;
}

export function verifyRefreshToken(token: string): RefreshPayload {
  return jwt.verify(token, config.JWT_REFRESH_SECRET, {
    issuer: "enterprisex",
  }) as RefreshPayload;
}

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
