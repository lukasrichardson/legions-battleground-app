import { Response } from "express";
import axios from "axios";
import { requireAuth, AuthenticatedRequest } from "../middleware/auth";
import { ExpressApp } from "../interfaces/ExpressTypes";
import { DeckResponse } from "../../shared/interfaces/DeckResponse";
import { parseToolboxDeckId } from "../../shared/parseToolboxDeckId";
import { fetchToolboxDeckById } from "../utils/game.util";
import { encryptSecret, decryptSecret, stripAppPasswordSpaces } from "../utils/ltbCredentials.util";
import { assertLtbHandshakeConfigured, ltbAuthorizationHeader, requestLtbApplicationPassword, verifyLtbCredentials } from "../utils/ltb.util";
import {
  clearLtbLink,
  getLtbUser,
  markLtbCredentialsInvalid,
  saveConnectedLtbPassword,
  savePendingLtbLogin,
} from "../utils/ltbUser.util";
import { devLtbSessionEnabled, LtbDevSession, readLtbDevSession, writeLtbDevSession } from "../utils/ltbDevSession.util";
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
      const saved = await savePendingLtbLogin(req.user!.id, login);
      if (saved.throttled) {
        return res.status(429).json({
          error: "rate_limited",
          message: "Wait a minute before requesting another application password.",
        });
      }
      await requestLtbApplicationPassword(login);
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
      await saveConnectedLtbPassword(req.user!.id, encryptSecret(applicationPassword));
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
    if (refuseProductionDevRoute(res)) return;
    const session = readLtbDevSession(req);
    return res.json({
      status: session?.ltbStatus ?? "none",
      ltbLogin: session?.ltbLogin ?? null,
    });
  });

  app.post("/api/ltb/dev/connect", async (req: AuthenticatedRequest, res: Response) => {
    if (refuseProductionDevRoute(res)) return;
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
    if (existing?.ltbPasswordRequestedAt) {
      const elapsed = Date.now() - new Date(existing.ltbPasswordRequestedAt).getTime();
      if (elapsed < 60_000) {
        return res.status(429).json({
          error: "rate_limited",
          message: "Wait a minute before requesting another application password.",
        });
      }
    }

    const pending: LtbDevSession = {
      ltbLogin: login,
      ltbStatus: "pending",
      ltbAppPassword: null,
      ltbPasswordRequestedAt: new Date().toISOString(),
    };
    writeLtbDevSession(res, pending);

    try {
      await requestLtbApplicationPassword(login);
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
    if (refuseProductionDevRoute(res)) return;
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
    if (refuseProductionDevRoute(res)) return;
    writeLtbDevSession(res, null);
    return res.json({ status: "none", ltbLogin: null });
  });
};

function refuseProductionDevRoute(res: Response): boolean {
  if (devLtbSessionEnabled()) return false;
  res.status(404).json({ error: "not_found" });
  return true;
}

export async function sendAuthenticatedToolboxDeck(req: AuthenticatedRequest, res: Response) {
  const rawDeckId = Array.isArray(req.params.deckId) ? req.params.deckId[0] : req.params.deckId;
  const deckId = parseToolboxDeckId(rawDeckId || "");
  if (!deckId) {
    return res.status(400).json({
      error: "invalid_deck_id",
      message: "Enter a deck ID or a Legions Toolbox deck URL.",
    });
  }

  const credentials = await resolveDeckCredentials(req, res);
  if (!credentials) return;

  let authorization: string;
  try {
    authorization = ltbAuthorizationHeader(credentials.login, decryptSecret(credentials.appPassword));
  } catch {
    console.error("Failed to read stored LTB application password");
    return res.status(500).json({
      error: "ltb_unavailable",
      message: "The stored Toolbox password could not be read. Connect the account again.",
    });
  }

  try {
    const deck: DeckResponse = await fetchToolboxDeckById({ deckId, authorization });
    if (!deck?.id || !deck?.legion || !deck?.cards_in_deck) {
      return res.status(404).send("Deck not found");
    }
    return res.send(deck);
  } catch (err: unknown) {
    const status = axiosStatus(err);
    if (status === 401) {
      await credentials.markInvalid();
      return res.status(401).json({
        error: "ltb_credentials_rejected",
        message: "Your Toolbox application password was rejected or revoked. Enter a new one to reconnect.",
      });
    }
    if (status === 403) {
      return res.status(403).json({
        error: "ltb_deck_not_owned",
        message: "That deck is not on the connected Legions Toolbox account.",
      });
    }
    if (status === 404) {
      return res.status(404).send("Deck not found");
    }
    if (axios.isAxiosError(err)) {
      const data = err.response?.data;
      return res.status(status || 500).send(typeof data === "string" ? data : "Error fetching deck");
    }
    return res.status(500).send("Error fetching deck");
  }
}

async function resolveDeckCredentials(req: AuthenticatedRequest, res: Response): Promise<{
  login: string;
  appPassword: LtbAppPassword;
  markInvalid: () => Promise<void>;
} | null> {
  if (req.user?.id) {
    const user = await getLtbUser(req.user.id);
    if (user?.ltbStatus !== "connected" || !user.ltbLogin || !user.ltbAppPassword) {
      res.status(409).json({
        error: "ltb_not_connected",
        message: "Connect your Legions Toolbox account to import decks.",
      });
      return null;
    }
    return {
      login: user.ltbLogin,
      appPassword: user.ltbAppPassword,
      markInvalid: async () => {
        try {
          await markLtbCredentialsInvalid(req.user!.id);
        } catch {
          console.error("Failed to mark LTB credentials invalid");
        }
      },
    };
  }

  if (devLtbSessionEnabled()) {
    const session = readLtbDevSession(req);
    if (session?.ltbStatus !== "connected" || !session.ltbLogin || !session.ltbAppPassword) {
      res.status(409).json({
        error: "ltb_not_connected",
        message: "Connect your Legions Toolbox account from the localhost test panel.",
      });
      return null;
    }
    return {
      login: session.ltbLogin,
      appPassword: session.ltbAppPassword,
      markInvalid: async () => {
        writeLtbDevSession(res, { ...session, ltbStatus: "invalid" });
      },
    };
  }

  res.status(401).json({ error: "Authentication required" });
  return null;
}
