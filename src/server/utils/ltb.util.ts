import type { ToolboxCard, ToolboxDeckResponse } from "../../shared/interfaces/DeckResponse";
import axios from "axios";
import { assertLtbCredentialKeyConfigured, stripAppPasswordSpaces } from "./ltbCredentials.util";
import { UnexpectedLtbResponse } from "./ltbDiagnostics.util";

const LTB_USER_AGENT = "Legions-Battleground-Server/1.0.0";

// Never forward a handshake key or user credentials to a redirect target.
const credentialRequestOptions = { maxRedirects: 0, timeout: 10000 };

export function ltbApiBase(): string {
  const configured = process.env.LTB_API_BASE || "https://api.legionstoolbox.com/wp-json/lraw/v1";
  const url = URL.parse(configured);
  if (!url || url.username || url.password || /[?#]/.test(configured)) {
    throw new Error("LTB_API_BASE must be a URL without credentials, query or fragment");
  }
  const allowFixture = process.env.NODE_ENV === "test"
    || (process.env.NODE_ENV === "development" && process.env.E2E_TEST_MODE === "true");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && allowFixture)) {
    throw new Error("LTB_API_BASE must use HTTPS");
  }
  return url.href.replace(/\/+$/, "");
}

export function ltbAuthorizationHeader(login: string, applicationPassword: string): string {
  const token = Buffer.from(`${login}:${stripAppPasswordSpaces(applicationPassword)}`, "utf8").toString("base64");
  return `Basic ${token}`;
}

function ltbHandshakeConfig() {
  const secret = process.env.LTB_HANDSHAKE_SECRET;
  if (!secret?.trim()) {
    throw new Error("LTB_HANDSHAKE_SECRET environment variable is required");
  }
  assertLtbCredentialKeyConfigured();
  return { base: ltbApiBase(), secret };
}

export function assertLtbHandshakeConfigured(): void {
  ltbHandshakeConfig();
}

export async function requestLtbApplicationPassword(login: string) {
  const { base, secret } = ltbHandshakeConfig();
  const response = await axios.post(
    `${base}/auth/application-password`,
    { login },
    {
      headers: {
        "User-Agent": LTB_USER_AGENT,
        "Content-Type": "application/json",
        "X-Battleground-Key": secret,
      },
      ...credentialRequestOptions,
    }
  );
  if (response.status !== 200 || response.data?.status !== "accepted") {
    throw new UnexpectedLtbResponse(response.status, response.data);
  }
}

export async function verifyLtbCredentials(login: string, applicationPassword: string) {
  const response = await axios.get(`${ltbApiBase()}/auth/verify`, {
    headers: {
      "User-Agent": LTB_USER_AGENT,
      Accept: "application/json",
      Authorization: ltbAuthorizationHeader(login, applicationPassword),
    },
    ...credentialRequestOptions,
  });
  if (response.status !== 200 || response.data?.ok !== true) {
    throw new UnexpectedLtbResponse(response.status, response.data);
  }
}

export async function fetchToolboxDeckById({ deckId, authorization }: { deckId: string; authorization: string }) {
  const response = await axios.get(ltbApiBase() + "/decks?deck=" + encodeURIComponent(deckId), {
    headers: {
      "User-Agent": LTB_USER_AGENT,
      Accept: "application/json",
      "Cache-Control": "no-cache",
      Authorization: authorization,
    },
    ...credentialRequestOptions,
  });
  return parseToolboxDeckResponse(response.data, deckId);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown, limit: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > limit) throw new Error("Invalid Toolbox text");
  return value;
}

const cardTextFields = [["code", 100], ["name", 200], ["image", 2048], ["thumb", 2048]] as const;

function parseToolboxCard(entry: Record<string, unknown>): ToolboxCard {
  const card: ToolboxCard = {};
  const { id } = entry;
  if (typeof id === "number" && Number.isSafeInteger(id)) card.id = id;
  else if (typeof id === "string" && id.length <= 100) card.id = id;
  else if (id !== undefined) throw new Error("Invalid Toolbox card ID");

  for (const [field, limit] of cardTextFields) {
    const value = optionalText(entry[field], limit);
    if (value?.trim()) card[field] = value;
  }
  if (!card.code && !card.name) throw new Error("Invalid Toolbox card identity");
  return card;
}

// Only pass validated, bounded Toolbox data to the preview and Mongo importer.
export function parseToolboxDeckResponse(payload: unknown, id: string): ToolboxDeckResponse | null {
  if (!Array.isArray(payload)) throw new Error("Invalid Toolbox response");
  if (payload.length === 0) return null;
  const deck: unknown = payload[0]?.data;
  if (!isRecord(deck)) throw new Error("Invalid Toolbox deck");
  const { name, legion, cards_in_deck: entries } = deck;
  const subtitle = optionalText(deck.subtitle, 500);
  if (typeof name !== "string" || !name.trim() || name.length > 120 ||
      typeof legion !== "string" || !legion.trim() || legion.length > 100 ||
      !entries || typeof entries !== "object") {
    throw new Error("Invalid Toolbox deck");
  }
  const cards: ToolboxCard[] = [];
  for (const entry of Object.values(entries)) {
    if (!isRecord(entry)) throw new Error("Invalid Toolbox card");
    const card = parseToolboxCard(entry);
    const qty = typeof entry.qty === "string" && /^\d+$/.test(entry.qty) ? Number(entry.qty) : entry.qty;
    if (typeof qty !== "number" || !Number.isSafeInteger(qty) || qty < 1 || qty + cards.length > 500) {
      throw new Error("Invalid Toolbox quantity");
    }
    for (let i = 0; i < qty; i++) cards.push({ ...card });
  }
  if (!cards.length) throw new Error("Empty Toolbox deck");
  return { id, name, subtitle, legion, cards_in_deck: cards };
}
