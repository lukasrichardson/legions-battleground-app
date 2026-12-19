import { createServer } from "node:http";
import { once } from "node:events";

// Only the external WordPress API is simulated. The app runs its real auth, storage and import handlers.
export async function startToolboxFixture(base: string, secret: string) {
  const expected = "Basic " + Buffer.from("owner@example.test:testpassword").toString("base64");
  let revoked = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, base);
    const reply = (status: number, data: unknown = {}) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (url.pathname === "/test/revoke" && req.method === "POST") {
      revoked = true;
      return reply(200);
    }
    if (url.pathname === "/auth/application-password" && req.method === "POST") {
      if (req.headers["x-battleground-key"] !== secret) return reply(401);
      let body = "";
      for await (const chunk of req) body += chunk;
      const { login } = JSON.parse(body);
      if (login === "limited@example.test") return reply(429);
      if (login === "offline@example.test") return reply(503);
      revoked = false;
      return reply(200, { status: "accepted" });
    }
    if (revoked || req.headers.authorization !== expected) return reply(401);
    if (url.pathname === "/auth/verify") return reply(200, { ok: true });
    const id = url.searchParams.get("deck");
    if (url.pathname !== "/decks" || !id) return reply(404);
    if (["403", "404", "503"].includes(id)) return reply(Number(id));
    return reply(200, [{ data: {
      name: "Toolbox fixture " + id, legion: "E2E Legion",
      cards_in_deck: { one: { code: "E2E-1", name: "E2E Warrior 1", qty: 2, type: "Warrior", image: "/logo.svg" } },
    } }]);
  });
  server.listen(Number(new URL(base).port), "127.0.0.1");
  await once(server, "listening");
  return async () => {
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  };
}
