import cookieParser from "cookie-parser";
import express, { type Request } from "express";
import { encode } from "next-auth/jwt";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCsrfProtection } from "@/server/middleware/csrf";
import {
  readLtbDevSession, reserveDevLtbRequest, writeLtbDevSession,
} from "@/server/utils/ltbDevSession.util";

const login = "owner@example.test";
const localRequest = (id = randomUUID()) => ({
  hostname: "localhost",
  socket: { remoteAddress: "127.0.0.1" },
  signedCookies: { ltb_dev_session: id },
} as unknown as Request);

describe("localhost Toolbox sessions", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.useFakeTimers();
  });
  afterEach(() => {
    if (vi.isFakeTimers()) vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("keeps the link on the server, isolates browsers and expires the link", () => {
    const id = randomUUID();
    const req = localRequest(id);
    expect(reserveDevLtbRequest(req)!(login)).toBe(true);
    const pending = readLtbDevSession(req)!;
    const connected = {
      ...pending, ltbStatus: "connected" as const,
      ltbAppPassword: { ciphertext: "encrypted", iv: "test", tag: "test" },
    };
    expect(writeLtbDevSession(req, connected, pending)).toBe(true);
    expect(readLtbDevSession(localRequest(id))).toEqual(connected);
    expect(readLtbDevSession(localRequest())).toBeNull();
    vi.advanceTimersByTime(30 * 60_000);
    expect(readLtbDevSession(req)).toBeNull();
    expect(writeLtbDevSession(req, connected, connected)).toBe(false);
  });

  it("expires credentials on time even when a failed resend still has a cooldown", () => {
    const req = localRequest();
    reserveDevLtbRequest(req)!(login);
    const pending = readLtbDevSession(req)!;
    writeLtbDevSession(req, {
      ...pending, ltbStatus: "connected",
      ltbAppPassword: { ciphertext: "encrypted", iv: "test", tag: "test" },
    }, pending);
    vi.advanceTimersByTime(29 * 60_000 + 30_000);
    expect(reserveDevLtbRequest(req)).toBeTypeOf("function");
    vi.advanceTimersByTime(30_000);
    expect(readLtbDevSession(req)).toBeNull();
    expect(reserveDevLtbRequest(req)).toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(reserveDevLtbRequest(req)!(login)).toBe(true);
  });

  it("enforces expiry before a delayed cleanup timer runs and preserves a new reservation", () => {
    const req = localRequest();
    reserveDevLtbRequest(req)!(login);
    const pending = readLtbDevSession(req)!;
    vi.setSystemTime(Date.now() + 30 * 60_000);
    expect(writeLtbDevSession(req, { ...pending, ltbStatus: "connected" }, pending)).toBe(false);
    expect(readLtbDevSession(req)).toBeNull();
    const save = reserveDevLtbRequest(req)!;
    expect(reserveDevLtbRequest(req)).toBeNull();
    expect(save(login)).toBe(true);
  });

  it("prevents delayed email and verification responses from restoring a disconnected link", () => {
    const req = localRequest();
    const save = reserveDevLtbRequest(req)!;
    expect(reserveDevLtbRequest(req)).toBeNull();
    writeLtbDevSession(req, null);
    expect(save(login)).toBe(false);
    expect(reserveDevLtbRequest(req)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(reserveDevLtbRequest(req)!(login)).toBe(true);
    const pending = readLtbDevSession(req)!;
    writeLtbDevSession(req, null);
    expect(writeLtbDevSession(req, { ...pending, ltbStatus: "connected" }, pending)).toBe(false);
    expect(readLtbDevSession(req)).toBeNull();
  });

  it("preserves the current login until a resend succeeds and rejects older responses", () => {
    const req = localRequest();
    expect(reserveDevLtbRequest(req)!(login)).toBe(true);
    const stale = readLtbDevSession(req)!;
    vi.advanceTimersByTime(60_000);
    const save = reserveDevLtbRequest(req)!;
    expect(readLtbDevSession(req)).toEqual(stale);
    expect(writeLtbDevSession(req, { ...stale, ltbStatus: "invalid" }, stale)).toBe(false);
    expect(save("another@example.test")).toBe(true);
    expect(readLtbDevSession(req)?.ltbLogin).toBe("another@example.test");
    vi.advanceTimersByTime(61_000);
    writeLtbDevSession(req, null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores old signed credential cookies and refuses nonlocal or production access", () => {
    const req = localRequest();
    req.signedCookies.ltb_dev = JSON.stringify({ ltbStatus: "connected", ltbLogin: login });
    expect(readLtbDevSession(req)).toBeNull();
    expect(reserveDevLtbRequest(req)!(login)).toBe(true);
    const remote = { ...req, hostname: "staging.example.test" } as Request;
    expect(readLtbDevSession(remote)).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    expect(readLtbDevSession(req)).toBeNull();
    expect(reserveDevLtbRequest(req)).toBeNull();
  });

  it.each([true, false])("issues an opaque cookie for the dev panel with signed-in=%s", async signedIn => {
    vi.useRealTimers();
    const secret = "test-only-secret";
    const app = express();
    app.use(cookieParser(secret));
    app.use(createCsrfProtection("http://localhost", secret));
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>(resolve => server.once("listening", resolve));
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/csrf`;
      const jwt = await encode({ token: { sub: "player-1", csrfSessionId: "login-1" }, secret });
      const response = await fetch(url, { headers: signedIn ? { cookie: "next-auth.session-token=" + jwt } : {} });
      expect(response.status).toBe(200);
      const cookie = response.headers.getSetCookie().find(value => value.startsWith("ltb_dev_session="));
      expect(decodeURIComponent(cookie!)).toMatch(/^ltb_dev_session=s:[a-f0-9-]{36}\.[^;]+; Path=\/; HttpOnly; SameSite=Strict$/);
    } finally {
      server.close();
    }
  });
});
