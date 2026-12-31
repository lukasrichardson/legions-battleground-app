import axios from "axios";
import express from "express";
import { MongoServerError } from "mongodb";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ltbRoutes } from "@/server/network/ltb.routes";

const { reserve, save, savePassword } = vi.hoisted(() => ({
  reserve: vi.fn(), save: vi.fn(), savePassword: vi.fn(),
}));
vi.mock("@/server/middleware/auth", () => ({
  requireAuth: (req, _res, next) => {
    req.user = { id: req.get("x-test-user") };
    next();
  },
}));
vi.mock("@/server/utils/ltbUser.util", () => ({
  reserveLtbRequest: reserve,
  savePendingLtbLogin: save,
  saveConnectedLtbPassword: savePassword,
  getLtbUser: async () => ({ ltbLogin: "private@example.test", ltbStatus: "pending" }),
}));

let server: Server;
let origin: string;
let account = 0;
const sensitive = "private@example.test secret-key Basic secret-password";
const accepted = { status: 200, data: { status: "accepted" } };

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.ltbSessionId = req.get("x-test-user");
    req.signedCookies = { ltb_dev_session: res.locals.ltbSessionId };
    next();
  });
  ltbRoutes(app);
  server = await new Promise<Server>(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ltb`;
});
afterAll(() => server.close());

beforeEach(() => {
  vi.stubEnv("LTB_API_BASE", "https://toolbox.example/api");
  vi.stubEnv("LTB_HANDSHAKE_SECRET", "secret-key");
  vi.stubEnv("LTB_CREDENTIAL_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(axios, "post").mockResolvedValue(accepted);
  vi.spyOn(axios, "get").mockResolvedValue({ status: 200, data: { ok: false } });
  reserve.mockResolvedValue(new Date());
  save.mockResolvedValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  reserve.mockReset();
  save.mockReset();
  savePassword.mockReset();
});

function post(path = "connect") {
  return fetch(`${origin}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-user": "private-id-" + ++account },
    body: JSON.stringify({ login: "private@example.test", applicationPassword: "secret-password" }),
  });
}

function expectDiagnostic(fields: object) {
  expect(console.error).toHaveBeenCalledTimes(1);
  const args = vi.mocked(console.error).mock.calls[0];
  expect(args).toHaveLength(1);
  const record = JSON.parse(args[0]);
  expect(record).toEqual({
    event: "ltb_handshake_failed", mode: "account", durationMs: expect.any(Number), ...fields,
  });
  expect(record.durationMs).toBeGreaterThanOrEqual(0);
  expect(args[0]).not.toMatch(/private|secret|authorization|\r|\n/i);
}

it.each(["reserve_request", "save_pending_login"])("identifies a MongoDB failure at %s", async stage => {
  const operation = stage === "reserve_request" ? reserve : save;
  operation.mockRejectedValueOnce(new MongoServerError({ message: sensitive, code: 13, keyValue: { login: sensitive } }));
  const response = await post();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({
    error: "ltb_unavailable", message: "Could not request an application password from Legions Toolbox. Try again.",
  });
  expect(axios.post).toHaveBeenCalledTimes(stage === "reserve_request" ? 0 : 1);
  expectDiagnostic({ stage, errorType: "MongoServerError", dbCode: 13 });
});

it.each(["ENOTFOUND", "ECONNABORTED", "ECONNRESET", "ERR_TLS_CERT_ALTNAME_INVALID"])(
  "logs %s without serializing Axios request details", async code => {
    vi.mocked(axios.post).mockRejectedValueOnce({
      isAxiosError: true, code, message: sensitive, config: { headers: { Authorization: sensitive } },
    });
    expect((await post()).status).toBe(502);
    expect(save).not.toHaveBeenCalled();
    expectDiagnostic({ stage: "request_password", errorType: "transport", code });
  },
);

