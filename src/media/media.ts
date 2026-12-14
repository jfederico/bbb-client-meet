import {
  Room,
  RoomEvent,
  Track,
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
  type RemoteTrack,
  type RemoteTrackPublication,
  type RemoteParticipant,
} from 'livekit-client';
import { fetchIceServers } from '../bbb/api';

/**
 * Media through LiveKit, as BBB 4.0 does it (no contract document yet; see transport/session.md §3.5):
 *
 * - The server hands each user a room membership on user_current.livekitRooms
 *   ({roomName, purpose, token}). The client connects to the `primary` one.
 * - Audio: publish the microphone in that room (source Microphone, track name
 *   `<userId>|<clientSessionUUID>|audio|<deviceId>`); bbb-webrtc-sfu puts the participant in the
 *   voice conference. Mute is the userSetMuted mutation; the published track follows voice.muted.
 * - Camera: publish a video track (source Camera) named with the stream id
 *   `<userId>_<clientSessionUUID>_<deviceId>`, then announce it with cameraBroadcastStart.
 *   Remote cameras are matched to user_camera.streamId by track name.
 */
export interface MediaState {
  connected: boolean;
  micOn: boolean;
  camStream?: string;
  localVideo?: MediaStreamTrack;
  remoteVideo: Map<string, MediaStreamTrack>; // streamId -> track
  speaking: Set<string>; // participant identities
  error?: string;
}

export class MediaController {
  private room?: Room;
  private mic?: LocalAudioTrack;
  private cam?: LocalVideoTrack;
  private audioEls = new Map<string, HTMLMediaElement>();
  private listeners = new Set<() => void>();
  state: MediaState = { connected: false, micOn: false, remoteVideo: new Map(), speaking: new Set() };

  constructor(
    private readonly userId: string,
    private readonly clientSessionUUID: string,
    private readonly sessionToken: string,
  ) {}

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<MediaState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  async connect(url: string, token: string): Promise<void> {
    if (this.room) return;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    room
      .on(RoomEvent.TrackSubscribed, (track, pub, p) => this.onTrack(track, pub, p))
      .on(RoomEvent.TrackUnsubscribed, (track, pub) => this.onTrackGone(track, pub))
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) =>
        this.set({ speaking: new Set(speakers.map((s) => s.identity)) }),
      )
      .on(RoomEvent.Disconnected, () => this.set({ connected: false }));
    const iceServers = await fetchIceServers(this.sessionToken);
    try {
      await room.connect(url, token, {
        autoSubscribe: true,
        rtcConfig: iceServers.length ? { iceServers } : undefined,
      });
      this.set({ connected: true, error: undefined });
      room.remoteParticipants.forEach((p) =>
        p.trackPublications.forEach((pub) => pub.track && this.onTrack(pub.track, pub, p)),
      );
    } catch (e) {
      this.room = undefined;
      this.set({ error: `media: ${(e as Error).message}` });
      throw e;
    }
  }

  private onTrack(track: RemoteTrack, pub: RemoteTrackPublication, p: RemoteParticipant) {
    if (track.kind === Track.Kind.Audio) {
      const el = track.attach();
      el.dataset.participant = p.identity;
      document.body.appendChild(el);
      this.audioEls.set(pub.trackSid, el);
      return;
    }
    if (track.source === Track.Source.Camera && pub.trackName) {
      const remoteVideo = new Map(this.state.remoteVideo);
      remoteVideo.set(pub.trackName, track.mediaStreamTrack);
      this.set({ remoteVideo });
    }
  }

  private onTrackGone(track: RemoteTrack, pub: RemoteTrackPublication) {
    track.detach().forEach((el) => el.remove());
    this.audioEls.delete(pub.trackSid);
    if (pub.trackName && this.state.remoteVideo.has(pub.trackName)) {
      const remoteVideo = new Map(this.state.remoteVideo);
      remoteVideo.delete(pub.trackName);
      this.set({ remoteVideo });
    }
  }

  /** Browsers block autoplay until a user gesture; call from a click. */
  async resumeAudio() {
    await this.room?.startAudio();
  }

  /** Publish the microphone; `enabled` mirrors the server's voice.muted. */
  async startMic(deviceId?: string): Promise<void> {
    if (!this.room || this.mic) return;
    this.mic = await createLocalAudioTrack({ deviceId, echoCancellation: true, noiseSuppression: true });
    await this.room.localParticipant.publishTrack(this.mic, {
      source: Track.Source.Microphone,
      name: `${this.userId}|${this.clientSessionUUID}|audio|${deviceId || 'default'}`,
    });
    this.set({ micOn: true });
  }

  /** Follow the server's mute state (BBB owns it; the track only mirrors it). */
  async applyMuted(muted: boolean) {
    if (!this.mic) return;
    if (muted && !this.mic.isMuted) await this.mic.mute();
    if (!muted && this.mic.isMuted) await this.mic.unmute();
    this.set({ micOn: !muted });
  }

  async stopMic() {
    if (!this.mic || !this.room) return;
    await this.room.localParticipant.unpublishTrack(this.mic, true);
    this.mic = undefined;
    this.set({ micOn: false });
  }

  /** Publish a camera and return its stream id, for cameraBroadcastStart. */
  async startCamera(deviceId?: string): Promise<string> {
    if (!this.room) throw new Error('media is not connected');
    if (this.cam && this.state.camStream) return this.state.camStream;
    this.cam = await createLocalVideoTrack({ deviceId, resolution: { width: 1280, height: 720, frameRate: 24 } });
    const devId = this.cam.mediaStreamTrack.getSettings().deviceId || deviceId || 'default';
    const stream = `${this.userId}_${this.clientSessionUUID}_${devId}`;
    await this.room.localParticipant.publishTrack(this.cam, { source: Track.Source.Camera, name: stream });
    this.set({ camStream: stream, localVideo: this.cam.mediaStreamTrack });
    return stream;
  }

  async stopCamera(): Promise<string | undefined> {
    const stream = this.state.camStream;
    if (this.cam && this.room) await this.room.localParticipant.unpublishTrack(this.cam, true);
    this.cam = undefined;
    this.set({ camStream: undefined, localVideo: undefined });
    return stream;
  }

  identityOf(userId: string): boolean {
    return [...this.state.speaking].some((id) => id === userId || id.startsWith(`${userId}`));
  }

  async disconnect() {
    await this.room?.disconnect();
    this.audioEls.forEach((el) => el.remove());
    this.audioEls.clear();
    this.room = undefined;
  }
}

/** settings → `wss://<host>/livekit`, as html5 resolves it (primary-room/component.tsx). */
export function liveKitUrl(settings: Record<string, unknown> | undefined, fallbackHost?: string): string {
  const pub = settings?.public as { media?: { livekit?: { url?: string } } } | undefined;
  const configured = pub?.media?.livekit?.url;
  if (configured) return configured;
  return `wss://${fallbackHost || window.location.hostname}/livekit`;
}
