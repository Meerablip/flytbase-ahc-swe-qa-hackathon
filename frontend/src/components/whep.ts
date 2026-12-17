import { bug } from '../incident/bugs';

export type WhepState = 'connecting' | 'playing' | 'stale' | 'reconnecting';

export interface WhepOptions {
  /** Sent as a bearer token; the video server checks it with the backend. */
  token?: string;
  /** Called whenever new frames have been decoded. */
  onFrame?: () => void;
}

const RETRY_MS = 1500;
const CHECK_MS = 500;
/** No new frame for this long and the picture is no longer called live. */
const STALE_MS = 2000;
/** And after this long the session is torn down and opened again. */
const STALL_MS = 4000;

export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

async function openSession(url: string, token?: string): Promise<{ pc: RTCPeerConnection; stream: () => MediaStream | null }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  try {
    pc.addTransceiver('video', { direction: 'recvonly' });
    // Held, not attached: only the caller knows whether this session is still wanted.
    let received: MediaStream | null = null;
    pc.ontrack = (e) => {
      received = e.streams[0] ?? new MediaStream([e.track]);
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/sdp', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: pc.localDescription?.sdp ?? offer.sdp,
    });
    if (!res.ok) throw new Error(`WHEP ${res.status}`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    return { pc, stream: () => received };
  } catch (e) {
    pc.close();
    throw e;
  }
}

/** Frames decoded so far. Unlike the video element's clock, this stops when the picture stops. */
async function framesDecoded(pc: RTCPeerConnection): Promise<number> {
  let frames = 0;
  (await pc.getStats()).forEach((r: { type: string; framesDecoded?: number }) => {
    if (r.type === 'inbound-rtp' && typeof r.framesDecoded === 'number') frames += r.framesDecoded;
  });
  return frames;
}

/**
 * Plays a WHEP stream and keeps it alive: any failure (path missing, peer
 * connection dropped, frames stalled) triggers a reconnect after a short pause,
 * forever, until the returned cleanup runs. `playing` is only reported while
 * new frames are actually reaching the screen.
 */
export function playWhep(
  url: string,
  video: HTMLVideoElement,
  onState: (s: WhepState) => void,
  opts: WhepOptions = {},
): () => void {
  let pc: RTCPeerConnection | null = null;
  let cancelled = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let watchTimer: ReturnType<typeof setInterval> | null = null;
  let first = true;

  const closePc = () => {
    if (watchTimer) clearInterval(watchTimer);
    watchTimer = null;
    pc?.close();
    pc = null;
  };

  const scheduleRetry = () => {
    if (cancelled || retryTimer) return;
    closePc();
    onState('reconnecting');
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, RETRY_MS);
  };

  /** Frames the video element has put on screen. */
  let shown = 0;
  let frameHandle: number | null = null;
  const canCountShown = typeof video.requestVideoFrameCallback === 'function';
  const countShown = () => {
    frameHandle = video.requestVideoFrameCallback(() => {
      shown += 1;
      countShown();
    });
  };
  if (canCountShown) countShown();

  const watch = (session: RTCPeerConnection) => {
    let lastShown = shown;
    let lastDecoded = 0;
    let started = false;
    let lastProgress = Date.now();
    let startedAt = 0;
    watchTimer = setInterval(() => {
      void framesDecoded(session).then((decoded) => {
        if (session !== pc) return;
        if (bug('frozen-live') && started && Date.now() - startedAt > 2000) {
          // Stops drawing, yet carries on reporting a live picture.
          video.pause();
          opts.onFrame?.();
          onState('playing');
          return;
        }
        // What is on screen is what counts. A hidden tab draws nothing, so fall back to decoding there.
        const progressed = canCountShown && !document.hidden ? shown > lastShown : decoded > lastDecoded;
        lastShown = shown;
        lastDecoded = decoded;
        if (progressed) {
          if (!started) startedAt = Date.now();
          started = true;
          lastProgress = Date.now();
          opts.onFrame?.();
          onState('playing');
          return;
        }
        if (video.paused) void video.play().catch(() => undefined);
        const quiet = Date.now() - lastProgress;
        if (quiet > STALL_MS) scheduleRetry();
        else if (quiet > STALE_MS && started) onState('stale');
      });
    }, CHECK_MS);
  };

  const connect = async () => {
    if (cancelled) return;
    onState(first ? 'connecting' : 'reconnecting');
    first = false;
    try {
      const session = await openSession(url, opts.token);
      const next = session.pc;
      if (cancelled) {
        next.close();
        return;
      }
      pc = next;
      video.srcObject = session.stream();
      void video.play().catch(() => undefined);
      next.onconnectionstatechange = () => {
        if (next === pc && ['failed', 'disconnected', 'closed'].includes(next.connectionState)) scheduleRetry();
      };
      watch(next);
    } catch {
      scheduleRetry();
    }
  };

  void connect();

  return () => {
    cancelled = true;
    if (retryTimer) clearTimeout(retryTimer);
    closePc();
    if (frameHandle !== null) video.cancelVideoFrameCallback(frameHandle);
    video.srcObject = null;
  };
}
