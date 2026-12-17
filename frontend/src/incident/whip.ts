import { waitForIceGathering } from '../components/whep';

export interface CameraPublisher {
  stream: MediaStream;
  stop: () => void;
}

const WATCH_MS = 1000;
/** This long without a frame going out and the video is not live. */
const SILENT_MS = 5000;

async function framesSent(pc: RTCPeerConnection): Promise<number> {
  let frames = 0;
  (await pc.getStats()).forEach((r) => {
    if (r.type === 'outbound-rtp') frames += (r as { framesSent?: number }).framesSent ?? 0;
  });
  return frames;
}

/**
 * Send this device's camera to the video server. It resolves only once pictures
 * are really going out, and `onDrop` fires as soon as they stop.
 */
export async function publishCamera(url: string, token: string, onDrop: () => void): Promise<CameraPublisher> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('The camera needs HTTPS or localhost');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20 } },
    audio: false,
  });
  const pc = new RTCPeerConnection({ iceServers: [] });
  let watch: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(watch);
    pc.close();
    stream.getTracks().forEach((t) => t.stop());
  };
  // The video server hangs up on a silent camera, so remember that the connection was ever made.
  let reached = false;
  pc.addEventListener('connectionstatechange', () => (reached ||= pc.connectionState === 'connected'));
  try {
    for (const track of stream.getTracks()) pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    await pc.setLocalDescription(await pc.createOffer());
    await waitForIceGathering(pc);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/sdp', authorization: `Bearer ${token}` },
      body: pc.localDescription!.sdp,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`The video server refused the camera (${res.status})`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    // A connection alone is not enough: a camera that gives no picture must not be announced.
    const started = Date.now();
    while ((await framesSent(pc)) === 0) {
      if (Date.now() - started > 8000) {
        throw new Error(reached ? 'Your camera is not giving any picture' : 'Could not reach the video server');
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  } catch (e) {
    stop();
    throw e;
  }
  let last = await framesSent(pc);
  let lastAt = Date.now();
  watch = setInterval(() => {
    void framesSent(pc).then((frames) => {
      if (frames > last) {
        last = frames;
        lastAt = Date.now();
      }
      if (Date.now() - lastAt > SILENT_MS || pc.connectionState === 'failed') onDrop();
    });
  }, WATCH_MS);
  return { stream, stop };
}
