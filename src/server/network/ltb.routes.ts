import { Response } from "express";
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
import { reserveDevLtbRequest, isLocalToolboxRequest, LtbDevSession, readLtbDevSession, writeLtbDevSession } from "../utils/ltbDevSession.util";
import { LtbAppPassword } from "../../shared/interfaces/LtbUser";

function axiosStatus(err: unknown): number | undefined {
  if (axios.isAxiosError(err)) return err.response?.status;
  return undefined;
}

export const ltbRoutes = (app: ExpressApp) => {
  app.get("/api/ltb/status", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const user = await getLtbUser(req.user!.id);
    return res.json({
      status: user?.ltbStatus ?? "none",
      ltbLogin: user?.ltbLogin ?? null,
    });
  });

  app.post("/api/ltb/connect", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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

  app.post("/api/ltb/verify", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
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

  app.get("/api/ltb/dev/status", (req: AuthenticatedRequest, res: Response) => {
    if (refuseNonLocalDevRoute(req, res)) return;
    const session = readLtbDevSession(req);
    return res.json({
      status: session?.ltbStatus ?? "none",
      ltbLogin: session?.ltbLogin ?? null,
    });
  });

  app.post("/api/ltb/dev/connect", async (req: AuthenticatedRequest, res: Response) => {
    if (refuseNonLocalDevRoute(req, res)) return;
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

    const existing = readLtbDevSession(req);
    if (!reserveDevLtbRequest(res.locals.ltbSessionId, existing?.ltbPasswordRequestedAt)) {
      return res.status(429).json({
        error: "rate_limited",
        message: "Wait a minute before requesting another application password.",
      });
    }

    const pending: LtbDevSession = {
      ltbLogin: login,
      ltbStatus: "pending",
      ltbAppPassword: null,
      ltbPasswordRequestedAt: new Date().toISOString(),
    };

    try {
      await requestLtbApplicationPassword(login);
      writeLtbDevSession(res, pending);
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

  app.post("/api/ltb/dev/verify", async (req: AuthenticatedRequest, res: Response) => {
    if (refuseNonLocalDevRoute(req, res)) return;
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

    writeLtbDevSession(res, {
      ...session,
      ltbStatus: "connected",
      ltbAppPassword,
    });
    return res.json({ status: "connected", ltbLogin: session.ltbLogin });
  });

  app.delete("/api/ltb/dev/disconnect", (req: AuthenticatedRequest, res: Response) => {
    if (refuseNonLocalDevRoute(req, res)) return;
    writeLtbDevSession(res, null);
    return res.json({ status: "none", ltbLogin: null });
  });
};

function refuseNonLocalDevRoute(req: AuthenticatedRequest, res: Response): boolean {
  if (isLocalToolboxRequest(req)) return false;
  res.status(404).json({ error: "not_found" });
  return true;
}
