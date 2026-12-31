import http from "./http";
import type { ToolboxDeckResponse } from "@/shared/interfaces/DeckResponse";

export async function fetchToolboxDeck(id: string, signal?: AbortSignal) {
  const { data } = await http.get<ToolboxDeckResponse>("/api/toolboxDecks/" + encodeURIComponent(id), { signal });
  return data;
}

export async function importToolboxDeck(id: string) {
  const { data } = await http.post<{ deck: { _id: string } }>("/api/importDecks", { id });
  return data.deck;
}
