import axios from "axios";
import type { AuthenticatedUser } from "@/server/interfaces/AuthenticatedUser";
import type { LtbUserDocument } from "@/shared/interfaces/LtbUser";
import { fetchToolboxDeckById, ltbAuthorizationHeader } from "../../utils/ltb.util";
import { decryptSecret } from "../../utils/ltbCredentials.util";
import { getLtbUser, markLtbCredentialsInvalid } from "../../utils/ltbUser.util";
import { DeckServiceError } from "./DeckServiceError";

type ToolboxFailure = "ltb_not_connected" | "ltb_credentials_rejected" | "ltb_deck_not_owned" | "ltb_unavailable" | "ltb_key_error";

export class ToolboxDeckError extends Error {
  constructor(readonly code: ToolboxFailure, message: string) {
    super(message);
  }
}

export async function loadPlayerToolboxDeck(user: AuthenticatedUser, deckId: string) {
  const link = await getLtbUser(user.id);
  return loadOwnedToolboxDeck(deckId, link, async () => {
    if (link) await markLtbCredentialsInvalid(link);
  });
}

// The signed-in account and the localhost preview use different credential stores.
export async function loadOwnedToolboxDeck(
  deckId: string,
  link: Pick<LtbUserDocument, "ltbStatus" | "ltbLogin" | "ltbAppPassword"> | null,
  markInvalid: () => void | Promise<void>,
) {
  if (link?.ltbStatus !== "connected" || !link.ltbLogin || !link.ltbAppPassword) {
    throw new ToolboxDeckError("ltb_not_connected", "Connect your Legions Toolbox account to import decks.");
  }

  let authorization: string;
  try {
    authorization = ltbAuthorizationHeader(link.ltbLogin, decryptSecret(link.ltbAppPassword));
  } catch {
    throw new ToolboxDeckError("ltb_key_error", "The stored Toolbox password could not be read. Connect the account again.");
  }

  try {
    const deck = await fetchToolboxDeckById({ deckId, authorization });
    if (deck) return deck;
  } catch (error) {
    const status = axios.isAxiosError(error) ? error.response?.status : undefined;
    if (status === 401) {
      try {
        await markInvalid();
      } catch {
        console.error("Failed to mark LTB credentials invalid");
      }
      throw new ToolboxDeckError("ltb_credentials_rejected", "Your Toolbox application password was rejected or revoked. Enter a new one to reconnect.");
    }
    if (status === 403) {
      throw new ToolboxDeckError("ltb_deck_not_owned", "That deck is not on the connected Legions Toolbox account.");
    }
    if (status !== 404) {
      throw new ToolboxDeckError("ltb_unavailable", "Could not fetch this deck from Toolbox. Try again.");
    }
  }
  throw new DeckServiceError("not_found", "Deck not found");
}
