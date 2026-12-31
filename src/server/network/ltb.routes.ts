import { NextFunction, Response } from "express";
import { rateLimit } from "express-rate-limit";
import axios from "axios";
import { requireAuth, AuthenticatedRequest } from "../middleware/auth";
import { ExpressApp } from "../interfaces/ExpressTypes";
import { encryptSecret, stripAppPasswordSpaces } from "../utils/ltbCredentials.util";
import { assertLtbHandshakeConfigured, requestLtbApplicationPassword, verifyLtbCredentials } from "../utils/ltb.util";
import { logLtbFailure, type LtbMode, type LtbStage } from "../utils/ltbDiagnostics.util";
import {
  clearLtbLink,
  getLtbUser,
  saveConnectedLtbPassword,
  reserveLtbRequest,
  savePendingLtbLogin,
} from "../utils/ltbUser.util";
import { reserveDevLtbRequest, isLocalToolboxRequest, readLtbDevSession, writeLtbDevSession } from "../utils/ltbDevSession.util";
import type { LtbAppPassword } from "../../shared/interfaces/LtbUser";

function axiosStatus(err: unknown): number | undefined {
  if (axios.isAxiosError(err)) return err.response?.status;
  return undefined;
}

function localOnly(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!isLocalToolboxRequest(req)) return res.status(404).json({ error: "not_found" });
  if (req.method !== "GET" && !res.locals.ltbSessionId) {
    return res.status(401).json({ error: "Local session required" });
  }
  next();
}

async function reserveAccountRequest(userId: string) {
  const requestedAt = await reserveLtbRequest(userId);
  if (!requestedAt) return null;
  return (login: string) => savePendingLtbLogin(userId, login, requestedAt);
}

