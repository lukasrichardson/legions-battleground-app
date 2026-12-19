import type { ToolboxCard, ToolboxDeckResponse } from "../../shared/interfaces/DeckResponse";
import axios from "axios";
import { stripAppPasswordSpaces } from "./ltbCredentials.util";

const LTB_USER_AGENT = "Legions-Battleground-Server/1.0.0";

export function ltbApiBase(): string {
  const configured = process.env.LTB_API_BASE || "https://api.legionstoolbox.com/wp-json/lraw/v1";
  return configured.replace(/\/$/, "");
}

export function ltbAuthorizationHeader(login: string, applicationPassword: string): string {
  const token = Buffer.from(`${login}:${stripAppPasswordSpaces(applicationPassword)}`, "utf8").toString("base64");
  return `Basic ${token}`;
}

export function assertLtbHandshakeConfigured(): void {
  if (!process.env.LTB_HANDSHAKE_SECRET) {
    throw new Error("LTB_HANDSHAKE_SECRET environment variable is required");
  }
}

export async function requestLtbApplicationPassword(login: string) {
  assertLtbHandshakeConfigured();
  const response = await axios.post(
    `${ltbApiBase()}/auth/application-password`,
    { login },
    {
      headers: {
        "User-Agent": LTB_USER_AGENT,
        "Content-Type": "application/json",
        "X-Battleground-Key": process.env.LTB_HANDSHAKE_SECRET,
      },
      timeout: 10000,
    }
  );
  if (response.status !== 200 || response.data?.status !== "accepted") throw new Error("Unexpected Toolbox response");
}

export async function verifyLtbCredentials(login: string, applicationPassword: string) {
  const response = await axios.get(`${ltbApiBase()}/auth/verify`, {
    headers: {
      "User-Agent": LTB_USER_AGENT,
      Accept: "application/json",
      Authorization: ltbAuthorizationHeader(login, applicationPassword),
    },
    timeout: 10000,
  });
  if (response.status !== 200 || response.data?.ok !== true) throw new Error("Unexpected Toolbox verification response");
}

export async function fetchToolboxDeckById({ deckId, authorization }: { deckId: string; authorization: string }) {
  const response = await axios.get(ltbApiBase() + "/decks?deck=" + encodeURIComponent(deckId), {
    headers: {
      "User-Agent": LTB_USER_AGENT,
      Accept: "application/json",
      "Cache-Control": "no-cache",
      Authorization: authorization,
    },
    timeout: 10000,
  });
  return parseToolboxDeckResponse(response.data, deckId);
}

// Only pass validated, bounded Toolbox data to the preview and Mongo importer.
export function parseToolboxDeckResponse(payload: unknown, id: string): ToolboxDeckResponse | null {
  const deck = Array.isArray(payload) ? payload[0]?.data : undefined;
  if (!deck) return null;
  const { name, subtitle, legion, cards_in_deck: entries } = deck;
  if (typeof name !== "string" || !name.trim() || name.length > 120 ||
      typeof legion !== "string" || !legion.trim() || legion.length > 100 ||
      (subtitle !== undefined && (typeof subtitle !== "string" || subtitle.length > 500)) ||
      !entries || typeof entries !== "object") {
    throw new Error("Invalid Toolbox deck");
  }
  const cards: ToolboxCard[] = [];
  for (const entry of Object.values(entries)) {
    if (!entry || typeof entry !== "object") throw new Error("Invalid Toolbox card");
    const card = entry as ToolboxCard;
    const { code, name: title } = card;
    if ((code !== undefined && (typeof code !== "string" || code.length > 100)) ||
        (title !== undefined && (typeof title !== "string" || title.length > 200)) ||
        (!code && !title)) throw new Error("Invalid Toolbox card identity");
    const qty = typeof card.qty === "string" && /^\d+$/.test(card.qty) ? Number(card.qty) : card.qty;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty + cards.length > 500) throw new Error("Invalid Toolbox quantity");
    for (let i = 0; i < qty; i++) cards.push({ ...card, qty: 1 });
  }
  if (!cards.length) throw new Error("Empty Toolbox deck");
  return { id, name, subtitle, legion, cards_in_deck: cards };
}
