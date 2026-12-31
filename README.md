# Legions Battleground

## 🎮 [Play Legions Battleground](https://legions-battleground.ca)

Legions Battleground is a full-stack TypeScript application for playing and practising **Legions: Realms at War** online. It combines a Next.js interface with an Express and Socket.IO server for live multiplayer play, authenticated deck libraries, and a sandbox mode for testing card interactions.

[Architecture](./docs/architecture.md) · [API reference](./docs/api-reference.md) · [Development guide](./docs/development-guide.md)

![Legions Battleground game rooms](./public/game-rooms.png)

## What it does

- Creates and joins live game rooms with optional room passwords and live room updates.
- Runs structured and sandbox game modes, including mulligans, turn phases, dice rolls, action points, health, and card-effect sequences.
- Synchronizes game actions and chat in real time with Socket.IO.
- Provides OAuth sign-in through GitHub, Google, and Discord with user-specific deck libraries.
- Lets signed-in players connect [Legions Toolbox](https://legionstoolbox.com/decks), preview decks they own by ID or URL, and save local copies for editing, duplication, and publishing.
- Supports drag-and-drop card movement, context menus, modifiers, targeting, cooldowns, and the game zones needed by the ruleset.
- Includes responsive game and deck-building interfaces with card filtering and hover previews.

## Screenshots

### Join a game

![Join game dialog](./public/joingame.png)

### Deck building and gameplay

![Gameplay and deck browser](./public/gameplay-and-deck-browser.gif)

### Image Performance Monitor

![Game monitor](./public/monitor.png)

## Architecture at a glance

```text
Next.js App Router + React UI
        │
        ├── NextAuth OAuth and protected routes
        ├── Redux client state
        └── Socket.IO client ───────────────┐
                                             │
Express server + Socket.IO server ───────────┘
        │
        ├── Game, room, card, validation, and API services
        └── MongoDB (cards, decks, rooms, and game state)
```

The frontend and Express server run as one deployable Node.js process. Shared game-state interfaces and enums live in `src/shared/` so client and server use the same domain model. See the [architecture guide](./docs/architecture.md) for service boundaries and state flow.

## Tech stack

- **Frontend:** Next.js 16, React 18, TypeScript, Tailwind CSS, Redux Toolkit, React DnD, Radix UI, and Ant Design.
- **Backend:** Express 5, Socket.IO, MongoDB, and Node.js.
- **Authentication:** NextAuth with GitHub, Google, and Discord OAuth providers.
- **Tooling and deployment:** ESLint, TypeScript, Docker, and Render.

## Run locally

### Prerequisites

- Node.js 24.22.1 or a newer patched Node 24 release (see `.nvmrc`)
- A MongoDB instance
- OAuth credentials for any sign-in providers you want to enable

### Setup

```bash
npm install
cp .env.example .env
```

Fill in `MONGO_URL`, `MONGO_DB_NAME`, `NEXTAUTH_SECRET`, and any OAuth credentials in `.env`, then start the development server. The database name is explicit in every environment; use `test` locally and a separate name for staging or production.

For Toolbox deck imports, configure `LTB_API_BASE`, `LTB_HANDSHAKE_SECRET`, and `LTB_CREDENTIAL_KEY` on the server. See [Toolbox configuration](./docs/security.md#legions-toolbox). The public card catalogue requires no Toolbox credentials.

## Deck card-reference migration

Decks and published decks store card ObjectIds. To convert legacy embedded-card documents, run the dry run first; it refuses to write if any card cannot be resolved unambiguously.

```powershell
npm run migrateDeckCards:dev
npm run migrateDeckCards:dev -- --apply
```

Production uses the same guarded flow during a maintenance window:

```powershell
npm run migrateDeckCards:prod
npm run migrateDeckCards:prod -- --apply
```

```bash
npm run dev
```

The application is available at `http://localhost:3000`.

### Production build

```bash
npm run build
npm start
```

Docker is also supported:

```bash
docker build -t legions-battleground .
docker run -p 3000:3000 --env-file .env legions-battleground
```

## Quality checks

Run `npm run check` for lint (zero warnings), client/server type checks, and unit/API contract tests. GitHub Actions runs these checks, the production build and the browser suite on pushes and pull requests to `master` and `develop`.

```bash
npm run lint
npm run typecheck
npm run typecheck:server
npm test
npm run test:coverage
npm run test:e2e
npm run build
```

These commands lint the project, type-check client and server code, run the automated unit tests, generate a local coverage report, run the Docker-backed Chromium E2E smoke suite, and produce the production bundle. `npm run test:e2e` requires Docker Desktop and uses only its own disposable database. Coverage output is written to `coverage/`; manual game-flow checks remain documented in the [sandbox testing guide](./docs/sandbox-mode.md).

## Documentation

- [Architecture](./docs/architecture.md) — application boundaries, services, shared state, and deployment model.
- [Game engine](./docs/game-engine.md) — game modes, state flow, zones, actions, and sequences.
- [Development guide](./docs/development-guide.md) — conventions for API, service, socket, and database changes.
- [API reference](./docs/api-reference.md) — REST endpoints, ownership, and Socket.IO events.
- [Image system](./docs/image-system.md) — image sources, caching, preloading, and troubleshooting.
- [Sandbox mode](./docs/sandbox-mode.md) — behavior and manual game-flow scenarios.
- [Testing and quality](./docs/testing-and-quality.md) — validation commands and current coverage boundaries.
- [Security notes](./docs/security.md) — authentication and security review notes.

## Contributing

1. Fork the repository and create a focused branch.
2. Make the change and update the relevant documentation.
3. Run the quality checks above.
4. Open a pull request with a concise description and verification notes.

## License

This project is licensed under the MIT License.
