import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { BOARD_EVENTS, HANDOVER_EVENTS, INCIDENT_EVENTS, INCIDENT_NAMESPACE } from '@cockpit/protocol';
import type { Board, CommandAck, DeviceInfo, IncidentLive, IncidentSnapshot, Marker, ParticipantPosition, Post, TelemetryItem } from '@cockpit/protocol';
import { config } from '../config';
import { useBoard, type ActResult } from './boardStore';
import { bug } from './bugs';
import { useLiveStore } from './store';

export type Link = 'connecting' | 'connected' | 'reconnecting' | 'no_access';

const PING_MS = 5000;

export function useIncident(token: string | undefined) {
  const [snapshot, setSnapshot] = useState<IncidentSnapshot | null>(null);
  const [link, setLink] = useState<Link>('connecting');
  const [ended, setEnded] = useState(false);
  const [inviteToken, setInviteToken] = useState<string>();
  const socketRef = useRef<Socket | null>(null);
  /** Server clock minus this device's clock. */
  const offset = useRef(0);
  const serverNow = useCallback(() => Date.now() + offset.current, []);

  useEffect(() => {
    if (!token) return;
    let closed = false;
    const live = useLiveStore.getState();
    live.reset();
    const socket = io(`${config.apiUrl}${INCIDENT_NAMESPACE}`, { auth: { token }, reconnectionDelayMax: 5000 });
    socketRef.current = socket;
    const retry = (ms: number) => setTimeout(() => !closed && !socket.connected && socket.connect(), ms);

    // For the lost-area bug: what was shown, whether the line dropped, and which change to swallow.
    let shown: IncidentSnapshot | null = null;
    let dropped = false;
    let swallowed = 0;

    let samples: Array<{ rtt: number; offset: number }> = [];
    const ping = async () => {
      if (!socket.connected) return;
      const sent = Date.now();
      try {
        const server = (await socket.timeout(3000).emitWithAck(INCIDENT_EVENTS.PING)) as number;
        const back = Date.now();
        samples = [...samples, { rtt: back - sent, offset: server - (sent + back) / 2 }].slice(-5);
        // The quickest round trip gives the best estimate.
        offset.current = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
      } catch {
        // No reply; keep the last estimate.
      }
    };
    const pingTimer = setInterval(() => void ping(), PING_MS);

    socket.on('connect', () => {
      setLink('connected');
      void ping();
    });
    socket.on('connect_error', (e) => {
      if (e.message === 'no_access') return setLink('no_access');
      setLink('reconnecting');
      // socket.io does not retry a rejected handshake by itself.
      if (!socket.active) retry(2000);
    });
    socket.on('disconnect', (reason) => {
      if (closed) return;
      setLink('reconnecting');
      dropped = true;
      if (reason === 'io server disconnect') retry(1000);
    });
    socket.on(INCIDENT_EVENTS.SNAPSHOT, (s: IncidentSnapshot) => {
      if (samples.length === 0) offset.current = s.serverTime - Date.now();
      let next = s;
      if (bug('lost-area') && shown) {
        const before = shown.incident;
        if (dropped && s.incident.areaVersion > before.areaVersion) swallowed = s.incident.areaVersion;
        if (s.incident.areaVersion === swallowed) {
          const { location, radiusM, areaVersion, areaChangedAt, areaChangedBy } = before;
          next = { ...s, incident: { ...s.incident, location, radiusM, areaVersion, areaChangedAt, areaChangedBy } };
        }
      }
      dropped = false;
      shown = next;
      setSnapshot(next);
    });
    socket.on(INCIDENT_EVENTS.LIVE, (l: IncidentLive) => live.load(l));
    socket.on(INCIDENT_EVENTS.TELEMETRY, (item: TelemetryItem) => live.applyTelemetry(item, serverNow()));
    socket.on(INCIDENT_EVENTS.POSITION, (p: ParticipantPosition) => live.applyPosition({ ...p, receivedAt: serverNow() }));
    socket.on(INCIDENT_EVENTS.SOURCE, (connected: boolean) => live.setSource(connected));
    socket.on(INCIDENT_EVENTS.FLEET, (fleet: DeviceInfo[]) => live.setFleet(fleet));
    socket.on(INCIDENT_EVENTS.ENDED, () => setEnded(true));
    socket.on(HANDOVER_EVENTS.INVITE, (t: string) => setInviteToken(t));
    socket.on(BOARD_EVENTS.BOARD, (b: Board) => useBoard.getState().load(b));
    socket.on(BOARD_EVENTS.MARKER, (m: Marker) => useBoard.getState().applyMarker(m));
    socket.on(BOARD_EVENTS.POST, (p: Post) => useBoard.getState().applyPost(p));
    socket.on(BOARD_EVENTS.CAMERAS, (c: string[]) => useBoard.getState().setCameras(c));

    // The browser knows it is offline before the socket notices.
    const offline = () => setLink('reconnecting');
    const online = () => socket.connected && setLink('connected');
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);

    return () => {
      closed = true;
      clearInterval(pingTimer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      socket.disconnect();
    };
  }, [token, serverNow]);

  const act = useCallback(async (event: string, body?: unknown): Promise<ActResult> => {
    const socket = socketRef.current;
    if (!socket?.connected) return { ok: false, error: 'You are not connected', retry: true };
    try {
      const args = body === undefined ? [] : [body];
      return (await socket.timeout(5000).emitWithAck(event, ...args)) as CommandAck;
    } catch {
      return { ok: false, error: 'No reply from the server', retry: true };
    }
  }, []);

  /** Fire and forget; dropped, not queued, while disconnected. */
  const send = useCallback((event: string, body: unknown) => {
    socketRef.current?.volatile.emit(event, body);
  }, []);

  /** Sent now, or as soon as the connection is back. */
  const emit = useCallback((event: string, body: unknown) => {
    socketRef.current?.emit(event, body);
  }, []);

  return { snapshot, link, ended, inviteToken, act, send, emit, serverNow };
}
