# Legions Toolbox — Battleground account handshake

Battleground imports a deck by id. Toolbox deck reads now require the deck owner's application password. This contract is how a Battleground user links their Toolbox account, receives that password by email, and how Battleground sends it on later deck reads.

Base path: Respect current structure.

HTTPS only. Do not log application passwords, the shared key, or `Authorization` headers.

A successful deck response stays exactly what Battleground already reads: a JSON array, with the deck object at `[0].data`, and `cards_in_deck` as a map of card id to `{ name, code, image, legion, set, variant, rarity, type, qty }`. Do not change that body.

## 1. Create and email an application password

`POST /auth/application-password`

Only the Battleground server calls this. It is not a browser endpoint.

Header:

```
X-Battleground-Key: <shared secret>
Content-Type: application/json
```

Compare the key in constant time. A missing or wrong key is `401`.

Body:

```json
{ "login": "player@example.com" }
```

`login` is a Toolbox username or email. A missing or blank `login` is `400`.

Behavior:

- Resolve `login` to a Toolbox user by `user_login` or `user_email`, case-insensitive.
- If that user exists and has an email, revoke any existing application password whose name is exactly `Legions Battleground`, create a new one with that name, and email the plaintext password to the address on the Toolbox account.
- Leave application passwords with any other name untouched.
- The password may be shown in the email with spaces. Callers treat spaces as insignificant.
- If the user does not exist, or has no email, send nothing.

Response is always HTTP `200`:

```json
{ "status": "accepted" }
```

Return that same body whether or not an account was found. Callers must not be able to learn which emails and usernames exist.

Rate limit:

- `429` after 3 accepted requests for the same login per hour.
- `429` after 30 requests per source IP per hour.

Battleground also waits 60 seconds between requests for one Battleground user.

Email contents:

- State that Legions Battleground requested access.
- Include the application password once.
- Say it is not their Toolbox account password.
- Say it can only be used to read their own decks through the API.
- Say they can revoke the password named `Legions Battleground` from their Toolbox account.

## 2. Verify credentials

`GET /auth/verify`

Header:

```
Authorization: Basic base64(utf8(login + ":" + applicationPassword))
```

`login` is the same username or email they entered in endpoint 1. Accept the password with or without spaces.

- `200` `{ "ok": true }` when the application password is valid.
- `401` when Basic auth is missing or the password does not match.

Do not return the user's email, deck list, or account id.

Example:

```
GET /index.php/wp-json/lraw/v1/auth/verify
Authorization: Basic <base64 of player@example.com:abcd efgh ijkl>
```

```json
{ "ok": true }
```

## 3. Fetch a deck

Existing route. Same success body as today.

`GET /decks?deck={id}`

Same Basic auth header as verify.

- `401` if credentials are missing or invalid.
- `403` if the credentials are valid and the deck exists but is not owned by that user.
- `404` if the deck id does not exist.
- `200` only when the authenticated user owns the deck.

Battleground tells the user, on `403`, that the deck is not on the connected account.

Example success (shape unchanged):

```json
[
  {
    "data": {
      "name": "Example",
      "subtitle": "",
      "legion": "Legion name",
      "cards_in_deck": {
        "123": {
          "name": "Card Name",
          "code": "CARD",
          "image": "https://legionstoolbox.com/...",
          "legion": "Legion name",
          "set": "Set",
          "variant": "Variant",
          "rarity": "Common",
          "type": "Warrior",
          "qty": 2
        }
      }
    }
  }
]
```

## Stays public

`GET /cards/get-cards` and card image URLs stay unauthenticated. Battleground's card catalog import depends on that.

## Revocation

Deleting the `Legions Battleground` application password in Toolbox must make both verify and deck fetch return `401` immediately. Creating a new one via endpoint 1 must do the same to the previous password of that name.
