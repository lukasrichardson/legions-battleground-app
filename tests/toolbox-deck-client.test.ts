import { describe, expect, it } from "vitest";
import { parseToolboxDeckId } from "@/shared/parseToolboxDeckId";
import { parseToolboxDeckResponse } from "@/server/utils/ltb.util";

describe("Toolbox import", () => {
  it.each(["4938", " https://legionstoolbox.com/decks?deck=4938 ", "legionstoolbox.com/decks/4938/"])("recognizes %s", input => {
    expect(parseToolboxDeckId(input)).toBe("4938");
  });

  it.each(["", "abc", "https://legionstoolbox.com/decks?deck=oops"])("rejects %s", input => {
    expect(parseToolboxDeckId(input)).toBeNull();
  });

  const payload = (cards: unknown) => [{ data: { name: "Deck", legion: "Titans", id: "wrong", cards_in_deck: cards } }];
  it("expands the Toolbox quantity map and uses the requested ID", () => {
    const deck = parseToolboxDeckResponse(payload({ a: { code: "A", qty: "2" }, b: { name: "Legacy", qty: 1 } }), "4938");
    expect(deck?.id).toBe("4938");
    expect(deck?.cards_in_deck.map(card => card.code || card.name)).toEqual(["A", "A", "Legacy"]);
  });
  it.each([0, -1, 1.5, 501, "1e12", null])("rejects invalid quantity %s before expanding", qty => {
    expect(() => parseToolboxDeckResponse(payload([{ code: "A", qty }]), "1")).toThrow();
  });
  it("limits the combined quantity and rejects non-string card queries", () => {
    expect(() => parseToolboxDeckResponse(payload([{ code: "A", qty: 500 }, { code: "B", qty: 1 }]), "1")).toThrow();
    expect(() => parseToolboxDeckResponse(payload([{ code: { $ne: null }, qty: 1 }]), "1")).toThrow();
  });
});
