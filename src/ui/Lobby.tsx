import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

export interface LobbyChoice {
  mic: boolean;
  cam: boolean;
  micId?: string;
  camId?: string;
}

/** Combined mic + camera check before entering, with device pickers. */
export function Lobby({ onJoin }: { onJoin: (c: LobbyChoice) => void }) {
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState<string>();
  const [camId, setCamId] = useState<string>();
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState<string>();
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let raf = 0;
    let ctx: AudioContext | undefined;
    (async () => {
      if (!mic && !cam) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: mic ? (micId ? { deviceId: { exact: micId } } : true) : false,
          video: cam ? (camId ? { deviceId: { exact: camId } } : true) : false,
        });
        setErr(undefined);
        setDevices(await navigator.mediaDevices.enumerateDevices());
        if (videoRef.current) videoRef.current.srcObject = cam ? stream : null;
        if (mic && stream.getAudioTracks().length) {
          ctx = new AudioContext();
          const an = ctx.createAnalyser();
          an.fftSize = 256;
          ctx.createMediaStreamSource(stream).connect(an);
          const buf = new Uint8Array(an.frequencyBinCount);
          const tick = () => {
            an.getByteFrequencyData(buf);
            setLevel(Math.min(1, buf.reduce((a, b) => a + b, 0) / buf.length / 60));
            raf = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch (e) {
        setErr(`Could not open your devices: ${(e as Error).message}`);
      }
    })();
    return () => {
      cancelAnimationFrame(raf);
      void ctx?.close();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [mic, cam, micId, camId]);

  const mics = devices.filter((d) => d.kind === 'audioinput');
  const cams = devices.filter((d) => d.kind === 'videoinput');

  return (
    <div className="lobby">
      <div className="lobby-preview">
        {cam ? <video ref={videoRef} autoPlay playsInline muted /> : <div className="cam-off">Camera is off</div>}
        <div className="lobby-toggles">
          <button className={`round ${mic ? '' : 'off'}`} onClick={() => setMic(!mic)} title="Microphone">
            <Icon name={mic ? 'mic' : 'mic-off'} />
          </button>
          <button className={`round ${cam ? '' : 'off'}`} onClick={() => setCam(!cam)} title="Camera">
            <Icon name={cam ? 'cam' : 'cam-off'} />
          </button>
        </div>
        {mic && (
          <div className="level">
            <div style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        )}
      </div>
      <div className="lobby-side">
        <h1>Ready to join?</h1>
        <p className="muted">Check your microphone and camera.</p>
        {err && <p className="error">{err}</p>}
        <label>
          Microphone
          <select value={micId ?? ''} onChange={(e) => setMicId(e.target.value || undefined)} disabled={!mic}>
            <option value="">Default</option>
            {mics.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || 'Microphone'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Camera
          <select value={camId ?? ''} onChange={(e) => setCamId(e.target.value || undefined)} disabled={!cam}>
            <option value="">Default</option>
            {cams.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || 'Camera'}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" onClick={() => onJoin({ mic, cam, micId, camId })}>
          Join now
        </button>
      </div>
    </div>
  );
}
