# API and Socket.IO Reference

This reference is derived from `src/server/network/routes.ts`, the deck controllers, and `src/server/network/socketHandler.ts`. It documents behavior implemented in source.

## Route ownership

- `src/server/network/routes.ts` owns health, room, card, and banlist routes.
- `src/server/network/ltb.routes.ts` handles Toolbox account connections.
- `src/server/controllers/decks.controller.ts` owns personal deck routes, Toolbox previews, and imports.
- `src/server/controllers/publishedDecks.controller.ts` owns published-deck routes.
- `src/server/network/socketHandler.ts` registers Socket.IO connection handlers.

## HTTP routes

| Route | Access | Purpose |
|---|---|---|
| `GET /healthz` | Public | Returns plain-text `ok`. |
| `POST /createRoom` | Public | Creates an in-memory room from `roomName`, `playerName`, `deckId`, optional `p2DeckId`, `sandboxMode`, and optional `roomPassword`. |
| `POST /joinRoom` | Public | Validates a room, player name, deck, and optional room password. |
| `GET /api/cards` | Public | Lists cards; supports `query`, `legion`, `type`, `rarity`, `set`, `srlStatus`, `page`, and `pageSize`. `srlStatus` accepts active banlist values plus `unrestricted`, which returns cards with no banlist record. |
| `GET /api/cards/filterOptions` | Public | Returns card filter values. |
| `GET, POST /api/banlist` | GET public; POST authenticated administrator | Reads or updates active banlist entries. POST requires an account ID in `BANLIST_ADMIN_USER_IDS` and accepts `suspended`, `restricted`, `limited`, or `unrestricted`; posting `unrestricted` removes the card's entry because it is the implicit default. |
| `/api/decks` and `/api/published_decks` | Controller-defined | Deck-library and published-deck operations. |

### Deck inputs and errors

Deck creation accepts `name` (1–120 characters) and `legion` (1–100 characters), both trimmed. Ownership, timestamps, subtitle, and initial card lists are server-managed. Editing applies the same name and legion constraints.

Deck APIs return `{ error, message }` for validation (400), missing or inaccessible decks (404), duplicate names (409), oversized bodies (413), unsupported body encodings (415), recognized database connectivity failures (503), and unexpected failures (500). Unexpected errors are logged on the server and return a generic public message. Authentication failures retain `{ error }` with status 401. Legacy short private-deck IDs remain readable; ObjectId-based operations reject malformed IDs with status 400. Name-conflict checks are application checks, not a database uniqueness guarantee under concurrent requests.

### Personal deck JSON Patch

`PATCH /api/decks/:deckId` accepts the existing JSON object update format and a deck-editor JSON Patch profile. JSON Patch clients send `Content-Type: application/json-patch+json` and an operation array. The server permits only `add` to the end of `cards_in_deck` or `side_deck`, `remove` by a card-list index, and `replace` for `name`, `subtitle`, `legion`, or a complete card list (used for sorting). All other paths and operations are rejected. The patched result uses the same ownership and deck-composition validation as an object update, and the response remains the hydrated deck document.

### Deck-list summaries

Deck grids and pickers request `view=summary` to avoid loading every card in every deck. `GET /api/decks?view=summary` returns each owned deck's ID, name, legion, main- and side-deck sizes, and one compact cover-card record. `GET /api/published_decks?view=summary&page=1&limit=24` returns the same public fields plus author and publication date in `{ decks, page, limit, total, hasMore }`. Published summaries sort newest first, default to 24 entries, and limit a request to 48 entries. Full deck-list responses remain available when `view=summary` is omitted.

## Toolbox deck import

Signed-in players check `GET /api/ltb/status`, submit a Toolbox username or email as `login` to `POST /api/ltb/connect`, and send the emailed `applicationPassword` to `POST /api/ltb/verify`. Use `DELETE /api/ltb/disconnect` to remove the link. Password requests are limited to one per minute per account even across disconnects. Only an accepted request replaces the saved link with a pending login. Excessive attempts return `429 rate_limited`. The per-route limits also return `Retry-After`.

The browser extracts the numeric ID from a Toolbox deck URL or accepts the ID directly. Both requests go to Battleground.

- `GET /api/toolboxDecks/:deckId` returns a preview. The server fetches the deck using the connected owner's credentials. A [localhost development session](./security.md#legions-toolbox) can also preview while signed out.
- `POST /api/importDecks` requires a signed-in Battleground user, a CSRF token, and a body containing only a numeric ID string, such as `{ "id": "7674" }`. The server fetches the deck again, checks ownership, validates the contents and saves local card references. Success returns `201 Created` with `{ success, message, deck }`. Use `deck._id` for the local copy.

Preview and import return `409 ltb_not_connected` for a missing connection, `401 ltb_credentials_rejected` for a revoked password, or `403 ltb_deck_not_owned` for another owner's deck. Existing copies remain available after disconnecting. Concurrent imports of the same deck by the same player return one creation and a `409` conflict for the duplicate. Editor copies have independent identities.

## Socket.IO

On connection, the server emits `rooms`. Clients may emit `joinGame`, `gameEvent`, and `roomEvent`; malformed payloads receive an `error` event. Successful joins broadcast `rooms`, `roomEvent`, and `gameEvent`; game actions may also broadcast `phaseEvent` and `gameHistoryEvent`.

The authoritative payload shapes are `JoinGamePayload`, `GameEventPayload`, and `RoomEventPayload` in `src/server/interfaces/SocketTypes.ts`; event names are in `src/shared/enums/`.
