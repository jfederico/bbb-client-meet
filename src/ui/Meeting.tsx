import { useEffect, useMemo, useRef, useState } from 'react';
import type { MeetSession } from '../bbb/session';
import type { UserRow } from '../bbb/operations';
import { MediaController, liveKitUrl } from '../media/media';
import { useStore } from './useStore';
import { Icon } from './Icon';
import type { LobbyChoice } from './Lobby';

type Panel = 'people' | 'chat' | null;
interface Toast {
  id: number;
  text: string;
}

const REACTIONS = ['👍', '👏', '😂', '😮', '❤️', '🎉'];

export function Meeting({ session, choice }: { session: MeetSession; choice: LobbyChoice }) {
  const s = useStore(session);
  const me = s.me!;
  const media = useMemo(() => new MediaController(me.userId, session.clientSessionUUID, session.sessionToken), [me.userId, session]);
  const m = useStore(media);
  const [panel, setPanel] = useState<Panel>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [welcome, setWelcome] = useState(true);
  const [reacting, setReacting] = useState(false);
  const [pinned, setPinned] = useState<string | null>(null);
  const [seenChat, setSeenChat] = useState(0);

  const toast = (text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  };

  // ---- media: connect to the primary LiveKit room once the server hands us a membership.
  const primary = me.livekitRooms?.find((r) => r.purpose === 'primary' && r.token);
  const started = useRef(false);
  useEffect(() => {
    if (!primary?.token || started.current) return;
    started.current = true;
    (async () => {
      const cfg = await fetch(`${import.meta.env.BASE_URL}config.json`)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
      try {
        await media.connect(liveKitUrl(s.settings, (cfg as { mediaHost?: string }).mediaHost ?? undefined), primary.token!);
        if (choice.mic) await media.startMic(choice.micId).catch((e) => toast(`Microphone: ${(e as Error).message}`));
        if (choice.cam) await toggleCam(true);
      } catch (e) {
        toast(`Could not connect audio and video: ${(e as Error).message}`);
      }
    })();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primary?.token]);

  useEffect(() => () => void media.disconnect(), [media]);

  // The server owns mute; the published track follows it.
  const serverMuted = me.voice?.muted ?? null;
  useEffect(() => {
    if (serverMuted !== null) void media.applyMuted(serverMuted);
  }, [serverMuted, media]);

  // ---- device toasts
  useEffect(() => {
    const onChange = () => toast('Your audio or video devices changed.');
    navigator.mediaDevices?.addEventListener('devicechange', onChange);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', onChange);
  }, []);
  useEffect(() => {
    if (m.error) toast(m.error);
  }, [m.error]);

  async function toggleMic() {
    try {
      await media.resumeAudio();
      if (!m.micOn && serverMuted !== false) {
        await media.startMic(choice.micId);
        await session.setMuted(false);
      } else {
        await session.setMuted(!(serverMuted ?? false));
      }
    } catch (e) {
      toast(`Microphone: ${(e as Error).message}`);
    }
  }

  async function toggleCam(on = !m.camStream) {
    try {
      if (on) {
        const stream = await media.startCamera(choice.camId);
        const r = await session.cameraStart(stream);
        if (r.errors?.length) toast(`Camera: ${r.errors[0]!.message}`);
      } else {
        const stream = await media.stopCamera();
        if (stream) await session.cameraStop(stream);
      }
    } catch (e) {
      toast(`Camera: ${(e as Error).message}`);
    }
  }

  async function leave() {
    const stream = await media.stopCamera();
    if (stream) await session.cameraStop(stream);
    await media.disconnect();
    await session.leave();
  }

  // ---- stage: one large tile (pinned, else whoever talks, else a camera, else me) + a filmstrip
  const people = s.users.filter((u) => !u.bot);
  const camByUser = new Map(s.cameras.map((c) => [c.userId, c.streamId]));
  const trackFor = (userId: string) => {
    if (userId === me.userId) return m.localVideo;
    const stream = camByUser.get(userId);
    return stream ? m.remoteVideo.get(stream) : undefined;
  };
  const talking = people.find((u) => u.voice?.talking && u.userId !== me.userId);
  const withCam = people.find((u) => u.userId !== me.userId && trackFor(u.userId));
  const mainId = pinned ?? talking?.userId ?? withCam?.userId ?? me.userId;
  const main = people.find((u) => u.userId === mainId) ?? people.find((u) => u.userId === me.userId);
  const others = people.filter((u) => u.userId !== main?.userId);
  const unread = Math.max(0, s.chat.length - seenChat);
  useEffect(() => {
    if (panel === 'chat') setSeenChat(s.chat.length);
  }, [panel, s.chat.length]);

  return (
    <div className="meeting">
      <div className="stage" onClick={() => void media.resumeAudio()}>
        {main && <Tile user={main} track={trackFor(main.userId)} big isMe={main.userId === me.userId} onPin={setPinned} pinned={pinned === main.userId} />}
        {others.length > 0 && (
          <div className="filmstrip">
            {others.map((u) => (
              <Tile key={u.userId} user={u} track={trackFor(u.userId)} isMe={u.userId === me.userId} onPin={setPinned} pinned={false} />
            ))}
          </div>
        )}
        <div className="meeting-title">
          {s.meeting?.name} {!s.connected && <span className="badge warn">Reconnecting…</span>}
        </div>
      </div>

      {panel && (
        <aside className="side-panel">
          <div className="tabs">
            <button className={panel === 'people' ? 'active' : ''} onClick={() => setPanel('people')}>
              Participants ({people.length})
            </button>
            <button className={panel === 'chat' ? 'active' : ''} onClick={() => setPanel('chat')}>
              Chat
            </button>
            <button className="icon" onClick={() => setPanel(null)} title="Close">
              <Icon name="close" />
            </button>
          </div>
          {panel === 'people' ? <People users={people} meId={me.userId} /> : <Chat session={session} />}
        </aside>
      )}

      <div className="toolbar">
        <Timer since={s.meeting?.createdTime ?? null} />
        <span className="sep" />
        <button className={`round ${serverMuted === false && m.micOn ? '' : 'off'}`} onClick={toggleMic} title="Microphone">
          <Icon name={serverMuted === false && m.micOn ? 'mic' : 'mic-off'} />
        </button>
        <button className={`round ${m.camStream ? '' : 'off'}`} onClick={() => void toggleCam()} title="Camera" disabled={!m.connected}>
          <Icon name={m.camStream ? 'cam' : 'cam-off'} />
        </button>
        <span className="sep" />
        <button className={`round ${panel === 'people' ? 'on' : ''}`} onClick={() => setPanel(panel === 'people' ? null : 'people')} title="Participants">
          <Icon name="people" />
          <span className="count">{people.length}</span>
        </button>
        <button className={`round ${panel === 'chat' ? 'on' : ''}`} onClick={() => setPanel(panel === 'chat' ? null : 'chat')} title="Chat">
          <Icon name="chat" />
          {unread > 0 && panel !== 'chat' && <span className="count dot">{unread}</span>}
        </button>
        <div className="popover-anchor">
          <button className="round" onClick={() => setReacting(!reacting)} title="Reactions">
            <Icon name="smile" />
          </button>
          {reacting && (
            <div className="popover">
              {REACTIONS.map((e) => (
                <button
                  key={e}
                  onClick={() => {
                    void session.react(e);
                    setReacting(false);
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className={`round ${me.raiseHand ? 'on' : ''}`} onClick={() => void session.setRaiseHand(!me.raiseHand)} title="Raise hand">
          <Icon name="hand" />
        </button>
        <span className="sep" />
        <button className="leave" onClick={() => void leave()} title="Leave">
          <Icon name="phone" /> Leave
        </button>
      </div>

      {welcome && (
        <div className="welcome">
          <h2>You're in {s.meeting?.name ?? 'the meeting'}</h2>
          <p>You joined as {me.name}{me.isModerator ? ' (host)' : ''}.</p>
          <button className="primary" onClick={() => { setWelcome(false); void media.resumeAudio(); }}>
            Got it
          </button>
        </div>
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function Tile(props: { user: UserRow; track?: MediaStreamTrack; big?: boolean; isMe: boolean; pinned: boolean; onPin: (id: string | null) => void }) {
  const { user, track, big, isMe, pinned, onPin } = props;
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = track ? new MediaStream([track]) : null;
  }, [track]);
  const talking = user.voice?.talking;
  return (
    <div className={`tile ${big ? 'big' : ''} ${talking ? 'talking' : ''}`} onDoubleClick={() => onPin(pinned ? null : user.userId)}>
      {track ? (
        <video ref={ref} autoPlay playsInline muted className={isMe ? 'mirror' : ''} />
      ) : (
        <div className="avatar" style={{ background: user.color ?? '#555' }}>
          {(user.name ?? '?').slice(0, 1).toUpperCase()}
        </div>
      )}
      <div className="tile-name">
        {user.voice?.joined && <Icon name={user.voice.muted ? 'mic-off' : 'mic'} size={14} />}
        {user.name}
        {isMe ? ' (you)' : ''}
        {user.raiseHand ? ' ✋' : ''}
        {user.reactionEmoji && user.reactionEmoji !== 'none' ? ` ${user.reactionEmoji}` : ''}
      </div>
    </div>
  );
}

function People({ users, meId }: { users: UserRow[]; meId: string }) {
  const sorted = [...users].sort((a, b) =>
    Number(!!b.raiseHand) - Number(!!a.raiseHand) || Number(b.isModerator) - Number(a.isModerator) || (a.name ?? '').localeCompare(b.name ?? ''),
  );
  return (
    <ul className="people">
      {sorted.map((u) => (
        <li key={u.userId}>
          <span className="avatar sm" style={{ background: u.color ?? '#555' }}>
            {(u.name ?? '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="grow">
            {u.name}
            {u.userId === meId ? ' (you)' : ''}
            {u.isModerator && <span className="badge">Host</span>}
          </span>
          {u.raiseHand && <span title="Hand raised">✋</span>}
          {u.voice?.joined ? <Icon name={u.voice.muted ? 'mic-off' : 'mic'} size={16} /> : <span className="muted small">no audio</span>}
        </li>
      ))}
    </ul>
  );
}

function Chat({ session }: { session: MeetSession }) {
  const s = useStore(session);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView, and React would
    // take a returned value for the effect's cleanup function.
    end.current?.scrollIntoView({ block: 'end' });
  }, [s.chat.length]);
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    const r = await session.sendChat(t);
    if (r.errors?.length) setText(t);
  };
  return (
    <div className="chat">
      <div className="messages">
        {s.chat
          .filter((c) => c.messageType === 'default' || !c.messageType)
          .map((c) => (
            <div key={c.messageId} className={`msg ${c.senderId === s.me?.userId ? 'mine' : ''}`}>
              <div className="from">{c.senderName}</div>
              <div className="body">{c.message}</div>
            </div>
          ))}
        <div ref={end} />
      </div>
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message everyone" />
        <button className="icon" type="submit" title="Send">
          <Icon name="send" />
        </button>
      </form>
    </div>
  );
}

function Timer({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  if (!since) return <span className="timer">--:--</span>;
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(sec / 3600);
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return <span className="timer">{h ? `${h}:` : ''}{mm}:{ss}</span>;
}
