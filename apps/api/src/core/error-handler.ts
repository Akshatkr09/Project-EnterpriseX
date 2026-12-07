import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { AppError } from "./errors.js";
import { logger } from "./logger.js";

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.originalUrl} not found` },
    requestId: req.requestId,
  });
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
) {
  let statusCode = 500;
  let code = "INTERNAL_ERROR";
  let message = "An unexpected error occurred";
  let details: unknown;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    code = error.code;
    message = error.message;
    details = error.details;
  } else if (error instanceof ZodError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Invalid request input";
    details = error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  } else if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      statusCode = 409;
      code = "DUPLICATE";
      message = "A record with the same unique value already exists";
      details = { fields: error.meta?.target };
    } else if (error.code === "P2025") {
      statusCode = 404;
      code = "NOT_FOUND";
      message = "Resource not found";
    } else if (error.code === "P2003") {
      statusCode = 409;
      code = "RELATION_CONFLICT";
      message = "The record is referenced by other data and cannot be changed";
    }
  }

  if (statusCode >= 500) {
    logger.error("Unhandled request error", {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      error: error instanceof Error ? error.message : String(error),
      stack: process.env.NODE_ENV === "production" ? undefined : (error as Error)?.stack,
    });
  } else {
    logger.warn("Request rejected", {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      code,
      message,
    });
  }

  res.status(statusCode).json({
    error: { code, message, ...(details ? { details } : {}) },
    requestId: req.requestId,
  });
}
