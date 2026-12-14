import { useEffect, useMemo, useState } from 'react';
import { MeetSession } from '../bbb/session';
import { sessionTokenFromUrl } from '../bbb/api';
import { useStore } from './useStore';
import { Lobby, type LobbyChoice } from './Lobby';
import { Meeting } from './Meeting';

export function App() {
  const token = useMemo(sessionTokenFromUrl, []);
  const [choice, setChoice] = useState<LobbyChoice | null>(null);
  if (!token) {
    return (
      <div className="center-card">
        <h1>Meet</h1>
        <p>Open this page from a meeting join link.</p>
      </div>
    );
  }
  if (!choice) return <Lobby onJoin={setChoice} />;
  return <InMeeting token={token} choice={choice} />;
}

function InMeeting({ token, choice }: { token: string; choice: LobbyChoice }) {
  const session = useMemo(() => new MeetSession(token), [token]);
  useEffect(() => {
    void session.start();
    const bye = () => session.dispose();
    window.addEventListener('pagehide', bye);
    return () => {
      window.removeEventListener('pagehide', bye);
      session.dispose();
    };
  }, [session]);
  const s = useStore(session);

  if (s.phase === 'joined') return <Meeting session={session} choice={choice} />;
  const message: Record<string, string> = {
    connecting: 'Connecting…',
    joining: 'Joining the meeting…',
    waiting: 'Waiting for the host to let you in…',
    ended: s.error ?? 'The meeting has ended.',
    left: 'You left the meeting.',
    error: s.error ?? 'Something went wrong.',
  };
  return (
    <div className="center-card">
      <div className={s.phase === 'connecting' || s.phase === 'joining' || s.phase === 'waiting' ? 'spinner' : ''} />
      <p>{message[s.phase]}</p>
    </div>
  );
}
