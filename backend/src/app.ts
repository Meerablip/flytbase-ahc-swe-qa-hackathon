import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import type { Command, CommandAck } from '@cockpit/protocol';
import { requireOperator } from './auth.js';
import { bugRouter } from './bugs.js';
import { mediaRouter } from './incident/media.js';
import { catchUpRouter, reviewRouter } from './incident/reviewRouter.js';
import { incidentRouter } from './incident/router.js';
import { IncidentStore } from './incident/store.js';
import { VideoAccess } from './incident/videoAccess.js';
import { controlRouter } from './control/router.js';
import { FaultController } from './control/faults.js';
import { SimClient } from './control/sim-client.js';
import { VideoController } from './control/video.js';
import { RetainedStore } from './socket/retained.js';
import { attachSocket } from './socket/server.js';

export interface AppOptions {
  simSharedSecret: string;
  simUrl: string;
  corsOrigin: string[];
  orgId: string;
  videoApiUrl: string;
  videoRtspInternal: string;
  videoWhepPublicUrl: string;
  videoSampleFiles: string[];
  /** Guards the operator side; empty or omitted leaves it open. */
  operatorKey?: string;
  /** Where incident records are written; omitted keeps them in memory. */
  dataDir?: string;
  /** How long without movement before a participant is flagged. */
  stillAfterMs?: number;
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp(opts: AppOptions) {
  const app = express();
  const httpServer = createServer(app);
  const retained = new RetainedStore();
  const sim = new SimClient(opts.simUrl);
  const startedAt = Date.now();
  let simConnected = false;
  let faults: FaultController | undefined;

  const incidents = new IncidentStore(opts.dataDir);
  const operatorOnly = requireOperator(opts.operatorKey);

  const hub = attachSocket(httpServer, {
    operatorKey: opts.operatorKey,
    incidents,
    revokeVideo: () => videoAccess.revoke(),
    stillAfterMs: opts.stillAfterMs ?? 600_000,
    simSharedSecret: opts.simSharedSecret,
    corsOrigin: opts.corsOrigin,
    retained,
    onCommand: async (cmd: Command): Promise<CommandAck> => {
      try {
        return await sim.command(cmd);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
    onSimStatus: (connected) => {
      simConnected = connected;
    },
    faults: () => faults,
  });

  const video = new VideoController({
    apiUrl: opts.videoApiUrl,
    rtspInternal: opts.videoRtspInternal,
    whepPublicUrl: opts.videoWhepPublicUrl,
    sampleFiles: opts.videoSampleFiles,
    orgId: opts.orgId,
    publish: hub.publish,
  });

  const videoAccess = new VideoAccess(incidents, video, opts.operatorKey);

  faults = new FaultController({
    kickClients: hub.kickClients,
    kickSimulator: hub.kickSimulator,
    video,
    droneIds: async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id),
  });

  app.use(cors({ origin: opts.corsOrigin.includes('*') ? '*' : opts.corsOrigin }));
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.method !== 'GET' && req.path !== '/api/video-auth') console.log(`[backend] ${req.method} ${req.path} from ${req.ip} ua=${(req.get('user-agent') ?? '').slice(0, 40)} ref=${req.get('referer') ?? '-'}`);
    next();
  });

  // The video server asks here before letting anyone publish or watch a stream.
  app.post('/api/video-auth', (req, res) => {
    res.sendStatus(videoAccess.authorize(req.body ?? {}) ? 200 : 401);
  });

  app.get('/api/health', async (_req, res) => {
    res.json({
      status: 'ok',
      simulator: simConnected ? 'connected' : 'disconnected',
      video: (await video.isUp()) ? 'up' : 'down',
      uptime: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/devices', operatorOnly, async (_req, res) => {
    try {
      const devices = await sim.devices();
      res.json({ devices, orgId: opts.orgId });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  app.use('/api/control', operatorOnly, controlRouter(sim, video, faults));
  app.use('/api/bugs', bugRouter(operatorOnly));
  app.use('/api/incidents/media', mediaRouter(incidents));
  app.use('/api/incidents/catchup', catchUpRouter(incidents));
  app.use('/api/review', reviewRouter(incidents, operatorOnly));
  app.use('/api/incidents', incidentRouter(incidents, operatorOnly));

  app.get('/dashboard', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
  app.use('/dashboard', express.static(publicDir));
  app.get('/', (_req, res) => res.redirect('/dashboard'));

  return { app, httpServer, io: hub.io, publish: hub.publish, sim, video, retained, faults };
}
