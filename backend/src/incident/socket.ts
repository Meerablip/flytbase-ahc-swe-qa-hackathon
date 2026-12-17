import type { Server } from 'socket.io';
import { bug } from '../bugs.js';
import { BOARD_EVENTS, HANDOVER_EVENTS, INCIDENT_EVENTS, INCIDENT_NAMESPACE } from '@cockpit/protocol';
import type { CommandAck, MarkerDraft, PositionReport, Post, PostDraft, PublishMessage } from '@cockpit/protocol';
import { BoardService } from './board.js';
import { Gateway } from './gateway.js';
import { randomBytes } from 'node:crypto';
import type { IncidentStore } from './store.js';

type Ack = (a: CommandAck) => void;

const LIVE_TEXT = 'Started sharing live video';

export interface IncidentSocketOptions {
  /** Fault injection: refuse new handshakes. */
  refused: () => boolean;
  revokeVideo: () => void;
  stillAfterMs: number;
}

export interface IncidentHub {
  deliver: (msg: PublishMessage) => void;
  sourceStatus: (connected: boolean) => void;
}

/** One room per incident. A socket only ever receives its own incident. */
export function attachIncidentSocket(io: Server, store: IncidentStore, opts: IncidentSocketOptions): IncidentHub {
  const nsp = io.of(INCIDENT_NAMESPACE);
  const room = (id: string) => `incident:${id}`;
  const owners = (id: string) => `owner:${id}`;
  const person = (id: string) => `participant:${id}`;
  const broadcast = (id: string) => nsp.to(room(id)).emit(INCIDENT_EVENTS.SNAPSHOT, store.snapshot(id));

  const events = { telemetry: INCIDENT_EVENTS.TELEMETRY, live: INCIDENT_EVENTS.LIVE, source: INCIDENT_EVENTS.SOURCE };
  const gateway = new Gateway(
    store,
    {
      incident: (id, event, payload) => {
        if (event === 'fleet') nsp.to(owners(id)).emit(INCIDENT_EVENTS.FLEET, payload);
        else nsp.to(room(id)).emit(events[event], payload);
      },
    },
    opts.stillAfterMs,
  );

  const board = new BoardService(store);
  /** Who is publishing their phone camera right now. */
  const cameras = new Map<string, Set<string>>();
  const camerasOf = (id: string) => [...(cameras.get(id) ?? [])];

  /** A post goes only to those allowed to see it. */
  const sendPost = (incidentId: string, post: Post) => {
    const to = post.to === 'all' ? room(incidentId) : [...new Set([post.from, ...post.recipients])].map(person);
    const deliver = () => nsp.to(to).emit(BOARD_EVENTS.POST, post);
    if (bug('slow-delivery')) setTimeout(deliver, 5000);
    else deliver();
  };
  const warn = (incidentId: string, moved?: Parameters<BoardService['checkBreaches']>[1]) => {
    for (const post of board.checkBreaches(incidentId, moved)) sendPost(incidentId, post);
  };

  const setCamera = (incidentId: string, participantId: string, on: boolean) => {
    const set = cameras.get(incidentId) ?? new Set<string>();
    cameras.set(incidentId, set);
    if (set.has(participantId) === on) return;
    if (on) set.add(participantId);
    else set.delete(participantId);
    store.record(incidentId, 'camera', participantId, { on });
    nsp.to(room(incidentId)).emit(BOARD_EVENTS.CAMERAS, camerasOf(incidentId));
    const announced = board
      .board(incidentId, participantId)
      .posts.some((p) => p.from === participantId && p.text === LIVE_TEXT && Date.now() - p.at < 120_000);
    if (on && !announced) {
      // Announced like anything else shared, so people notice and the record has where it was from.
      const sent = board.send(incidentId, participantId, { id: randomBytes(16).toString('hex'), kind: 'report', to: 'all', text: LIVE_TEXT, sentAt: Date.now() });
      if (sent.ok) sendPost(incidentId, sent.value);
    }
    if (!on) opts.revokeVideo();
  };

  nsp.use((socket, next) => {
    if (opts.refused()) return next(new Error('unavailable'));
    const found = store.live(String(socket.handshake.auth?.token ?? ''));
    if (!found) return next(new Error('no_access'));
    socket.data = { incidentId: found.incident.id, participantId: found.participant.id, isOwner: found.participant.isOwner };
    // Ownership can change hands, so it is read from the store at each connection.
    next();
  });

  nsp.on('connection', (socket) => {
    const { incidentId, participantId, isOwner } = socket.data as { incidentId: string; participantId: string; isOwner: boolean };
    void socket.join([room(incidentId), person(participantId)]);
    store.connect(incidentId, participantId);
    broadcast(incidentId);
    socket.emit(INCIDENT_EVENTS.LIVE, gateway.live(incidentId));
    socket.emit(BOARD_EVENTS.BOARD, { ...board.board(incidentId, participantId), cameras: camerasOf(incidentId) });
    if (isOwner) {
      void socket.join(owners(incidentId));
      socket.emit(INCIDENT_EVENTS.FLEET, gateway.drones());
      socket.emit(HANDOVER_EVENTS.INVITE, store.inviteTokenFor(incidentId, participantId));
    }

    socket.on(HANDOVER_EVENTS.HANDOVER, (body: { to?: unknown; note?: unknown }, ack?: Ack) => {
      const to = String(body?.to);
      const wasOwner = store.inviteTokenFor(incidentId, participantId) !== undefined;
      const result = store.handover(incidentId, participantId, to);
      ack?.(result);
      if (!result.ok) return;
      broadcast(incidentId);
      if (wasOwner) {
        nsp.in(person(participantId)).socketsLeave(owners(incidentId));
        nsp.in(person(to)).socketsJoin(owners(incidentId));
        nsp.to(person(to)).emit(INCIDENT_EVENTS.FLEET, gateway.drones());
        nsp.to(person(to)).emit(HANDOVER_EVENTS.INVITE, store.inviteTokenFor(incidentId, to));
      }
      // Sectors and tasks follow the job.
      for (const m of board.board(incidentId, participantId).markers) {
        if (m.removed || !m.assignedTo.includes(participantId)) continue;
        const assignedTo = m.assignedTo.map((id) => (id === participantId ? to : id));
        const moved = board.saveMarker(incidentId, participantId, { ...m, assignedTo, baseVersion: m.version });
        if (moved.ok && moved.changed) nsp.to(room(incidentId)).emit(BOARD_EVENTS.MARKER, moved.value);
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 150) : '';
      const sent = board.send(incidentId, participantId, {
        id: randomBytes(16).toString('hex'),
        kind: 'message',
        to: [to],
        text: note ? `You have the handover. ${note}` : 'You have the handover.',
        urgent: true,
        sentAt: Date.now(),
      });
      if (sent.ok) sendPost(incidentId, sent.value);
    });

    socket.on(INCIDENT_EVENTS.PING, (ack?: (serverTime: number) => void) => {
      if (typeof ack === 'function') ack(Date.now());
    });

    socket.on(INCIDENT_EVENTS.SHARE_POSITION, (report: PositionReport) => {
      const before = store.positions(incidentId).find((p) => p.participantId === participantId);
      const position = store.sharePosition(incidentId, participantId, report);
      if (!position) return;
      nsp.to(room(incidentId)).emit(INCIDENT_EVENTS.POSITION, position);
      warn(incidentId, before && { participantId, position: before });
    });

    socket.on(BOARD_EVENTS.SEND, (draft: PostDraft, ack?: Ack) => {
      const result = board.send(incidentId, participantId, draft);
      ack?.(result.ok ? { ok: true } : result);
      if (result.ok && result.changed) sendPost(incidentId, result.value);
    });

    socket.on(BOARD_EVENTS.RECEIPT, (body: { ids?: unknown; kind?: unknown }) => {
      const kind = body?.kind === 'ack' ? 'ack' : 'delivered';
      const ids = Array.isArray(body?.ids) ? body.ids.slice(0, 500) : [];
      for (const id of ids) {
        const post = board.receipt(incidentId, participantId, String(id), kind);
        if (!post) continue;
        // Receipts matter to the author, and to the owner only for posts everyone can read.
        const also = post.to === 'all' ? [owners(incidentId)] : [];
        nsp.to([person(post.from), person(participantId), ...also]).emit(BOARD_EVENTS.POST, post);
      }
    });

    socket.on(BOARD_EVENTS.REQUEST_STATUS, (body: { id?: unknown; status?: unknown; droneId?: unknown }, ack?: Ack) => {
      const result = board.requestStatus(incidentId, participantId, body);
      ack?.(result.ok ? { ok: true } : result);
      if (result.ok && result.changed) sendPost(incidentId, result.value);
    });

    socket.on(BOARD_EVENTS.SAVE_MARKER, (draft: MarkerDraft, ack?: Ack) => {
      const result = board.saveMarker(incidentId, participantId, draft);
      ack?.(result.ok ? { ok: true } : result);
      if (!result.ok || !result.changed) return;
      nsp.to(room(incidentId)).emit(BOARD_EVENTS.MARKER, result.value);
      warn(incidentId);
    });

    socket.on(BOARD_EVENTS.REMOVE_MARKER, (id: unknown, ack?: Ack) => {
      const result = board.removeMarker(incidentId, participantId, String(id));
      ack?.(result.ok ? { ok: true } : result);
      if (!result.ok || !result.changed) return;
      nsp.to(room(incidentId)).emit(BOARD_EVENTS.MARKER, result.value);
      warn(incidentId);
    });

    socket.on(BOARD_EVENTS.CAMERA, (on: unknown) => setCamera(incidentId, participantId, on === true));

    socket.on(INCIDENT_EVENTS.SET_AREA, (area: Record<string, unknown>, ack?: Ack) => {
      const result = store.setArea(incidentId, participantId, area ?? {});
      ack?.(result);
      if (result.ok) broadcast(incidentId);
    });

    socket.on(INCIDENT_EVENTS.SET_DRONE, (body: { droneId?: unknown; included?: unknown }, ack?: Ack) => {
      const droneId = body?.droneId;
      const included = body?.included;
      if (typeof droneId !== 'string' || typeof included !== 'boolean') return ack?.({ ok: false, error: 'invalid request' });
      if (included && !gateway.drones().some((d) => d.id === droneId)) return ack?.({ ok: false, error: 'no such drone' });
      const result = store.setDrone(incidentId, participantId, droneId, included);
      ack?.(result);
      if (!result.ok) return;
      broadcast(incidentId);
      nsp.to(room(incidentId)).emit(INCIDENT_EVENTS.LIVE, gateway.live(incidentId));
      if (!included) opts.revokeVideo();
    });

    socket.on(INCIDENT_EVENTS.LEAVE, (ack?: Ack) => {
      const result = store.leave(incidentId, participantId);
      ack?.(result);
      if (!result.ok) return;
      setCamera(incidentId, participantId, false);
      nsp.in(person(participantId)).disconnectSockets(true);
      broadcast(incidentId);
      opts.revokeVideo();
    });

    socket.on(INCIDENT_EVENTS.END, (ack?: Ack) => {
      const result = store.end(incidentId, participantId);
      ack?.(result);
      if (!result.ok) return;
      broadcast(incidentId);
      nsp.to(room(incidentId)).emit(INCIDENT_EVENTS.ENDED);
      nsp.in(room(incidentId)).disconnectSockets(true);
      opts.revokeVideo();
    });

    socket.on('disconnect', () => {
      // The page announces its camera again when it reconnects.
      setCamera(incidentId, participantId, false);
      store.disconnect(incidentId, participantId);
      broadcast(incidentId);
    });
  });

  return {
    deliver: (msg) => gateway.ingest(msg),
    sourceStatus: (connected) => gateway.setSourceConnected(connected),
  };
}
