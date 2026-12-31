import { expect, test, type Page } from "@playwright/test";
import { MongoClient, ObjectId } from "mongodb";
import { csrfHeaders, signInAs } from "./fixtures";
import { resolveE2eEnvironment } from "./environment.mjs";

async function openUsernameEditor(page: Page) {
  await page.getByRole("button", { name: "Open account menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit username", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Set Battleground username", exact: true });
  await expect(editor.getByRole("textbox", { name: "Username", exact: true })).toBeEnabled();
  return editor;
}

test("username save, removal and sign-out work through their real buttons", async ({ page }) => {
  await signInAs(page, "e2e-player-one");
  const alias = `CSRF_${Date.now()}`;
  let editor = await openUsernameEditor(page);
  await editor.getByRole("textbox", { name: "Username", exact: true }).fill(alias);
  const save = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me/alias" && response.request().method() === "PUT");
  await editor.getByRole("button", { name: /^(Set|Update) username$/ }).click();
  expect((await save).status()).toBe(200);
  await expect(editor).toHaveCount(0);
  await page.reload();
  editor = await openUsernameEditor(page);
  await expect(editor.getByRole("textbox", { name: "Username", exact: true })).toHaveValue(alias);
  await editor.getByRole("button", { name: "Remove username", exact: true }).click();
  await expect(editor.getByText("Remove this username and use your provider name instead?", { exact: true })).toBeVisible();
  const removal = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/me/alias" && response.request().method() === "DELETE");
  await editor.getByRole("button", { name: "Remove username", exact: true }).click();
  expect((await removal).status()).toBe(204);
  expect((await removal).request().headers()["x-csrf-token"]).toBeTruthy();
  await expect(editor).toHaveCount(0);
  expect(await (await page.request.get("/api/me/alias")).json()).toEqual({ alias: null });
  await page.getByRole("button", { name: "Open account menu", exact: true }).click();
  const signedOut = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/signout" && response.request().method() === "POST");
  await page.getByRole("menuitem", { name: "Sign out", exact: true }).click();
  expect((await signedOut).status()).toBe(200);
  await expect.poll(async () => (await (await page.request.get("/api/auth/session")).json()).user?.id).toBeUndefined();
});

test("Toolbox import, editor copy, publication and editor deletion send valid CSRF tokens", async ({ page }) => {
  await signInAs(page, "e2e-player-one");
  const id = "934821";
  const name = "Toolbox fixture " + id;
  let importedId: string | undefined;
  let publishedId: string | undefined;
  const env = resolveE2eEnvironment(process.env);
  const client = new MongoClient(env.MONGO_URL);
  const db = client.db(env.MONGO_DB_NAME);
  const users = db.collection("users");
  try {
    await users.deleteOne({ oauthId: "e2e-player-one" });
    await page.goto("/decks");
    await page.getByRole("button", { name: /Import/i }).first().click();
    await page.getByLabel("Toolbox username or email").fill("owner@example.test");
    await page.getByRole("button", { name: "Email application password" }).click();
    await page.getByLabel("Application password", { exact: true }).fill("test password");
    await page.getByRole("button", { name: "Connect account", exact: true }).click();
    const input = page.getByLabel("Toolbox deck ID or URL", { exact: true });
    await input.fill("https://legionstoolbox.com/decks?deck=" + id);
    await page.getByRole("button", { name: "Generate Preview" }).click();
    await expect(page.getByText("Name: " + name)).toBeVisible();
    const submit = page.getByRole("button", { name: "Import Deck To Battleground", exact: true });
    await input.fill("invalid");
    await expect(submit).toHaveCount(0);
    await page.getByRole("button", { name: "Generate Preview" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Enter a deck ID");
    await input.fill(id);
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Generate Preview", exact: true }).click();
    const imported = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/importDecks" && response.request().method() === "POST");
    // Hold the real write until the pending UI has been checked.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/importDecks", async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    try {
      await submit.click();
      await expect(page.getByRole("button", { name: "Importing deck...", exact: true })).toBeDisabled();
      await expect(input).toBeDisabled();
    } finally { release(); }
    const importResponse = await imported;
    expect(importResponse.request().postDataJSON()).toEqual({ id });
    expect(importResponse.status()).toBe(201);
    const { deck: saved } = await importResponse.json();
    expect(saved.name).toBe(name);
    expect(saved).not.toHaveProperty("cards_in_deck");
    importedId = saved._id;
    await expect(page).toHaveURL(new RegExp(`/decks/${importedId}$`), { timeout: 30_000 });
    const copied = page.waitForResponse((response) => response.url().endsWith("/duplicate") && response.request().method() === "POST");
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    const copyResponse = await copied;
    expect(copyResponse.status()).toBe(201);
    const { deck: copy } = await copyResponse.json();
    await expect(page).toHaveURL(new RegExp(`/decks/${copy._id}$`), { timeout: 30_000 });
    await expect(page.getByRole("combobox", { name: "Select deck", exact: true })).toContainText(copy.name);
    const published = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/published_decks" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    const publishedResponse = await published;
    expect(publishedResponse.status()).toBe(201);
    publishedId = (await publishedResponse.json()).deck._id;
    await expect(page).toHaveURL(new RegExp(`/browse/${publishedId}$`), { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: copy.name, exact: true })).toBeVisible();
    await page.goto(`/decks/${copy._id}`);
    const deleted = page.waitForResponse((response) => response.url().endsWith(`/api/decks/${copy._id}`) && response.request().method() === "DELETE");
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    expect((await deleted).status()).toBe(200);
    await expect(page).toHaveURL(/\/decks$/);
    expect((await page.request.get(`/api/decks/${copy._id}`)).status()).toBe(404);

    // The saved link survives navigation, but a second import must leave just the original.
    await page.getByRole("button", { name: /Import/i }).first().click();
    await input.fill(id);
    await page.getByRole("button", { name: "Generate Preview", exact: true }).click();
    await submit.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("already have a deck");
    expect(await db.collection("decks").countDocuments({ userId: "e2e-player-one", id })).toBe(1);
  } finally {
    try {
      await users.deleteOne({ oauthId: "e2e-player-one" });
      if (importedId) await page.request.delete(`/api/decks/${importedId}`, { headers: await csrfHeaders(page) });
      if (publishedId) await db.collection("published_decks").deleteOne({ _id: new ObjectId(publishedId), userId: "e2e-player-one" });
    } finally {
      await client.close();
    }
  }
});
