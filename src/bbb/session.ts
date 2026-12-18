import { connectGql, type GqlConnection } from './gql';
import { clientSessionUUIDFor, discoverEndpoints, rttCheck } from './api';
import * as Op from './operations';

/**
 * One meeting session, following the contract's lifecycle (transport/session.md):
 * subscribe user_current → userJoinMeeting → wait for joined → heartbeat → leave.
 * State is a plain snapshot the UI reads through subscribe().
 */
export type Phase = 'connecting' | 'waiting' | 'joining' | 'joined' | 'ended' | 'left' | 'error';

export interface SessionState {
  phase: Phase;
  error?: string;
  me?: Op.CurrentUser;
  meeting?: Op.MeetingRow;
  users: Op.UserRow[];
  cameras: Op.CameraRow[];
  chat: Op.ChatRow[];
  settings?: Record<string, unknown>;
  connected: boolean;
}

export const CLIENT_TYPE = 'HTML5'; // the server's known client types; the client name travels in the join URL

/** What to tell the user when the meeting is over; the reason codes are akka-apps' MeetingEndReason. */
export function endedMessage(reasonCode: string | null | undefined): string {
  switch (reasonCode) {
    case 'ENDED_WHEN_NOT_JOINED':
      return 'The meeting has ended: nobody joined it in time.';
    case 'ENDED_AFTER_EXCEEDING_DURATION':
    case 'ENDED_EXCEEDING_DURATION':
      return 'The meeting has ended: it reached its time limit.';
    case 'ENDED_DUE_TO_NO_MODERATOR':
      return 'The meeting has ended: no moderator was present.';
    case 'ENDED_DUE_TO_SERVICE_INTERRUPTION':
      return 'The meeting has ended because of a server interruption.';
    default:
      return 'The meeting has ended.';
  }
}

export class MeetSession {
  readonly sessionToken: string;
  readonly clientSessionUUID: string;
  private gql?: GqlConnection;
  private unsubs: Array<() => void> = [];
  private heartbeat?: number;
  private joinSent = false;
  private subscribed = false;
  private leftTimer?: number;
  private listeners = new Set<() => void>();
  state: SessionState = { phase: 'connecting', users: [], cameras: [], chat: [], connected: false };

