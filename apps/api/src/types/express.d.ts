import type { AuthUser } from "../core/authz.js";

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthUser;
      rawBody?: Buffer;
    }
  }
}

export {};
