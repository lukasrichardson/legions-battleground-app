import axios from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseToolboxDeckId } from "@/shared/parseToolboxDeckId";
import {
  assertLtbHandshakeConfigured,
  fetchToolboxDeckById,
  ltbApiBase,
  parseToolboxDeckResponse,
  requestLtbApplicationPassword,
  verifyLtbCredentials,
} from "@/server/utils/ltb.util";

vi.mock("axios", () => ({ default: { get: vi.fn(), post: vi.fn() } }));

describe("Toolbox configuration", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("E2E_TEST_MODE", undefined);
    vi.stubEnv("LTB_API_BASE", "https://toolbox.example/api/");
    vi.stubEnv("LTB_HANDSHAKE_SECRET", "fixture");
    vi.stubEnv("LTB_CREDENTIAL_KEY", Buffer.alloc(32, 1).toString("base64"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("resolves the public catalogue base without handshake credentials", () => {
    vi.stubEnv("LTB_HANDSHAKE_SECRET", undefined);
    vi.stubEnv("LTB_CREDENTIAL_KEY", undefined);
    expect(ltbApiBase()).toBe("https://toolbox.example/api");
    vi.stubEnv("LTB_API_BASE", undefined);
    expect(ltbApiBase()).toBe("https://api.legionstoolbox.com/wp-json/lraw/v1");
  });

  it.each([
    ["LTB_HANDSHAKE_SECRET", " "],
    ["LTB_CREDENTIAL_KEY", undefined],
    ["LTB_CREDENTIAL_KEY", Buffer.alloc(31).toString("base64")],
    ["LTB_CREDENTIAL_KEY", Buffer.alloc(33).toString("base64")],
    ["LTB_API_BASE", "not a URL"],
    ["LTB_API_BASE", "http://127.0.0.1:39021"],
    ["LTB_API_BASE", "https://user:pass@toolbox.example"],
    ["LTB_API_BASE", "https://toolbox.example/?override"],
    ["LTB_API_BASE", "https://toolbox.example/#fragment"],
  ])("rejects invalid %s synchronously and before requesting a password", async (key, value) => {
    vi.stubEnv(key, value);
    expect(assertLtbHandshakeConfigured).toThrow(key);
    await expect(requestLtbApplicationPassword("user")).rejects.toThrow(key);
    expect(axios.post).not.toHaveBeenCalled();
  });

  it("allows loopback HTTP for tests and the development E2E fixture only", () => {
    const fixture = "http://127.0.0.1:39021";
    vi.stubEnv("LTB_API_BASE", fixture);
    vi.stubEnv("NODE_ENV", "test");
    expect(ltbApiBase()).toBe(fixture);
    vi.stubEnv("NODE_ENV", "development");
    expect(ltbApiBase).toThrow();
    vi.stubEnv("E2E_TEST_MODE", "true");
    expect(ltbApiBase()).toBe(fixture);
    vi.stubEnv("LTB_API_BASE", "http://localhost.example");
    expect(ltbApiBase).toThrow();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LTB_API_BASE", fixture);
    expect(ltbApiBase).toThrow();
  });

  it("disables redirects on every credentialed request", async () => {
    vi.mocked(axios.post).mockResolvedValue({ status: 200, data: { status: "accepted" } });
    vi.mocked(axios.get)
      .mockResolvedValueOnce({ status: 200, data: { ok: true } })
      .mockResolvedValueOnce({ status: 200, data: [] });
    await requestLtbApplicationPassword("user");
    await verifyLtbCredentials("user", "password");
    await fetchToolboxDeckById({ deckId: "1", authorization: "Basic fixture" });
    const noRedirects = expect.objectContaining({ maxRedirects: 0 });
    expect(axios.post).toHaveBeenCalledWith("https://toolbox.example/api/auth/application-password", { login: "user" }, noRedirects);
    expect(axios.get).toHaveBeenCalledWith("https://toolbox.example/api/auth/verify", noRedirects);
    expect(axios.get).toHaveBeenCalledWith("https://toolbox.example/api/decks?deck=1", noRedirects);
  });
});

describe("Toolbox import", () => {
  it.each(["4938", " https://legionstoolbox.com/decks?deck=4938 ", "legionstoolbox.com/decks/4938/"])("recognizes %s", input => {
    expect(parseToolboxDeckId(input)).toBe("4938");
  });

  it.each(["", "abc", "https://legionstoolbox.com/decks?deck=oops"])("rejects %s", input => {
    expect(parseToolboxDeckId(input)).toBeNull();
  });

  const payload = (cards: unknown) => [{ data: { name: "Deck", legion: "Titans", id: "wrong", cards_in_deck: cards } }];
  it("expands the Toolbox quantity map and uses the requested ID", () => {
    const card = { id: 5, code: "A", name: "First", image: "/one.png", thumb: "/small.png" };
    const deck = parseToolboxDeckResponse(payload({
      a: { ...card, qty: "2", type: "Warrior", private: { extra: "unused" } },
      b: { name: "Legacy", qty: 1 },
    }), "4938");
    expect(deck?.id).toBe("4938");
    expect(deck?.cards_in_deck).toStrictEqual([card, card, { name: "Legacy" }]);
  });
  it("accepts the 500-card boundary and distinguishes a missing deck from an empty one", () => {
    expect(parseToolboxDeckResponse(payload([{ code: "A", qty: 500 }]), "1")?.cards_in_deck).toHaveLength(500);
    expect(parseToolboxDeckResponse([], "1")).toBeNull();
    expect(() => parseToolboxDeckResponse(payload([]), "1")).toThrow();
  });
  it("rejects malformed responses so a temporary failure can be retried", () => {
    for (const invalid of ["<html>", {}, [{}], [{ data: null }]]) {
      expect(() => parseToolboxDeckResponse(invalid, "1")).toThrow();
    }
  });
  it.each([
    { code: " ", name: "  " },
    { name: { $ne: null } },
    { id: {} },
    { image: { url: "/one.png" } },
    { thumb: ["/small.png"] },
  ])("rejects malformed card fields %o", fields => {
    expect(() => parseToolboxDeckResponse(payload([{ code: "A", qty: 1, ...fields }]), "1")).toThrow();
  });
  it.each([0, -1, 1.5, 501, "1e12", null])("rejects invalid quantity %s before expanding", qty => {
    expect(() => parseToolboxDeckResponse(payload([{ code: "A", qty }]), "1")).toThrow();
  });
  it("limits the combined quantity and rejects non-string card queries", () => {
    expect(() => parseToolboxDeckResponse(payload([{ code: "A", qty: 500 }, { code: "B", qty: 1 }]), "1")).toThrow();
    expect(() => parseToolboxDeckResponse(payload([{ code: { $ne: null }, qty: 1 }]), "1")).toThrow();
  });
});
