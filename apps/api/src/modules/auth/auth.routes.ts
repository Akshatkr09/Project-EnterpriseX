import type { CookieOptions, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../core/db.js";
import { config } from "../../core/config.js";
import { asyncHandler, unauthorized } from "../../core/errors.js";
import { hashToken, signAccessToken, signRefreshToken, verifyRefreshToken } from "../../core/jwt.js";
import { audit } from "../../core/audit.js";
import { rateLimit } from "../../core/redis.js";
import { authUser } from "../../core/authz.js";
import { PERMISSIONS } from "../../core/permissions.js";

const REFRESH_COOKIE = "ex_refresh";
const loginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

function publicUser(user: {
  id: string;
  organizationId: string;
  branchId: string | null;
  warehouseId: string | null;
  departmentId: string | null;
  email: string;
  name: string;
  role: string;
  approvalLimit: { toString(): string } | null;
}) {
  return {
    ...user,
    approvalLimit: user.approvalLimit?.toString() ?? null,
    permissions: PERMISSIONS[user.role as keyof typeof PERMISSIONS] ?? [],
  };
}

function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    // SameSite=None is only honoured by browsers on Secure connections.
    secure: config.COOKIE_SECURE || config.COOKIE_SAME_SITE === "none",
    sameSite: config.COOKIE_SAME_SITE,
    path: "/api/v1/auth",
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions());
}

async function issueTokens(user: {
  id: string;
  organizationId: string;
  role: import("@prisma/client").Role;
}, userAgent?: string) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user.id);
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
      userAgent: userAgent?.slice(0, 200),
    },
  });
  return { accessToken, refreshToken };
}

export const login = asyncHandler(async (req: Request, res: Response) => {
  const body = loginSchema.parse(req.body);
  const limit = await rateLimit(`login:${req.ip}:${body.email.toLowerCase()}`, 10, 60);
  if (!limit.allowed) {
    res.status(429).json({
      error: { code: "RATE_LIMITED", message: "Too many login attempts. Try again shortly." },
      requestId: req.requestId,
    });
    return;
  }

  const user = await prisma.user.findFirst({
    where: { email: { equals: body.email, mode: "insensitive" } },
  });
  const valid = user ? await bcrypt.compare(body.password, user.passwordHash) : false;
  if (!user || !valid || !user.isActive) throw unauthorized("Invalid email or password");

  const tokens = await issueTokens(user, req.header("user-agent"));
  setRefreshCookie(res, tokens.refreshToken);
  await audit(prisma, {
    organizationId: user.organizationId,
    actorId: user.id,
    action: "LOGIN",
    entityType: "User",
    entityId: user.id,
    request: req,
  });
  res.json({ accessToken: tokens.accessToken, user: publicUser(user) });
});

export const refresh = asyncHandler(async (req: Request, res: Response) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE] ?? req.body?.refreshToken;
  if (!token) throw unauthorized("Refresh token missing");

  let payload;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    throw unauthorized("Refresh token is invalid or expired");
  }

  const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!stored || stored.revokedAt || stored.expiresAt < new Date() || stored.userId !== payload.sub) {
    throw unauthorized("Refresh token has been revoked");
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.isActive) throw unauthorized("Account is inactive");

  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revokedAt: new Date() },
  });
  const tokens = await issueTokens(user, req.header("user-agent"));
  setRefreshCookie(res, tokens.refreshToken);
  res.json({ accessToken: tokens.accessToken, user: publicUser(user) });
});

export const logout = asyncHandler(async (req: Request, res: Response) => {
  const token: string | undefined = req.cookies?.[REFRESH_COOKIE] ?? req.body?.refreshToken;
  if (token) {
    await prisma.refreshToken
      .updateMany({ where: { tokenHash: hashToken(token) }, data: { revokedAt: new Date() } })
      .catch(() => undefined);
  }
  res.clearCookie(REFRESH_COOKIE, {
    path: "/api/v1/auth",
    secure: config.COOKIE_SECURE || config.COOKIE_SAME_SITE === "none",
    sameSite: config.COOKIE_SAME_SITE,
  });
  res.json({ ok: true });
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const auth = authUser(req);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: auth.id },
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
    },
  });
  const userWithPermissions = publicUser(user);
  res.json({
    user: userWithPermissions,
    permissions: userWithPermissions.permissions,
    organization: await prisma.organization.findUnique({ where: { id: auth.organizationId } }),
  });
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const auth = authUser(req);
  const body = z
    .object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(200) })
    .parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.id } });
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) {
    throw unauthorized("Current password is incorrect");
  }
  await prisma.user.update({
    where: { id: auth.id },
    data: { passwordHash: await bcrypt.hash(body.newPassword, 12) },
  });
  await prisma.refreshToken.updateMany({
    where: { userId: auth.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  res.json({ ok: true });
});

// Re-exported for tests that need a deterministic cookie name.
export const refreshCookieName = REFRESH_COOKIE;
export const randomNonce = randomUUID;