export const ltbRoutes = (app: ExpressApp) => {
  // Use authenticated identities, not Render's shared proxy IP. Email delivery also
  // has its own persistent one-minute cooldown, independent of this request budget.
  const limits = {
    windowMs: 60_000,
    standardHeaders: "draft-8" as const,
    legacyHeaders: false,
    keyGenerator: (req: AuthenticatedRequest, res: Response) =>
      req.user ? "user:" + req.user.id : "local:" + res.locals.ltbSessionId,
  };
  const connectLimit = rateLimit({
    ...limits,
    limit: 10,
    message: { error: "rate_limited", message: "Too many connection requests. Please try again in a minute." },
  });
  const verifyLimit = rateLimit({
    ...limits,
    limit: 5,
    message: { error: "rate_limited", message: "Too many verification attempts. Please try again in a minute." },
  });

  app.get("/api/ltb/status", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = await getLtbUser(req.user!.id);
    return res.json({
      status: user?.ltbStatus ?? "none",
      ltbLogin: user?.ltbLogin ?? null,
    });
  });

  const connect = (mode: LtbMode) => async (req: AuthenticatedRequest, res: Response) => {
    const startedAt = performance.now();
    const login = typeof req.body?.login === "string" ? req.body.login.trim() : "";
    if (!login) {
      return res.status(400).json({
        error: "login_required",
        message: "Enter your Legions Toolbox username or email.",
      });
    }

    try {
      assertLtbHandshakeConfigured();
    } catch (err) {
      logLtbFailure(mode, "configuration", startedAt, err);
      return res.status(500).json({
        error: "ltb_unavailable",
        message: "Legions Toolbox connection is not configured.",
      });
    }

    let stage: LtbStage = "reserve_request";
    try {
      const savePending = mode === "localhost" ? reserveDevLtbRequest(req) : await reserveAccountRequest(req.user!.id);
      if (!savePending) {
        return res.status(429).json({
          error: "rate_limited",
          message: "Wait a minute before requesting another application password.",
        });
      }
      stage = "request_password";
      await requestLtbApplicationPassword(login);
      stage = "save_pending_login";
      if (!await savePending(login)) {
        return res.status(409).json({ message: "Connection changed. Reopen the import dialog." });
      }
      return res.json({
        status: "accepted",
        ltbLogin: login,
        message: "Check the email on your Legions Toolbox account for an application password.",
      });
    } catch (err: unknown) {
      if (axiosStatus(err) === 429) {
        return res.status(429).json({
          error: "rate_limited",
          message: "Legions Toolbox is limiting application password requests. Try again later.",
        });
      }
      logLtbFailure(mode, stage, startedAt, err);
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not request an application password from Legions Toolbox. Try again.",
      });
    }
  };

  app.post("/api/ltb/connect", requireAuth, connectLimit, connect("account"));

  app.post("/api/ltb/verify", requireAuth, verifyLimit, async (req: AuthenticatedRequest, res: Response) => {
    const startedAt = performance.now();
    const applicationPassword = typeof req.body?.applicationPassword === "string"
      ? stripAppPasswordSpaces(req.body.applicationPassword)
      : "";
    if (!applicationPassword) {
      return res.status(400).json({
        error: "password_required",
        message: "Enter the application password from your email.",
      });
    }

    const user = await getLtbUser(req.user!.id);
    if (!user?.ltbLogin || (user.ltbStatus !== "pending" && user.ltbStatus !== "connected" && user.ltbStatus !== "invalid")) {
      return res.status(400).json({
        error: "ltb_login_required",
        message: "Enter your Legions Toolbox username or email first.",
      });
    }

    try {
      await verifyLtbCredentials(user.ltbLogin, applicationPassword);
    } catch (err: unknown) {
      if (axiosStatus(err) === 401) {
        return res.status(401).json({
          error: "ltb_credentials_rejected",
          message: "That application password was rejected. Check the email and try again.",
        });
      }
      logLtbFailure("account", "verify_password", startedAt, err);
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not verify the application password with Legions Toolbox. Try again.",
      });
    }

    let stage: LtbStage = "encrypt_password";
    try {
      const encrypted = encryptSecret(applicationPassword);
      stage = "save_password";
      if (!await saveConnectedLtbPassword(user, encrypted)) {
        return res.status(409).json({ message: "Connection changed. Reopen the import dialog." });
      }
    } catch (err) {
      logLtbFailure("account", stage, startedAt, err);
      return res.status(500).json({
        error: "ltb_unavailable",
        message: "The password was accepted, but it could not be saved. Try again.",
      });
    }

    return res.json({ status: "connected", ltbLogin: user.ltbLogin });
  });

  app.delete("/api/ltb/disconnect", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    await clearLtbLink(req.user!.id);
    return res.json({ status: "none", ltbLogin: null });
  });

  app.get("/api/ltb/dev/status", localOnly, (req: AuthenticatedRequest, res: Response) => {
    const session = readLtbDevSession(req);
    return res.json({
      status: session?.ltbStatus ?? "none",
      ltbLogin: session?.ltbLogin ?? null,
    });
  });

  app.post("/api/ltb/dev/connect", localOnly, connectLimit, connect("localhost"));

  app.post("/api/ltb/dev/verify", localOnly, verifyLimit, async (req: AuthenticatedRequest, res: Response) => {
    const startedAt = performance.now();
    const applicationPassword = typeof req.body?.applicationPassword === "string"
      ? stripAppPasswordSpaces(req.body.applicationPassword)
      : "";
    if (!applicationPassword) {
      return res.status(400).json({
        error: "password_required",
        message: "Enter the application password from your email.",
      });
    }

    const session = readLtbDevSession(req);
    if (!session?.ltbLogin || (session.ltbStatus !== "pending" && session.ltbStatus !== "connected" && session.ltbStatus !== "invalid")) {
      return res.status(400).json({
        error: "ltb_login_required",
        message: "Enter your Legions Toolbox username or email first.",
      });
    }

    try {
      await verifyLtbCredentials(session.ltbLogin, applicationPassword);
    } catch (err: unknown) {
      if (axiosStatus(err) === 401) {
        return res.status(401).json({
          error: "ltb_credentials_rejected",
          message: "That application password was rejected. Check the email and try again.",
        });
      }
      logLtbFailure("localhost", "verify_password", startedAt, err);
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not verify the application password with Legions Toolbox. Try again.",
      });
    }

    let ltbAppPassword: LtbAppPassword;
    try {
      ltbAppPassword = encryptSecret(applicationPassword);
    } catch (err) {
      logLtbFailure("localhost", "encrypt_password", startedAt, err);
      return res.status(500).json({
        error: "ltb_unavailable",
        message: "The password was accepted, but it could not be saved. Try again.",
      });
    }

    if (!writeLtbDevSession(req, { ...session, ltbStatus: "connected", ltbAppPassword }, session)) {
      return res.status(409).json({ message: "Connection changed. Reopen the import dialog." });
    }
    return res.json({ status: "connected", ltbLogin: session.ltbLogin });
  });

  app.delete("/api/ltb/dev/disconnect", localOnly, (req: AuthenticatedRequest, res: Response) => {
    writeLtbDevSession(req, null);
    return res.json({ status: "none", ltbLogin: null });
  });
};
