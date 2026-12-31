import type { Request } from "express";
import type { LtbUserDocument } from "../../shared/interfaces/LtbUser";

const SESSION_MS = 30 * 60_000;
const COOLDOWN_MS = 60_000;

type LtbDevSession = Pick<LtbUserDocument, "ltbLogin" | "ltbStatus" | "ltbAppPassword">;
interface Entry {
  link: LtbDevSession | null;
  retryAt: number;
  expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
}

// Only an opaque ID lives in the cookie. Local links expire on timeout or server restart.
const sessions = new Map<string, Entry>();

export function isLocalToolboxRequest(req: Request): boolean {
  return process.env.NODE_ENV === "development"
    && ["localhost", "127.0.0.1", "[::1]"].includes(req.hostname)
    && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
}

export function devSessionId(req: Request): string | undefined {
  if (!isLocalToolboxRequest(req)) return;
  const id = req.signedCookies?.ltb_dev_session;
  return typeof id === "string" && id ? id : undefined;
}

// A sleeping laptop can delay timers. Check the deadline on access as well.
function currentSession(id: string) {
  const entry = sessions.get(id);
  if (entry && entry.expiresAt <= Date.now()) entry.link = null;
  return entry;
}

function store(id: string, link: LtbDevSession | null, retryAt: number, expiresAt = Date.now() + SESSION_MS) {
  clearTimeout(sessions.get(id)?.timer);
  const now = Date.now();
  if (expiresAt <= now) link = null;
  const lifetime = (link ? expiresAt : retryAt) - now;
  if (lifetime <= 0) {
    sessions.delete(id);
    return;
  }
  // A resend can be in flight when the previous link expires. Keep only its reservation.
  function expire() {
    entry.link = null;
    const remaining = retryAt - Date.now();
    if (remaining > 0) entry.timer = setTimeout(expire, remaining).unref();
    else sessions.delete(id);
  }
  // A fresh reference doubles as a version check on async results.
  const entry: Entry = { link: link && { ...link }, retryAt, expiresAt, timer: setTimeout(expire, lifetime).unref() };
  sessions.set(id, entry);
  return entry;
}

export function readLtbDevSession(req: Request): LtbDevSession | null {
  const id = devSessionId(req);
  return id ? currentSession(id)?.link ?? null : null;
}

// Reserve before calling Toolbox. Only the current reservation can switch the login.
export function reserveDevLtbRequest(req: Request) {
  const id = devSessionId(req);
  if (!id) return null;
  const existing = sessions.get(id);
  const now = Date.now();
  if (existing && existing.retryAt > now) return null;

  const retryAt = now + COOLDOWN_MS;
  const reservation = store(id, existing?.link ?? null, retryAt, existing?.expiresAt);
  if (!reservation) return null;
  return (login: string) => {
    if (sessions.get(id) !== reservation) return false;
    store(id, { ltbLogin: login, ltbStatus: "pending", ltbAppPassword: null }, retryAt);
    return true;
  };
}

// Never let delayed verification or preview results overwrite a newer link.
export function writeLtbDevSession(req: Request, link: LtbDevSession | null, expected?: LtbDevSession): boolean {
  const id = devSessionId(req);
  if (!id) return false;
  const current = currentSession(id);
  if (!current || (link && current.link !== expected)) return false;
  store(id, link, current.retryAt);
  return true;
}
