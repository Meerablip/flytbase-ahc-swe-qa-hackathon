import { useEffect, useRef, useState } from 'react';
import { freshness, type Freshness } from '@cockpit/protocol';
import { playWhep, type WhepState } from '../../components/whep';
import { bug } from '../bugs';
import { ago } from '../format';
import { captureFrame } from '../media';
import { FreshnessChip } from './FreshnessChip';

interface Props {
  /** Null when the drone has no stream. */
  url: string | null;
  token: string;
  /** Whether this viewer is connected to the incident at all. */
  online: boolean;
  /** Offers to share the frame on screen, with how current it was. */
  onShare?: (frame: string, state: Freshness, capturedAt: number) => void;
}

/** The video-stuck bug holds on to the first drone stream it ever opened. */
let firstDrone: string | null = null;
function sourceFor(url: string | null): string | null {
  if (!bug('video-stuck')) return (firstDrone = null), url;
  if (!url || !/\/drone-\d+\/whep/.test(url)) return url;
  return (firstDrone ??= url);
}

/**
 * Live view of one drone. It is called live only while new frames are being
 * decoded. Give it a `key` of the url so another drone's picture never lingers.
 */
export function VideoView({ url, token, online, onShare }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastFrame = useRef<number>();
  const [player, setPlayer] = useState<WhepState>('connecting');
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    if (!url || !el) return;
    lastFrame.current = undefined;
    return playWhep(sourceFor(url)!, el, setPlayer, { token, onFrame: () => (lastFrame.current = Date.now()) });
  }, [url, token]);

  const at = lastFrame.current;
  let state: Freshness = 'unavailable';
  if (url && at !== undefined) state = freshness('video', { now, sentAt: at, receivedAt: at, connected: true });
  if (url && !online && state !== 'live' && state !== 'delayed') state = 'disconnected';
  const age = at === undefined ? undefined : now - at;
  const old = state === 'stale' || state === 'disconnected';

  return (
    <div className={`live-view ${old ? 'old' : ''}`}>
      <div className="live-view-head">
        <span>Live view</span>
        <FreshnessChip state={state} age={age} testid="video-freshness" />
      </div>
      <div className="live-view-frame">
        {url ? <video ref={videoRef} data-testid="video-player" data-state={player} autoPlay muted playsInline /> : <p>No video from this drone</p>}
        {url && at === undefined && <p>{online ? 'Connecting to video…' : 'No picture: you are disconnected'}</p>}
        {old && at !== undefined && <p className="old-picture">OLD PICTURE · last frame {ago(age ?? 0)} ago</p>}
      </div>
      {onShare && url && (
        <button
          type="button"
          className="btn-secondary share-view"
          disabled={at === undefined}
          onClick={() => {
            const frame = videoRef.current && captureFrame(videoRef.current);
            if (frame) onShare(frame, state, at!);
          }}
          data-testid="share-view"
        >
          Share this view
        </button>
      )}
    </div>
  );
}
