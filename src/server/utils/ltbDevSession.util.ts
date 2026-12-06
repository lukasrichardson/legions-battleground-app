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
  return process.env.NODE_ENV !== "production";
}

function isAppPassword(value: unknown): value is LtbAppPassword {
  if (!value || typeof value !== "object") return false;
  const password = value as LtbAppPassword;
  return typeof password.ciphertext === "string"
    && typeof password.iv === "string"
    && typeof password.tag === "string";
}

export function readLtbDevSession(req: Request): LtbDevSession | null {
  if (!devLtbSessionEnabled()) return null;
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