  constructor(sessionToken: string) {
    this.sessionToken = sessionToken;
    this.clientSessionUUID = clientSessionUUIDFor(sessionToken);
    (globalThis as { __meet?: MeetSession }).__meet = this; // debugging aid: inspect state from the console
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  async start(): Promise<void> {
    try {
      const ep = await discoverEndpoints();
      this.gql = connectGql({
        url: ep.graphqlWebsocketUrl,
        sessionToken: this.sessionToken,
        clientSessionUUID: this.clientSessionUUID,
        clientType: CLIENT_TYPE,
        onConnected: () => this.set({ connected: true }),
        onClosed: (code, reason) => {
          this.set({ connected: false });
          if (code === 4403) this.set({ phase: 'error', error: reason || 'The server refused this session.' });
        },
      });
      this.unsubs.push(
        this.gql.subscribe<{ user_current: Op.CurrentUser[] }>(Op.USER_CURRENT, 'userCurrentSubscription', (d) =>
          this.onMe(d.user_current[0]),
        ),
      );
    } catch (e) {
      this.set({ phase: 'error', error: (e as Error).message });
    }
  }

  private onMe(me: Op.CurrentUser | undefined) {
    if (!me) return;
    this.set({ me });
    if (me.ejected) return this.set({ phase: 'ended', error: me.ejectReason ?? 'You were removed from the meeting.' });
    if (me.loggedOut && this.state.phase === 'joined') return this.onLoggedOut();
    // Not joined from this page yet, and the session is over: joining would get no answer (§3.4).
    // Either the meeting ended, possibly before anyone joined, or this session already left it
    // (then joined stays true next to loggedOut, so a reopened page must not take it as joined).
    if (this.state.phase !== 'joined') {
      if (me.meeting?.ended) return this.end(endedMessage(me.meeting.endedReasonCode));
      if (me.loggedOut) return this.set({ phase: 'left' });
    }
    if (me.joinErrorCode) return this.set({ phase: 'error', error: me.joinErrorMessage ?? me.joinErrorCode });
    // §1.5: a guest waits until allowed; never join before that.
    if (me.guestStatus && me.guestStatus !== 'ALLOW') return this.set({ phase: 'waiting' });
    // §3.4: a reconnection after the server's disconnect window finds the user removed (joined is
    // false, not logged out): the session is still valid, so join again, as at the start.
    if (me.joined === false && this.state.phase === 'joined') {
      console.info('[meet] removed from the meeting while away; joining again');
      window.clearInterval(this.heartbeat);
      this.joinSent = false;
    }
    if (!me.joined && me.authToken && !this.joinSent) {
      this.joinSent = true;
      this.set({ phase: 'joining' });
      void this.gql!.request(Op.JOIN, 'MeetUserJoin', {
        authToken: me.authToken,
        clientType: CLIENT_TYPE,
        clientIsMobile: false,
      }).then((r) => {
        if (r.errors?.length) this.set({ phase: 'error', error: r.errors[0]!.message });
      });
    }
    if (me.joined && this.state.phase !== 'joined' && this.state.phase !== 'ended') this.onJoined();
  }

  /**
   * Logged out while in the meeting. When the meeting ended too (an end, or an akka-apps restart,
   * §3.6), its ended flag arrives on the meeting subscription, possibly just after this: wait briefly
   * for it, so the user is told the meeting ended rather than that they left.
   */
  private onLoggedOut() {
    const ended = this.state.meeting?.ended ? this.state.meeting : this.state.me?.meeting?.ended ? this.state.me.meeting : undefined;
    if (ended) return this.end(endedMessage(ended.endedReasonCode));
    if (this.leftTimer !== undefined) return;
    this.leftTimer = window.setTimeout(() => {
      if (this.state.phase === 'joined') {
        window.clearInterval(this.heartbeat);
        this.set({ phase: 'left' });
      }
    }, 3000);
  }

  private onJoined() {
    this.set({ phase: 'joined' });
    this.startHeartbeat();
    if (this.subscribed) return; // joined again after being removed: the subscriptions are still running
    this.subscribed = true;
    const g = this.gql!;
    this.unsubs.push(
      g.subscribe<{ meeting: Op.MeetingRow[] }>(Op.MEETING, 'MeetMeeting', (d) => {
        const meeting = d.meeting[0];
        this.set({ meeting });
        // §3.4: the end arrives as data, the socket stays open.
        if (meeting?.ended) this.end(endedMessage(meeting.endedReasonCode));
      }),
      g.subscribe<{ user: Op.UserRow[] }>(Op.USERS, 'MeetUsers', (d) =>
        this.set({ users: d.user.filter((u) => u.currentlyInMeeting !== false && !u.loggedOut) }),
      ),
      g.subscribe<{ user_camera: Op.CameraRow[] }>(Op.CAMERAS, 'MeetCameras', (d) =>
        this.set({ cameras: d.user_camera.filter((c) => (c.contentType ?? 'camera') === 'camera') }),
      ),
      g.subscribe<{ chat_message_public: Op.ChatRow[] }>(Op.CHAT, 'MeetChat', (d) =>
        this.set({ chat: d.chat_message_public }),
      ),
    );
    void g
      .request<{ meeting_clientSettings: Array<{ clientSettingsJson: Record<string, unknown> }> }>(
        Op.CLIENT_SETTINGS,
        'MeetClientSettings',
      )
      .then((r) => this.set({ settings: r.data?.meeting_clientSettings?.[0]?.clientSettingsJson }));
  }

  /** transport/session.md §3.2: every public.stats.interval (10 s by default). */
  private startHeartbeat() {
    const beat = async () => {
      const me = this.state.me;
      const meetingId = this.state.meeting?.meetingId;
      if (!me || !meetingId || !this.gql) return;
      try {
        const { requestId, rtt } = await rttCheck(this.clientSessionUUID, me.userId, meetingId);
        await this.gql.request(Op.ALIVE, 'MeetAlive', {
          serverRequestId: requestId,
          clientSessionUUID: this.clientSessionUUID,
          networkRttInMs: rtt,
        });
      } catch (e) {
        console.warn('[meet] heartbeat', e);
      }
    };
    const stats = (this.state.settings?.public as { stats?: { interval?: number } } | undefined)?.stats;
    const interval = stats?.interval ?? 10000;
    window.clearInterval(this.heartbeat);
    window.setTimeout(beat, 1500);
    this.heartbeat = window.setInterval(beat, interval);
  }

  private end(message: string) {
    window.clearInterval(this.heartbeat);
    window.clearTimeout(this.leftTimer);
    this.set({ phase: 'ended', error: message });
  }

  // ---- actions -------------------------------------------------------------

  request = (query: string, name: string, vars?: Record<string, unknown>) =>
    this.gql ? this.gql.request(query, name, vars) : Promise.resolve({ errors: [{ message: 'not connected' }] });

  sendChat = (text: string) =>
    this.request(Op.SEND_CHAT, 'MeetSendChat', { chatId: Op.PUBLIC_CHAT_ID, chatMessageInMarkdownFormat: text });

  setRaiseHand = (raiseHand: boolean) =>
    this.request(Op.SET_RAISE_HAND, 'MeetRaiseHand', { userId: this.state.me?.userId, raiseHand });

  react = (reactionEmoji: string) => this.request(Op.SET_REACTION, 'MeetReaction', { reactionEmoji });

  setMuted = (muted: boolean) =>
    this.request(Op.SET_MUTED, 'MeetSetMuted', { userId: this.state.me?.userId, muted });

  setTalking = (talking: boolean) => this.request(Op.SET_TALKING, 'MeetSetTalking', { talking });

  cameraStart = (stream: string) => this.request(Op.CAMERA_START, 'MeetCameraStart', { stream, contentType: 'camera' });

  cameraStop = (stream: string) => this.request(Op.CAMERA_STOP, 'MeetCameraStop', { stream });

  async leave() {
    window.clearInterval(this.heartbeat);
    await this.request(Op.LEAVE, 'MeetUserLeave');
    this.set({ phase: 'left' });
    this.dispose();
  }

  dispose() {
    window.clearInterval(this.heartbeat);
    window.clearTimeout(this.leftTimer);
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    this.gql?.close();
  }
}
