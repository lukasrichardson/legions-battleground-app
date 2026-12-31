import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { ltbRoutes } from "@/server/network/ltb.routes";

const verify = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => ({ ltbStatus: "pending", ltbLogin: "player" }));
vi.mock("@/server/middleware/auth", () => ({
  requireAuth: (req, _res, next) => {
    req.user = { id: req.get("x-test-id") };
    next();
  },
}));
vi.mock("@/server/utils/ltb.util", () => ({ verifyLtbCredentials: verify }));
vi.mock("@/server/utils/ltbUser.util", () => ({
  getLtbUser: async () => pending,
  saveConnectedLtbPassword: async () => true,
}));
vi.mock("@/server/utils/ltbDevSession.util", () => ({
  isLocalToolboxRequest: () => true,
  readLtbDevSession: () => pending,
  writeLtbDevSession: () => true,
}));

let server: Server;
let origin: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.ltbSessionId = req.get("x-test-id");
    next();
  });
  ltbRoutes(app);
  server = await new Promise<Server>(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ltb/`;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  verify.mockReset();
});
afterAll(() => server.close());

function post(path: string, id: string, body: object) {
  return fetch(origin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-id": id },
    body: JSON.stringify(body),
  });
}

it.each(["verify", "dev/verify"])("limits %s before contacting Toolbox and recovers after one minute", async path => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("LTB_CREDENTIAL_KEY", Buffer.alloc(32, 1).toString("base64"));
  verify.mockRejectedValue({ isAxiosError: true, response: { status: 401 } });
  const attempt = (id: string) => post(path, id, { applicationPassword: "fixture" });
  for (let i = 0; i < 5; i++) expect((await attempt("first")).status).toBe(401);
  const limited = await attempt("first");
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("60");
  expect(await limited.json()).toMatchObject({ error: "rate_limited" });
  expect(verify).toHaveBeenCalledTimes(5);
  verify.mockResolvedValue(undefined);
  expect((await attempt("second")).status).toBe(200);
  vi.setSystemTime(Date.now() + 60_001);
  expect((await attempt("first")).status).toBe(200);
});

it("limits connection requests independently of password verification and the email cooldown", async () => {
  for (let i = 0; i < 10; i++) expect((await post("connect", "third", {})).status).toBe(400);
  expect((await post("connect", "third", {})).status).toBe(429);
  expect((await post("verify", "third", {})).status).toBe(400);
  expect((await post("connect", "fourth", {})).status).toBe(400);
});
