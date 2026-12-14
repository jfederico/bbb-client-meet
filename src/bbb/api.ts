/**
 * HTTP side of the contract (transport/join.md, session.md). The client is served by the
 * adapter, so every call is same-origin: the session cookie from the join redirect travels
 * with it, as transport/join.md §1.2 requires.
 */
export interface Endpoints {
  graphqlWebsocketUrl: string;
  graphqlApiUrl: string;
}

/** transport/join.md §1.3: bbb-web answers JSON only with Content-Type: application/json. */
export async function discoverEndpoints(): Promise<Endpoints> {
  const res = await fetch('/bigbluebutton/api', { headers: { 'Content-Type': 'application/json' } });
  const body = (await res.json()) as { response?: Partial<Endpoints> };
  const r = body.response ?? {};
  if (!r.graphqlWebsocketUrl) throw new Error('the server did not advertise graphqlWebsocketUrl');
  return {
    graphqlWebsocketUrl: r.graphqlWebsocketUrl.replace(/^http/, 'ws'),
    graphqlApiUrl: r.graphqlApiUrl ?? `${window.location.origin}/api/rest`,
  };
}

/** transport/session.md §3.2, step 1: nginx answers with X-Request-Id; the round trip is the RTT. */
export async function rttCheck(clientSessionUUID: string, userId: string, meetingId: string) {
  const started = performance.now();
  const q = new URLSearchParams({ session: clientSessionUUID, user: userId, meeting: meetingId });
  const res = await fetch(`/bigbluebutton/rtt-check?${q}`, { cache: 'no-store' });
  const rtt = performance.now() - started;
  const requestId = res.headers.get('x-request-id');
  if (!requestId) throw new Error('rtt-check returned no X-Request-Id');
  return { requestId, rtt };
}

/** STUN/TURN servers for media, as html5 reads them (bbb-web /api/stuns). */
export async function fetchIceServers(sessionToken: string): Promise<RTCIceServer[]> {
  try {
    const res = await fetch(`/bigbluebutton/api/stuns?sessionToken=${encodeURIComponent(sessionToken)}`);
    if (!res.ok) return [];
    const j = (await res.json()) as {
      stunServers?: Array<{ url: string }>;
      turnServers?: Array<{ url: string; username: string; password: string }>;
    };
    return [
      ...(j.stunServers ?? []).map((s) => ({ urls: s.url })),
      ...(j.turnServers ?? []).map((t) => ({ urls: t.url, username: t.username, credential: t.password })),
    ];
  } catch {
    return [];
  }
}

/** The session token the join redirect put in the URL (transport/join.md §1.1). */
export function sessionTokenFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get('sessionToken');
}

/** One UUID per token, kept across reloads so a reconnect is the same client session (§3.3). */
export function clientSessionUUIDFor(token: string): string {
  const key = `meet:csu:${token}`;
  let v = sessionStorage.getItem(key);
  if (!v) {
    v = crypto.randomUUID();
    sessionStorage.setItem(key, v);
  }
  return v;
}
