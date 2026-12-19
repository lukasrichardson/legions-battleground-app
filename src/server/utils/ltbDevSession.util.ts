import { Request, Response } from "express";
import { LtbAppPassword, LtbLinkStatus } from "../../shared/interfaces/LtbUser";

const COOKIE_NAME = "ltb_dev";

export interface LtbDevSession {
  ltbLogin: string | null;
  ltbStatus: LtbLinkStatus | null;
  ltbAppPassword: LtbAppPassword | null;
  ltbPasswordRequestedAt: string | null;
}

type SignedRequest = Request & { signedCookies?: Record<string, string | false> };

export function devLtbSessionEnabled(): boolean {
  return process.env.NODE_ENV === "development";
}

export function isLocalToolboxRequest(req: Request): boolean {
  return devLtbSessionEnabled()
    && ["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)
    && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
}

function isAppPassword(value: unknown): value is LtbAppPassword {
  if (!value || typeof value !== "object") return false;
  const password = value as LtbAppPassword;
  return typeof password.ciphertext === "string"
    && typeof password.iv === "string"
    && typeof password.tag === "string";
}

export function readLtbDevSession(req: Request): LtbDevSession | null {
  if (!isLocalToolboxRequest(req)) return null;
  const raw = (req as SignedRequest).signedCookies?.[COOKIE_NAME];
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LtbDevSession>;
    const status = parsed.ltbStatus;
    return {
      ltbLogin: typeof parsed.ltbLogin === "string" ? parsed.ltbLogin : null,
      ltbStatus: status === "pending" || status === "connected" || status === "invalid" ? status : null,
      ltbAppPassword: isAppPassword(parsed.ltbAppPassword) ? parsed.ltbAppPassword : null,
      ltbPasswordRequestedAt: typeof parsed.ltbPasswordRequestedAt === "string" ? parsed.ltbPasswordRequestedAt : null,
    };
  } catch {
    return null;
  }
}

export function writeLtbDevSession(res: Response, session: LtbDevSession | null) {
  if (!devLtbSessionEnabled()) return;
  if (!session) {
    res.clearCookie(COOKIE_NAME, { path: "/" });
    return;
  }
  res.cookie(COOKIE_NAME, JSON.stringify(session), {
    httpOnly: true,
    sameSite: "lax",
    signed: true,
    path: "/",
  });
}

// A cookie alone cannot serialize concurrent requests from the same browser.
const cooldowns = new Map<string, number>();
export function reserveDevLtbRequest(sessionId: string, previous: string | null | undefined): boolean {
  const now = Date.now();
  for (const [key, until] of cooldowns) {
    if (until <= now) cooldowns.delete(key);
  }
  if (!sessionId || cooldowns.has(sessionId) || (previous && now - Date.parse(previous) < 60_000)) return false;
  cooldowns.set(sessionId, now + 60_000);
  return true;
}
