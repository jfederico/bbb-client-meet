# bbb-client-meet

A separate BigBlueButton 4.0 client: one large stage tile, a floating toolbar pill and a tabbed
side panel. It is built **only** on the client contract (`bbb-client-contract`) and runs behind
`bbb-client-adapter` on an **unmodified** server (Phase 1, Gate 1).

Stack: React 19 + TypeScript + Vite, `graphql-ws` for the GraphQL session and `livekit-client` for
media. The client has no BBB code and no Apollo dependency.

## Installation

### From the apt repository

Add the package repository and install:

```bash
# Add the signing key and repository
curl -fsSL https://jfederico.github.io/bbb-apt/key.asc \
  | sudo tee /etc/apt/keyrings/bbb-apt.asc > /dev/null

echo "deb [signed-by=/etc/apt/keyrings/bbb-apt.asc] https://jfederico.github.io/bbb-apt noble-40-clients main" \
  | sudo tee /etc/apt/sources.list.d/bbb-apt.list

# Install
sudo apt-get update
sudo apt-get install bbb-client-meet
```

The package installs:

| Path | What |
| --- | --- |
| `/var/www/bbb-client-meet/meet/` | Web root (assets and index.html) |
| `/etc/bigbluebutton/bbb-client-meet/config.json` | Configuration (conffile, symlinked into the web root) |
| `/etc/bigbluebutton/nginx/meet.nginx` | nginx location block for `/meet/` (conffile) |

After installation, Meet is served at `https://<hostname>/meet/` — the nginx include is picked
up by the main BigBlueButton site (`include /etc/bigbluebutton/nginx/*.nginx`), and the postinst
reloads nginx automatically.

### Server configuration

For the server to allow Meet as a client, add it to `allowedClientUrls` in
`/etc/bigbluebutton/bbb-web.properties`:

```properties
# On a server with the fork (loco branch): Meet is served directly
allowedClientUrls=html5=https://<hostname>/html5client/join,meet=https://<hostname>/meet/

# On a stock server with bbb-client-adapter: Meet is served through the adapter
allowedClientUrls=html5=https://<hostname>/html5client/join,meet=https://<hostname>:3443/meet/
```

Then restart bbb-web:

```bash
sudo bbb-conf --restart
```

To create a meeting that sends users to Meet instead of html5:

```
/bigbluebutton/api/create?...&meta_bbb-default-client-url=https://<hostname>/meet/
```

Or with the adapter:

```
/bigbluebutton/api/create?...&meta_bbb-default-client-url=https://<hostname>:3443/meet/
```

### Building from source

```bash
npm install
npm run build        # typecheck + Vite build → dist/
bash build/deb.sh    # → artifacts/bbb-client-meet_<version>_all.deb
```

## Milestone 1: shell + audio + video

| Area | What it does | Contract |
| --- | --- | --- |
| Join | join link → adapter (`client=meet`) → `/meet/?sessionToken=…`; lobby with mic/camera check; `userCurrentSubscription` → `userJoinMeeting` → wait for `joined`; guest wait | transport/join.md, session.md §3.1 |
| Session | `graphql-transport-ws` with the session headers; reconnect with the same token + UUID, never after 4403; heartbeat (rtt-check + `userSetConnectionAlive`) | websocket.md, session.md §3.2–3.3 |
| Shell | stage (pinned › talking › camera › you) and filmstrip, participants panel, public chat, reactions, raise hand, timer, toasts, leave | schema, mutations catalogue |
| Audio | connect to the `primary` room from `user_current.livekitRooms`; publish the mic (track `<userId>\|<clientSessionUUID>\|audio\|<device>`); mute through `userSetMuted`, the track follows `voice.muted` | session.md §3.5 (media contract still to be written) |
| Video | publish the camera as track `<userId>_<clientSessionUUID>_<device>` + `cameraBroadcastStart(stream, contentType: camera)`; remote cameras matched to `user_camera.streamId` by track name | same |

## Development

```bash
npm install
npm run build                     # typecheck + dist/
```

Serve `dist/` from the adapter, and let joins name the client:

```bash
ADAPTER_STATIC=/meet/=$HOME/xdev/bbb-client-meet/dist \
ADAPTER_CLIENTS='conformance=/html5client/?client=conformance,meet=/meet/' \
UPSTREAM_ORIGIN=https://<bbb-host> node ../bbb-client-adapter/dist/server.js
```

`dist/config.json` holds `{"mediaHost": "<bbb-host>"}` when the browser does not reach the
adapter on the BBB host name (for example through `localhost`). The LiveKit URL is then
`wss://<mediaHost>/livekit`, unless the meeting's settings name one
(`public.media.livekit.url`).

`node scripts/dev-join.mjs` creates a dev meeting through the adapter and prints join links for
this client and for html5. It reads `BBB_SECRET` from `~/.bbb-conformance.env` and never prints
it. html5 cannot run behind the adapter on a non-default port (it builds `http://<hostname>/…`
URLs without the port), so for side-by-side checks join html5 on the BBB host directly. It is
the same meeting.

## End-to-end tests

`tests/e2e/` runs Meet in headless Chromium (fake microphone and camera) against live servers, one
Playwright project per target. Each test creates its own meeting through the API and ends it.

| Test | Checks |
| --- | --- |
| joins with audio and camera | join, own user listed, `voice.joined`, camera broadcast |
| chat and raise hand between two Meet users | video plays both ways, public chat, raise hand seen by the other |
| chat both ways with html5 | html5 (on the server itself) and Meet in one meeting, chat in both directions |
| leaving, then reopening the page, says you left | leave; a reopened page of that session does not rejoin |
| an end through the API reaches Meet | `end` while joined |
| a meeting that expired before anyone joined says so | `meetingExpireIfNoUserJoinedInMinutes=1`, the lobby outlives the meeting (about 70 s) |

```bash
npm install
npx playwright install chromium   # once per machine
MEET_TARGETS='direct=https://<bbb-host>,adapter=https://<bbb-host>:3443' npm run test:e2e
```

A target is the origin Meet's joins go through: the server itself when it serves Meet at `/meet/`
(the loco branch: nginx, and `meet=/meet/` in bbb-web's `allowedClientUrls`), or
`bbb-client-adapter` in front of it (stock 4.0, with `ADAPTER_CLIENTS` naming `meet`). Without
`MEET_TARGETS` the one target is `BBB_URL`. `BBB_URL` and `BBB_SECRET` come from the environment
or `~/.bbb-conformance.env`; the secret is never printed. html5 always joins on `BBB_URL`.
`--grep-invert expired` skips the slow expiry test.

## Contract findings while building it

- `userSetRaiseHand`: `userId` is optional, but when the caller is a moderator or presenter the
  handler sets `body.userId = input.userId`. A moderator who omits it raises nobody's hand, and
  the mutation still returns `true`. The client always sends its own id.
- The catalogue's `userJoinMeeting` and `userSetConnectionAlive` signatures lack `clientIsMobile` /
  `serverRequestId`, which html5 sends and the server accepts.
- Media (LiveKit rooms, track naming, voice bridging) has no contract document yet. This client
  follows html5's behaviour.

## Not yet

Screen sharing, the presentation/whiteboard, breakouts, polls, private chat, captions, the
host's end-of-meeting summary, device switching during a call, i18n. `window.__meet` exposes the
session for debugging.

## License

bbb-client-meet is free software under the GNU Lesser General Public License, version 3
(LGPL-3.0-only), the license BigBlueButton itself uses. See [LICENSE](LICENSE).
