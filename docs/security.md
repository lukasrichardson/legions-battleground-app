# Security Notes

`.env*` files are ignored. OAuth, MongoDB, and NextAuth configuration is read from environment variables; do not log connection strings or provider secrets. Deck endpoints use the authentication middleware indicated by their controller.

Review authentication, authorization, room handling, Socket.IO, CORS, and deployment changes before release. Run `npm audit` as part of dependency review; this document is operational guidance, not a security certification.

Use Node 24.22.1 or a newer patched release within the supported Node 24 line. `npm run audit:dependencies` checks the complete lockfile for known advisories and runs in CI. Dependabot proposes weekly npm, Docker, and GitHub Actions updates.

Global banlist writes require an authenticated account ID listed in the server-only `BANLIST_ADMIN_USER_IDS` setting. Empty configuration disables writes. Never use a client-provided role, display name, or email as a substitute for this check.

Authenticated Express writes require a signed double-submit CSRF token bound to the NextAuth JWT session. A dedicated login identifier survives routine JWT refreshes and rotates at sign-in. Authenticated clients obtain a token from `GET /api/csrf` and send it as `X-CSRF-Token` with the matching HttpOnly cookie. Tokens are not accepted from URL parameters or request bodies. The endpoint is not cacheable. Tokens issued for a different session are rejected, including another login to the same account.

Use the dedicated client in `src/client/utils/http.ts` for application Axios requests and `csrfFetch` for fetch writes. They refresh tokens before new writes, coalesce concurrent token reads, and only attach tokens to the application origin. Do not bypass the middleware in tests; use `csrfHeaders` for authenticated Playwright fixture writes. NextAuth's `/api/auth` routes retain their own CSRF handling. Public GET/HEAD/OPTIONS requests remain available without tokens.

`NEXTAUTH_SECRET` must be configured. Set `NEXTAUTH_URL` to the public HTTPS application URL in production; CSRF cookies then use Secure and the `__Host-` prefix. Origin checks compare against this configured URL rather than trusting forwarded Host headers. Cross-origin and cross-site write requests are rejected even when they contain a valid token.

## Legions Toolbox

Configure these values on the Battleground server only.

- `LTB_API_BASE` defaults to `https://api.legionstoolbox.com/wp-json/lraw/v1`. Production requires HTTPS. HTTP is allowed only for loopback fixtures with `NODE_ENV=test` or with both `NODE_ENV=development` and `E2E_TEST_MODE=true`.
- `LTB_HANDSHAKE_SECRET` is the shared secret supplied privately by Toolbox for requesting application passwords.
- `LTB_CREDENTIAL_KEY` is a separate, stable key of 32 random bytes encoded as base64. Changing it makes previously encrypted application passwords unreadable.

Keep secrets out of source control and client bundles. Never log application passwords, shared keys or authorization headers. The server encrypts application passwords at rest and decrypts them to fetch owned decks. Public catalogue and card image requests need no Toolbox credentials.

In development, the [classic localhost panel](http://localhost:3000/?ui=classic) lets a signed-out tester connect Toolbox and preview owned decks. Both the hostname and peer address must be local. `GET /api/csrf` issues a separate session token valid only for `POST /api/ltb/dev/connect`, `POST /api/ltb/dev/verify` and `DELETE /api/ltb/dev/disconnect`. Saving decks and other application writes require a Battleground login.

The localhost browser stores only an opaque signed session ID for Toolbox. The development server keeps the link and encrypted password in memory for 30 minutes after a connection update. Disconnect removes the credentials immediately. Restarting the server clears all local links.

Each server process limits Toolbox connection requests to 10 and verification attempts to 5 per minute, keyed by the authenticated account or the localhost panel session. These limits are independent of the one-minute email cooldown. The signed-in email cooldown persists in MongoDB across restarts and disconnects.

### Troubleshooting Toolbox connections

Search the server logs for `ltb_handshake_failed`. Each entry identifies the mode (`account` or `localhost`) and the failing stage. `durationMs` measures time since the route handler started. For a password request that returned 502, check the stage first.

| Stage | What happened |
| --- | --- |
| `reserve_request` | Battleground failed to reserve the email request before calling Toolbox. |
| `request_password` | The call failed or Toolbox returned an unexpected response. Check `code` for a transport error, or `httpStatus` and `responseFormat` when a response arrived. |
| `save_pending_login` | Toolbox accepted the request, but Battleground failed to save the pending login. Check for an email before retrying. |

For database failures, look for the MongoDB error type and numeric `dbCode`. The log deliberately excludes logins, account IDs, raw exceptions, headers and response bodies. A new password request can invalidate an existing Toolbox connection.
