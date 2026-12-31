import { NextFunction, Response } from "express";
import { rateLimit } from "express-rate-limit";
import axios from "axios";
import { requireAuth, AuthenticatedRequest } from "../middleware/auth";
import { ExpressApp } from "../interfaces/ExpressTypes";
import { encryptSecret, stripAppPasswordSpaces } from "../utils/ltbCredentials.util";
import { assertLtbHandshakeConfigured, requestLtbApplicationPassword, verifyLtbCredentials } from "../utils/ltb.util";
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

  app.post("/api/ltb/connect", requireAuth, connectLimit, async (req: AuthenticatedRequest, res: Response) => {
    const login = typeof req.body?.login === "string" ? req.body.login.trim() : "";
    if (!login) {
      return res.status(400).json({
        error: "login_required",
        message: "Enter your Legions Toolbox username or email.",
      });
    }

    try {
      assertLtbHandshakeConfigured();
    } catch {
      console.error("LTB handshake is not configured");
      return res.status(500).json({
        error: "ltb_unavailable",
        message: "Legions Toolbox connection is not configured.",
      });
    }

    try {
      const requestedAt = await reserveLtbRequest(req.user!.id);
      if (!requestedAt) {
        return res.status(429).json({
          error: "rate_limited",
          message: "Wait a minute before requesting another application password.",
        });
      }
      await requestLtbApplicationPassword(login);
      if (!await savePendingLtbLogin(req.user!.id, login, requestedAt)) {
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
      console.error("LTB application password request failed", { status: axiosStatus(err) });
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not request an application password from Legions Toolbox. Try again.",
      });
    }
  });

  app.post("/api/ltb/verify", requireAuth, verifyLimit, async (req: AuthenticatedRequest, res: Response) => {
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
      console.error("LTB verify failed", { status: axiosStatus(err) });
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not verify the application password with Legions Toolbox. Try again.",
      });
    }

    try {
      if (!await saveConnectedLtbPassword(user, encryptSecret(applicationPassword))) {
        return res.status(409).json({ message: "Connection changed. Reopen the import dialog." });
      }
    } catch {
      console.error("Failed to store LTB application password");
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

  app.post("/api/ltb/dev/connect", localOnly, connectLimit, async (req: AuthenticatedRequest, res: Response) => {
    const login = typeof req.body?.login === "string" ? req.body.login.trim() : "";
    if (!login) {
      return res.status(400).json({
        error: "login_required",
        message: "Enter your Legions Toolbox username or email.",
      });
    }

    try {
      assertLtbHandshakeConfigured();
    } catch {
      console.error("LTB handshake is not configured");
      return res.status(500).json({
        error: "ltb_unavailable",
        message: "Legions Toolbox connection is not configured.",
      });
    }

    const savePending = reserveDevLtbRequest(req);
    if (!savePending) {
      return res.status(429).json({
        error: "rate_limited",
        message: "Wait a minute before requesting another application password.",
      });
    }

    try {
      await requestLtbApplicationPassword(login);
      if (!savePending(login)) return res.status(409).json({ message: "Connection changed. Reopen the import dialog." });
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
      console.error("LTB application password request failed", { status: axiosStatus(err) });
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not request an application password from Legions Toolbox. Try again.",
      });
    }
  });

  app.post("/api/ltb/dev/verify", localOnly, verifyLimit, async (req: AuthenticatedRequest, res: Response) => {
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
      console.error("LTB verify failed", { status: axiosStatus(err) });
      return res.status(502).json({
        error: "ltb_unavailable",
        message: "Could not verify the application password with Legions Toolbox. Try again.",
      });
    }

    let ltbAppPassword: LtbAppPassword;
    try {
      ltbAppPassword = encryptSecret(applicationPassword);
    } catch {
      console.error("Failed to store LTB application password");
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
