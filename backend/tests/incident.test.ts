import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { IncidentSnapshot } from '@cockpit/protocol';
import { createApp } from '../src/app';
import { IncidentStore } from '../src/incident/store';

const KEY = 'test-key';
const dataDir = mkdtempSync(join(tmpdir(), 'incidents-'));
let app: ReturnType<typeof createApp>;
let url = '';

beforeAll(async () => {
  app = createApp({
    simSharedSecret: 's',
    simUrl: 'http://127.0.0.1:1',
    corsOrigin: ['*'],
    orgId: 'flytbase',
    videoApiUrl: 'http://127.0.0.1:1',
    videoRtspInternal: 'rtsp://localhost:8554',
    videoWhepPublicUrl: 'http://localhost:8889',
    videoSampleFiles: ['/a.mp4'],
    operatorKey: KEY,
    dataDir,
  });
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  const addr = app.httpServer.address();
  url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterAll(() => {
  app.io.close();
  app.httpServer.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const create = async () =>
  (
    await request(app.app)
      .post('/api/incidents')
      .set('x-operator-key', KEY)
      .send({ title: 'Fire', ownerName: 'Owner', location: { latitude: 18.5, longitude: 73.6 } })
  ).body as { incidentId: string; inviteToken: string; sessionToken: string; participantId: string };

const join_ = (inviteToken: string, requestId: string, name = 'Chief') =>
  request(app.app).post('/api/incidents/join').send({ inviteToken, requestId, name, role: 'fire' });

function open(token: string): Promise<{ socket: Socket; snapshots: IncidentSnapshot[] }> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${url}/incident`, { auth: { token }, transports: ['websocket'], reconnection: false });
    const snapshots: IncidentSnapshot[] = [];
    socket.on('incident:snapshot', (s: IncidentSnapshot) => snapshots.push(s));
    socket.on('connect', () => resolve({ socket, snapshots }));
    socket.on('connect_error', reject);
  });
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(check()).toBe(true);
};

describe('incident access', () => {
  it('keeps the operator side behind the key', async () => {
    expect((await request(app.app).post('/api/incidents').send({})).status).toBe(401);
    expect((await request(app.app).get('/api/control/fault')).status).toBe(401);
    expect((await request(app.app).get('/api/devices')).status).toBe(401);
    await expect(
      new Promise((resolve, reject) => {
        const s = ioc(url, { auth: {}, transports: ['websocket'], reconnection: false });
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      }),
    ).rejects.toThrow('unauthorized');
  });

  it('refuses a made-up session and a made-up invite', async () => {
    await expect(open('nope')).rejects.toThrow('no_access');
    expect((await join_('nope', 'r0')).status).toBe(410);
  });

  it('adds one person when the same join is sent twice', async () => {
    const owner = await create();
    const [a, b] = await Promise.all([join_(owner.inviteToken, 'same'), join_(owner.inviteToken, 'same')]);
    expect(a.body.participantId).toBe(b.body.participantId);
    expect(a.body.inviteToken).toBeUndefined();
    const o = await open(owner.sessionToken);
    await until(() => o.snapshots.length > 0);
    expect(o.snapshots.at(-1)!.participants).toHaveLength(2);
    o.socket.close();
  });

  it('tracks connected, disconnected and left, and cuts access on leave and end', async () => {
    const owner = await create();
    const chief = (await join_(owner.inviteToken, 'r1')).body as { sessionToken: string; participantId: string };
    const o = await open(owner.sessionToken);
    const status = () => o.snapshots.at(-1)?.participants.find((p) => p.id === chief.participantId)?.status;

    let c = await open(chief.sessionToken);
    await until(() => status() === 'connected');
    c.socket.close();
    await until(() => status() === 'disconnected');
    c = await open(chief.sessionToken);
    await until(() => status() === 'connected');

    expect(await c.socket.emitWithAck('incident:end')).toEqual({ ok: false, error: 'not_owner' });
    expect(await o.socket.emitWithAck('incident:leave')).toEqual({ ok: false, error: 'owner_must_end' });
    expect(await c.socket.emitWithAck('incident:leave')).toEqual({ ok: true });
    await until(() => status() === 'left');
    await expect(open(chief.sessionToken)).rejects.toThrow('no_access');

    expect(await o.socket.emitWithAck('incident:end')).toEqual({ ok: true });
    await expect(open(owner.sessionToken)).rejects.toThrow('no_access');
    expect((await join_(owner.inviteToken, 'r2')).status).toBe(410);
  });

  it('rebuilds everything from the record after a restart', async () => {
    const owner = await create();
    await join_(owner.inviteToken, 'r3');
    const reloaded = new IncidentStore(dataDir);
    const snap = reloaded.snapshot(owner.incidentId)!;
    expect(snap.participants.map((p) => p.name)).toEqual(['Owner', 'Chief']);
    expect(reloaded.live(owner.sessionToken)?.participant.isOwner).toBe(true);
  });
});
