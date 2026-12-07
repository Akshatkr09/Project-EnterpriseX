import { Router } from "express";
import { authenticate } from "../../middleware/auth.js";
import * as auth from "./auth.routes.js";

export const authRouter = Router();

authRouter.post("/login", auth.login);
authRouter.post("/refresh", auth.refresh);
authRouter.post("/logout", auth.logout);
authRouter.get("/me", authenticate, auth.me);
authRouter.post("/change-password", authenticate, auth.changePassword);