it("retains the upstream status but drops arbitrary codes, headers and error bodies", async () => {
  vi.mocked(axios.post).mockRejectedValueOnce({
    isAxiosError: true, code: "SECRET", message: sensitive,
    response: { status: 403, headers: { "set-cookie": sensitive }, data: { message: sensitive } },
  });
  expect((await post()).status).toBe(502);
  expectDiagnostic({ stage: "request_password", errorType: "http", httpStatus: 403, responseFormat: "object" });
});

it.each([
  { status: 200, data: "<html>" + sensitive, responseFormat: "html" },
  { status: 200, data: { status: sensitive }, responseFormat: "object" },
  { status: 204, data: "", responseFormat: "empty" },
])("identifies an unexpected $status $responseFormat response", async ({ status, data, responseFormat }) => {
  vi.mocked(axios.post).mockResolvedValueOnce({ status, data });
  expect((await post()).status).toBe(502);
  expectDiagnostic({ stage: "request_password", errorType: "unexpected_response", httpStatus: status, responseFormat });
});

it("does not expose credentials on an unexpected verification response", async () => {
  expect((await post("verify")).status).toBe(502);
  expectDiagnostic({ stage: "verify_password", errorType: "unexpected_response", httpStatus: 200, responseFormat: "object" });
});

it("reports encryption failures before attempting to store a password", async () => {
  vi.mocked(axios.get).mockResolvedValueOnce({ status: 200, data: { ok: true } });
  vi.stubEnv("LTB_CREDENTIAL_KEY", "invalid");
  expect((await post("verify")).status).toBe(500);
  expect(savePassword).not.toHaveBeenCalled();
  expectDiagnostic({ stage: "encrypt_password", errorType: "unknown" });
});

it("distinguishes password storage from verification without exposing the password", async () => {
  vi.mocked(axios.get).mockResolvedValueOnce({ status: 200, data: { ok: true } });
  savePassword.mockRejectedValueOnce(new MongoServerError({ message: sensitive, code: 13 }));
  expect((await post("verify")).status).toBe(500);
  expectDiagnostic({ stage: "save_password", errorType: "MongoServerError", dbCode: 13 });
});

it("records missing configuration before attempting a reservation", async () => {
  vi.stubEnv("LTB_HANDSHAKE_SECRET", "");
  expect((await post()).status).toBe(500);
  expect(reserve).not.toHaveBeenCalled();
  expect(axios.post).not.toHaveBeenCalled();
  expectDiagnostic({ stage: "configuration", errorType: "unknown" });
});

it("distinguishes localhost from authenticated requests", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.mocked(axios.post).mockRejectedValueOnce({ isAxiosError: true, code: "ETIMEDOUT" });
  expect((await post("dev/connect")).status).toBe(502);
  expect(reserve).not.toHaveBeenCalled();
  expectDiagnostic({ mode: "localhost", stage: "request_password", errorType: "transport", code: "ETIMEDOUT" });
});

it("does not log arbitrary exception names, codes or messages", async () => {
  vi.mocked(axios.post).mockRejectedValueOnce({ name: sensitive, code: sensitive, message: sensitive });
  expect((await post()).status).toBe(502);
  expectDiagnostic({ stage: "request_password", errorType: "unknown" });
});

it("keeps successful connections, local cooldowns and superseded requests quiet", async () => {
  expect((await post()).status).toBe(200);
  reserve.mockResolvedValueOnce(null);
  expect((await post()).status).toBe(429);
  save.mockResolvedValueOnce(false);
  expect((await post()).status).toBe(409);
  expect(console.error).not.toHaveBeenCalled();
});

it("keeps Toolbox rate limits and rejected passwords out of failure logs", async () => {
  vi.mocked(axios.post).mockRejectedValueOnce({ isAxiosError: true, response: { status: 429 } });
  const limited = await post();
  expect(limited.status).toBe(429);
  expect(await limited.json()).toMatchObject({ error: "rate_limited" });

  vi.mocked(axios.get).mockRejectedValueOnce({ isAxiosError: true, response: { status: 401 } });
  const rejected = await post("verify");
  expect(rejected.status).toBe(401);
  expect(await rejected.json()).toMatchObject({ error: "ltb_credentials_rejected" });
  expect(console.error).not.toHaveBeenCalled();
});
