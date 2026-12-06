# Battleground: Toolbox production handoff

The Toolbox WordPress plugin and public frontend are deployed. Make these BG-side changes in the handshake PR; keep the existing handshake and deck parser.

- Set the `LTB_API_BASE` default in `src/server/utils/ltb.util.ts` and the example in `.env.example` to `https://api.legionstoolbox.com/wp-json/lraw/v1`. Keep the environment override for local and staging use.
- Update `scripts/fetchCards.ts` to fetch `/cards/get-cards` from that API base instead of the old hardcoded public-site URL. The catalog is public; do not send handshake credentials.
- Change the Toolbox deck links in `src/app/components/Modals/PreviewDeckModal.tsx` and `HelpModal.tsx` to `https://legionstoolbox.com/decks`.

**Deployment config (BG server only):** Set `LTB_API_BASE` to the URL above. Set `LTB_HANDSHAKE_SECRET` to the value supplied privately by Toolbox. Keep `LTB_CREDENTIAL_KEY` separate and stable across deploys; if not already set, generate 32 random bytes and base64-encode them. Do not commit either secret.

**Smoke test:** Check the public catalog, then connect a test account, receive the email, verify, and import an owned deck. Revoke the password in Toolbox: a new preview should be rejected, but the previously imported deck should still load.
