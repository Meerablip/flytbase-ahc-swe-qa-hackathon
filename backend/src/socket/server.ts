import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { CLIENT_EVENTS, INCIDENT_NAMESPACE, SIM_EVENTS } from '@cockpit/protocol';
import type { Command, CommandAck, PublishMessage } from '@cockpit/protocol';
import type { RetainedStore } from './retained.js';
import type { FaultController } from '../control/faults.js';
import { operatorKeyMatches } from '../auth.js';
import { attachIncidentSocket } from '../incident/socket.js';
import type { IncidentStore } from '../incident/store.js';

export interface SocketDeps {
  simSharedSecret: string;
  corsOrigin: string[];
  retained: RetainedStore;
  onCommand: (cmd: Command) => Promise<CommandAck>;
  onSimStatus: (connected: boolean) => void;
  /** Set after construction so the controller can kick sockets through the hub. */
  faults?: () => FaultController | undefined;
  operatorKey?: string;
  incidents: IncidentStore;
  /** Close video sessions that are no longer allowed. */
  revokeVideo?: () => Promise<void>;
  stillAfterMs: number;
}

export interface SocketHub {
  io: Server;
  publish: (msg: PublishMessage) => void;
  kickClients: () => void;
  kickSimulator: () => void;
}

export function attachSocket(httpServer: HttpServer, deps: SocketDeps): SocketHub {
  const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
  const io = new Server(httpServer, {
    cors: { origin },
    // Short heartbeat so a participant who drops off shows as disconnected within seconds.
    pingInterval: 2000,
    pingTimeout: 3000,
  });

  const faults = () => deps.faults?.();
  const incidentHub = attachIncidentSocket(io, deps.incidents, {
    refused: () => faults()?.socketRefused() ?? false,
    revokeVideo: () => void deps.revokeVideo?.(),
    stillAfterMs: deps.stillAfterMs,
  });

  const publish = (msg: PublishMessage) => {
    const f = faults();
    if (f?.shouldDrop(msg.topic)) return;
    if (!msg.topic.endsWith('/alerts')) deps.retained.set(msg.topic, msg.payload);
    // Incidents see telemetry after the same faults as everyone else.
    const emit = () => {
      io.of('/').to(msg.topic).emit(msg.topic, msg.payload);
      incidentHub.deliver(msg);
    };
    const delay = f?.delayFor() ?? 0;
    if (delay > 0) setTimeout(emit, delay);
    else emit();
  };

  io.of('/').use((socket, next) => {
    if (faults()?.socketRefused()) return next(new Error('unavailable'));
    if (!operatorKeyMatches(deps.operatorKey, socket.handshake.auth?.['operator-key'])) return next(new Error('unauthorized'));
    next();
  });

  io.of('/').on('connection', (socket) => {
    socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;
      socket.join(topic);
      const last = deps.retained.get(topic);
      if (last !== undefined) socket.emit(topic, last);
    });

    socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic === 'string') socket.leave(topic);
    });

    socket.on(CLIENT_EVENTS.COMMAND, async (cmd: Command, ack?: (a: CommandAck) => void) => {
      const reply = (a: CommandAck) => ack?.(a);
      if (!cmd || typeof cmd.deviceId !== 'string' || typeof cmd.type !== 'string') {
        return reply({ ok: false, error: 'invalid command' });
      }
      reply(await deps.onCommand(cmd));
    });
  });

  const sim = io.of('/sim');
  sim.use((socket, next) => {
    if (socket.handshake.auth?.secret !== deps.simSharedSecret) return next(new Error('unauthorized'));
    if (faults()?.simRefused()) return next(new Error('unavailable'));
    next();
  });
  sim.on('connection', (socket) => {
    deps.onSimStatus(true);
    socket.on(SIM_EVENTS.PUBLISH, (msg: PublishMessage) => {
      if (msg && typeof msg.topic === 'string') publish(msg);
    });
    incidentHub.sourceStatus(true);
    socket.on('disconnect', () => {
      deps.onSimStatus(sim.sockets.size > 0);
      incidentHub.sourceStatus(sim.sockets.size > 0);
    });
  });

  return {
    io,
    publish,
    kickClients: () => {
      io.of('/').disconnectSockets(true);
      io.of(INCIDENT_NAMESPACE).disconnectSockets(true);
    },
    kickSimulator: () => sim.disconnectSockets(true),
  };
}
