# bbb-client-meet

A separate BigBlueButton 4.0 client: one large stage tile, a floating toolbar pill and a tabbed
side panel. It is built **only** on the client contract (`bbb-client-contract`) and runs behind
`bbb-client-adapter` on an **unmodified** server (Phase 1, Gate 1).

Stack: React 19 + TypeScript + Vite, `graphql-ws` for the GraphQL session and `livekit-client` for
media. The client has no BBB code and no Apollo dependency.

## Milestone 1: shell + audio + video

| Area | What it does | Contract |
| --- | --- | --- |
| Join | join link → adapter (`client=meet`) → `/meet/?sessionToken=…`; lobby with mic/camera check; `userCurrentSubscription` → `userJoinMeeting` → wait for `joined`; guest wait | transport/join.md, session.md §3.1 |
| Session | `graphql-transport-ws` with the session headers; reconnect with the same token + UUID, never after 4403; heartbeat (rtt-check + `userSetConnectionAlive`) | websocket.md, session.md §3.2–3.3 |
| Shell | stage (pinned › talking › camera › you) and filmstrip, participants panel, public chat, reactions, raise hand, timer, toasts, leave | schema, mutations catalogue |
| Audio | connect to the `primary` room from `user_current.livekitRooms`; publish the mic (track `<userId>\|<clientSessionUUID>\|audio\|<device>`); mute through `userSetMuted`, the track follows `voice.muted` | session.md §3.5 (media contract still to be written) |
| Video | publish the camera as track `<userId>_<clientSessionUUID>_<device>` + `cameraBroadcastStart(stream, contentType: camera)`; remote cameras matched to `user_camera.streamId` by track name | same |

## Build and run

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
