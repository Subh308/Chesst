# KnightArena

A mobile-first online chess platform starter built with React + TypeScript, Go, Supabase PostgreSQL/Auth, WebSockets, `chess.js`, and Stockfish WebAssembly.

> **Read this before using it for rated public games.** This is a runnable starter, not a fully audited production chess service. The browser uses `chess.js` to validate ordinary moves, while the Go WebSocket API persists and relays the submitted FEN. The server checks room membership, turn ownership, and admin authorization, but it does **not yet independently replay every UCI move through a server-side chess rules engine**. Do not enable public competitive ratings until that server-side move adjudication and automated integration testing have been completed. Online clocks are currently client-side displays rather than authoritative server clocks. Details are in [Known limitations](#known-limitations).

## What's included

- Email/password registration and login using Supabase Auth, persistent sessions, and unique player usernames.
- Server-verified admin status. `Subh308` is reserved; the username alone never grants admin rights. Admin identity is tied to a Supabase Auth UUID set by an operator in SQL.
- Responsive chessboard with click/tap and drag/drop input, legal move highlighting, check/checkmate, castling, en passant, promotion selection, stalemate/draw detection, history, local undo, resign, and reset.
- Local pass-and-play with selectable clocks; practice games against bundled Stockfish WebAssembly with Easy, Medium, Hard, and Expert skill levels.
- Private online rooms, room codes, username challenges, accept/reject, real-time WebSocket board sync, reconnect, presence in a room, draw offer/accept, resign, and recent match history.
- Admin-only custom-board tools: free move, summon, remove, recolor, clear, and reset. Custom mode is persisted and marked unrated.
- Supabase-backed profile statistics and leaderboard with an atomic Elo/stat update RPC.
- Dark/light theme, responsive layout, PWA-style static asset caching, GitHub Actions checks, Render Blueprint, and Cloudflare Pages configuration notes.

## Repository layout

```text
.
├── api/                         # Go HTTP API + WebSocket server
│   ├── main.go
│   ├── main_test.go
│   ├── go.mod
│   └── .env.example
├── web/                         # React + TypeScript + Vite client
│   ├── src/
│   ├── public/
│   ├── scripts/copy-stockfish.mjs
│   └── .env.example
├── supabase/migrations/         # PostgreSQL schema, triggers, RLS, RPCs
├── .github/workflows/ci.yml
├── render.yaml
└── package.json
```

## Requirements

- Node.js 22 or newer and npm.
- Go 1.23 or newer.
- A Supabase project.
- Git, for publishing the repository.

## Run locally

### 1. Create the Supabase project and apply the schema

1. Create a project in [Supabase](https://supabase.com/dashboard).
2. Open **SQL Editor** in the project dashboard.
3. Run the complete file `supabase/migrations/202612230001_init.sql`.
4. In **Authentication → Providers**, make sure Email is enabled. For real accounts, keep email confirmation enabled and set your local/deployed site URLs under **Authentication → URL Configuration**.
5. Copy the project URL and its **publishable key** from the project Connect dialog / API Keys settings.
6. Copy a **secret key** for the Go server only. Never put the secret key in `web/.env`, a `VITE_` variable, a browser, or a Git commit. Supabase publishable keys are intended for browser use; secret keys bypass RLS and must stay on the server. See [Supabase API key guidance](https://supabase.com/docs/guides/getting-started/api-keys).

### 2. Configure the frontend

From the repository root:

```bash
cp web/.env.example web/.env
```

Set the values in `web/.env`:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
VITE_API_URL=http://localhost:8080
```

The Stockfish package is installed by npm and its browser worker/WASM assets are copied into `web/public/engine/` by the web package's `postinstall` script. Those generated binaries are ignored by Git and regenerated during install/build.

### 3. Configure and run the Go API

```bash
cp api/.env.example api/.env
```

Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `ALLOWED_ORIGINS` in `api/.env`. For local work:

```dotenv
PORT=8080
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
SUPABASE_SECRET_KEY=sb_secret_YOUR_SERVER_ONLY_KEY
ALLOWED_ORIGINS=http://localhost:5173
```

The Go server reads environment variables; it does not parse `.env` files itself. In macOS/Linux shells, load the file and start the service:

```bash
cd api
set -a
. ./.env
set +a
go mod download
go run .
```

In PowerShell, set the same variables in the terminal session before running `go run .`.

Health check: `http://localhost:8080/health`.

### 4. Install and start the React client

In a second terminal at the repository root:

```bash
npm install --workspace web
npm run dev
```

Open `http://localhost:5173`.

To create and preview a production build:

```bash
npm run build
npm run preview
```

## Bootstrap the one administrator account

Do **not** try to register `Subh308` through the normal sign-up form. The database trigger reserves that name for the actual administrator UUID.

1. Sign up with the intended administrator email and a temporary username such as `subh308_setup`.
2. Verify the email and sign in once.
3. In Supabase **Authentication → Users**, copy that account's UUID.
4. Open **SQL Editor** and run the following after replacing the UUID in both places:

```sql
begin;

update public.platform_settings
set admin_user_id = 'YOUR-AUTH-USER-UUID', updated_at = now()
where singleton = true;

update public.profiles
set username = 'Subh308', role = 'admin', updated_at = now()
where id = 'YOUR-AUTH-USER-UUID';

commit;
```

5. Sign out and back in (or reload the client). The Go API checks all three conditions on the server: the user's auth UUID matches `platform_settings.admin_user_id`, the profile role is `admin`, and the profile username is `Subh308`.

Only someone with privileged Supabase project access can perform this bootstrap. A normal registered user cannot assign their own role or claim the reserved username.

## Deploy

### A. Supabase

Use the same migration and admin bootstrap steps above. Configure Auth's Site URL and redirect URLs to the deployed Cloudflare Pages domain. Confirm that Email auth is enabled. The migration enables RLS, limits browser-side profile updates to safe columns, and reserves challenge/game writes for the API's server-side role.

### B. Go API on Render

1. Push this repository to GitHub.
2. In [Render](https://render.com), choose **New → Blueprint** and connect the repository. Render reads `render.yaml` and creates the Go web service.
3. In the Render service environment, set:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `ALLOWED_ORIGINS` to the exact Cloudflare Pages origin, e.g. `https://your-project.pages.dev` (add your custom domain too if you use one).
4. Deploy. Render uses `go build -o server .`, runs `./server`, and checks `/health`.
5. Copy the Render service URL, e.g. `https://your-api.onrender.com`, for the frontend's `VITE_API_URL`.

The included `render.yaml` uses the Render Free plan. Free web services spin down after 15 minutes without inbound traffic and can take about a minute to start after an idle period; Render describes this tier as for exploration and personal projects, not production. WebSocket connections are also subject to that plan's idle behaviour. See [Render's current free-service behaviour](https://render.com/articles/do-render-apps-sleep-or-have-cold-starts).

### C. React frontend on Cloudflare Pages

1. In [Cloudflare Pages](https://pages.cloudflare.com/), create a Pages project and connect the GitHub repository.
2. Use the repository root as the project root.
3. Set the build command to:

   ```bash
   npm install --workspace web && npm run build --workspace web
   ```

4. Set the build output directory to `web/dist`.
5. Add these Pages environment variables for production builds:

   ```dotenv
   VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_KEY
   VITE_API_URL=https://YOUR_RENDER_SERVICE.onrender.com
   ```

6. Deploy, then add the exact `https://...pages.dev` origin to Render's `ALLOWED_ORIGINS` and redeploy the API if needed.

Vite's production build is static output (`dist` by default), which Pages can serve. See [Vite static deployment](https://vite.dev/guide/static-deploy).

## Environment variables

| Variable | Where | Secret? | Purpose |
|---|---|---:|---|
| `VITE_SUPABASE_URL` | Cloudflare Pages / `web/.env` | No | Supabase project endpoint |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Cloudflare Pages / `web/.env` | No | Public browser key, constrained by RLS |
| `VITE_API_URL` | Cloudflare Pages / `web/.env` | No | Go API base URL |
| `PORT` | Render / API shell | No | HTTP listener port; Render injects this |
| `SUPABASE_URL` | Render / API shell | No | Supabase project endpoint |
| `SUPABASE_PUBLISHABLE_KEY` | Render / API shell | No | Used to validate Supabase access tokens |
| `SUPABASE_SECRET_KEY` | Render / API shell | **Yes** | Server-only Data API access with elevated role |
| `ALLOWED_ORIGINS` | Render / API shell | No | Comma-separated exact browser origins allowed by CORS/WebSockets |

Legacy `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` variable names are accepted as fallback in the Go server, but use the current publishable/secret keys for a new project.

## API routes

All protected HTTP routes expect `Authorization: Bearer <Supabase access token>`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | Health check |
| `GET` | `/api/leaderboard` | Public player rankings |
| `GET` | `/api/me` | Current player's profile and server-computed admin status |
| `GET` | `/api/history` | Recent games for the current user |
| `GET` | `/api/profiles/:id-or-username` | Public profile lookup |
| `GET/POST` | `/api/challenges` | List/send challenges |
| `PATCH` | `/api/challenges/:id` | Accept/reject a challenge |
| `POST` | `/api/rooms` | Create a private room |
| `POST` | `/api/rooms/join` | Join by room code |
| `GET` | `/api/rooms/:code` | Get a room for a member |
| `POST` | `/api/games/:id/finish` | Complete an eligible rated match |
| `GET` | `/api/ws/:roomCode` | Authenticated room WebSocket (send auth message first) |

## Tests and verification

Run these in an environment with network access to fetch npm and Go modules:

```bash
npm install --workspace web
npm run build
cd api && go test ./... && go build ./...
```

The Go unit tests cover accepted/rejected time controls and custom-board validation. GitHub Actions runs the frontend production build and Go tests/build for each push and pull request.

After setting up real Supabase/Render/Cloudflare services, manually test both accounts and two separate browsers/devices: sign-up/email confirmation, sign-in/out/session refresh, challenge send/accept/reject, room creation/joining, two-way move sync, reconnect after refresh, custom mode toggle and every board tool, rating exclusion for custom games, resignation/checkmate/draw completion, leaderboard/profile history, Stockfish levels, and mobile touch layout.

## Known limitations

These points are intentional and should be addressed before treating KnightArena as a public competitive service:

1. **Server-side chess adjudication is incomplete.** `chess.js` checks legal moves in the client. The API checks authenticated room membership, turn ownership, basic payload shape, and admin-only custom actions, but it does not independently replay a standard move using a trusted server-side chess engine. A modified client could submit an impossible position. The rating RPC is atomic and the API requires the losing side to report a decisive result (and the other player to offer a draw), but this is not a substitute for server-side move verification.
2. **Online clocks and automatic draws are not authoritative.** Each client currently runs a local display from the selected time control. Clock state is not server-timestamped/synchronized and timeout outcomes are not rated. Chess-rule draws such as stalemate are displayed on the board, but only an agreed draw currently completes a multiplayer result in the database.
3. **Single-instance room fanout.** WebSocket room membership/broadcast is held in Go process memory. It works with one API instance; multiple instances require a shared pub/sub layer (for example, Redis) and sticky routing or a dedicated realtime service. Persisted FEN/history lets reconnecting clients recover the latest stored position after a restart.
4. **Presence is room-scoped.** The UI reports whether the other participant is connected to the current room; it is not a global online-player directory or matchmaking queue.
5. **Profile avatars.** Initials are rendered as the default avatar. The profile schema has an `avatar_url` field, but avatar upload/management is not implemented.
6. **Integration tests require deployed credentials.** This repository includes local unit/build checks but has not been connected to a real Supabase project or deployed services from this environment. Do not assume live registration, WebSocket, leaderboard, or deployment tests have passed until you run the checklist above.

## Security notes

- The frontend contains only the Supabase URL and publishable key. The secret key belongs only in Render's encrypted environment variables or a local untracked `api/.env` file.
- The Go API verifies Supabase access tokens with `/auth/v1/user` before protected operations.
- Admin authorization is re-checked by the server for every WebSocket custom/admin-mode command.
- `Subh308` is reserved in the database trigger and cannot be claimed through normal registration/profile editing.
- RLS is enabled on the application tables. Browser roles can read public profiles and update only safe profile columns. Game/challenge writes and rating updates are performed through the Go API's elevated key and protected database RPCs.
- Keep `ALLOWED_ORIGINS` exact; do not use `*` for a deployed app.

## License

The original KnightArena code in this repository is provided under the MIT License. Third-party dependencies retain their own licenses; see their package metadata and license files.
