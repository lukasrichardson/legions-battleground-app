import { expect, test } from "@playwright/test";
import { MongoClient } from "mongodb";
import { csrfHeaders, signInAs } from "./fixtures";
import { resolveE2eEnvironment } from "./environment.mjs";

test("Toolbox cooldown, rejected email, ownership, revocation and disconnect", async ({ page }) => {
  const env = resolveE2eEnvironment(process.env);
  const client = new MongoClient(env.MONGO_URL);
  const db = client.db(env.MONGO_DB_NAME);
  const users = db.collection("users");
  const account = { oauthId: "e2e-player-two" };
  await signInAs(page, "e2e-player-two");
  const headers = await csrfHeaders(page);
  const post = (path: string, data: object) => page.request.post(path, { headers, data });
  const connect = (login = "owner@example.test") => post("/api/ltb/connect", { login });
  const save = (id: string) => post("/api/importDecks", { id });
  const status = async () => (await page.request.get("/api/ltb/status")).json();
  const expire = () => users.updateOne(account, { $set: { ltbPasswordRequestedAt: new Date(0) } });
  try {
    await users.deleteOne(account);
    expect((await save("4938")).status()).toBe(409);
    const calls = await Promise.all([connect(), connect(), connect()]);
    expect(calls.map(r => r.status()).sort()).toEqual([200, 429, 429]);
    expect((await post("/api/ltb/verify", { applicationPassword: "wrong" })).status()).toBe(401);
    expect((await post("/api/ltb/verify", { applicationPassword: "test password" })).status()).toBe(200);
    const linked = { status: "connected", ltbLogin: "owner@example.test" };
    expect(await status()).toEqual(linked);
    for (const [login, code] of [["limited@example.test", 429], ["offline@example.test", 502]] as const) {
      await expire();
      expect((await connect(login)).status()).toBe(code);
      expect(await status()).toEqual(linked);
      expect((await page.request.get("/api/toolboxDecks/4938")).status()).toBe(200);
    }
    expect((await save("403")).status()).toBe(403);
    expect((await save("404")).status()).toBe(404);
    const imported = await save("4938");
    expect(imported.status()).toBe(201);
    const { deck } = await imported.json();
    expect((await save("4938")).status()).toBe(409);

    // Revoke access in the fake Toolbox only. Battleground still has its original saved link.
    const revoke = await page.request.post(env.LTB_API_BASE + "/test/revoke");
    expect(revoke.ok()).toBe(true);
    expect((await page.request.get("/api/toolboxDecks/4938")).status()).toBe(401);
    const saved = await page.request.get(`/api/decks/${deck._id}`);
    expect(saved.status()).toBe(200);
    expect((await saved.json()).cards_in_deck).toHaveLength(2);
    expect((await status()).status).toBe("invalid");
    expect((await save("4938")).status()).toBe(409);
    expect(await db.collection("decks").countDocuments({ userId: account.oauthId, id: { $in: ["403", "404"] } })).toBe(0);
    expect((await page.request.delete("/api/ltb/disconnect", { headers })).status()).toBe(200);
    expect(await status()).toEqual({ status: "none", ltbLogin: null });
    expect((await connect()).status()).toBe(429);
  } finally {
    try {
      await db.collection("decks").deleteMany({ userId: account.oauthId, id: "4938" });
      await users.deleteOne(account);
    } finally {
      await client.close();
    }
  }
});

test("signed-out Toolbox panel uses a separate local session and preserves its cooldown", async ({ page }) => {
  await page.goto("/?ui=classic");
  await expect(page.getByRole("button", { name: "Connect Toolbox account" })).toBeVisible();
  const headers = await csrfHeaders(page);
  const connect = () => page.request.post("/api/ltb/dev/connect", { headers, data: { login: "owner@example.test" } });
  expect((await connect()).status()).toBe(200);
  expect((await page.request.post("/api/ltb/dev/verify", { headers, data: { applicationPassword: "test password" } })).status()).toBe(200);
  expect((await page.request.get("/api/toolboxDecks/4938")).status()).toBe(200);
  expect((await page.request.post("/api/importDecks", { headers, data: { id: "4938" } })).status()).toBe(401);
  expect((await page.request.delete("/api/ltb/dev/disconnect", { headers })).status()).toBe(200);
  expect((await connect()).status()).toBe(429);
});
