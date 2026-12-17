import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import { DEVICES_TOPIC, topic } from '@cockpit/protocol';
import type { IncidentLive, IncidentSnapshot, ParticipantPosition, TelemetryItem } from '@cockpit/protocol';
import { createApp } from '../src/app';

const KEY = 'test-key';
let app: ReturnType<typeof createApp>;
let url = '';
let sim: Socket;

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
  });
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  const addr = app.httpServer.address();
  url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  sim = ioc(`${url}/sim`, { auth: { secret: 's' }, transports: ['websocket'] });
  await new Promise<void>((r) => sim.on('connect', () => r()));
  publish(DEVICES_TOPIC, [
    { id: 'dock-1', type: 'dock', name: 'Dock 1', droneId: 'drone-1' },
    { id: 'dock-2', type: 'dock', name: 'Dock 2', droneId: 'drone-2' },
    { id: 'drone-1', type: 'drone', name: 'Drone 1', dockId: 'dock-1' },
    { id: 'drone-2', type: 'drone', name: 'Drone 2', dockId: 'dock-2' },
  ]);
});

afterAll(() => {
  sim.close();
  app.io.close();
  app.httpServer.close();
});

function publish(name: string, payload: unknown, sentAt = Date.now()): void {
  sim.emit('publish', { topic: name, payload, sentAt });
}
const report = (drone: string, attribute: 'battery' | 'attitude', payload: unknown, sentAt?: number) =>
  publish(topic('flytbase', drone, attribute), payload, sentAt);

async function incident(droneIds: string[]) {
  const owner = (
    await request(app.app)
      .post('/api/incidents')
      .set('x-operator-key', KEY)
      .send({ title: 'Fire', ownerName: 'Owner', location: { latitude: 18.5, longitude: 73.6 }, droneIds })
  ).body as { inviteToken: string; sessionToken: string };
  const join = async (role: string, requestId: string) =>
    (await request(app.app).post('/api/incidents/join').send({ inviteToken: owner.inviteToken, name: role, role, requestId }))
      .body as { sessionToken: string; participantId: string };
  return { owner, join };
}

interface Client {
  socket: Socket;
  live: IncidentLive[];
  telemetry: TelemetryItem[];
  positions: ParticipantPosition[];
  snapshots: IncidentSnapshot[];
}

function open(token: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${url}/incident`, { auth: { token }, transports: ['websocket'], reconnection: false });
    const c: Client = { socket, live: [], telemetry: [], positions: [], snapshots: [] };
    socket.on('incident:live', (l) => c.live.push(l));
    socket.on('incident:telemetry', (t) => c.telemetry.push(t));
    socket.on('incident:position', (p) => c.positions.push(p));
    socket.on('incident:snapshot', (s) => c.snapshots.push(s));
    socket.on('connect_error', reject);
    socket.once('incident:live', () => resolve(c));
  });
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(check()).toBe(true);
};
const settle = () => new Promise((r) => setTimeout(r, 60));
const videoAuth = (body: Record<string, unknown>) => request(app.app).post('/api/video-auth').send(body).then((r) => r.status);

describe('what an incident sees', () => {
  it('gets only its own drones, live and on arrival', async () => {
    const { owner } = await incident(['drone-1']);
    const c = await open(owner.sessionToken);
    report('drone-1', 'battery', { percent: 80 });
    report('drone-2', 'battery', { percent: 70 });
    publish(topic('flytbase', 'dock-2', 'dock'), { status: 'open' });
    await until(() => c.telemetry.length > 0);
    await settle();
    expect(new Set(c.telemetry.map((t) => t.deviceId))).toEqual(new Set(['drone-1']));

    const late = await open(owner.sessionToken);
    expect(late.live[0].drones.map((d) => d.id)).toEqual(['drone-1']);
    expect(late.live[0].telemetry.every((t) => t.deviceId === 'drone-1')).toBe(true);
    c.socket.close();
    late.socket.close();
  });

  it('replays values to a late joiner with the time they were produced, not now', async () => {
    const { owner } = await incident(['drone-2']);
    const sentAt = Date.now() + 1000;
    report('drone-2', 'attitude', { yaw: 90 }, sentAt);
    report('drone-2', 'attitude', { yaw: 10 }, sentAt - 500);
    await settle();
    const c = await open(owner.sessionToken);
    const item = c.live[0].telemetry.find((t) => t.attribute === 'attitude')!;
    expect(item).toMatchObject({ sentAt, payload: { yaw: 90 } });
    c.socket.close();
  });

  it('lets only the owner or a commander move the area, and only the owner choose drones', async () => {
    const { owner, join } = await incident([]);
    const [fire, commander] = await Promise.all([join('fire', 'a'), join('commander', 'b')]);
    const [o, f, k] = await Promise.all([open(owner.sessionToken), open(fire.sessionToken), open(commander.sessionToken)]);
    const area = { latitude: 18.6, longitude: 73.6, radiusM: 250 };
    expect((await f.socket.emitWithAck('incident:set-area', area)).ok).toBe(false);
    expect((await k.socket.emitWithAck('incident:set-area', area)).ok).toBe(true);
    await until(() => f.snapshots.at(-1)?.incident.areaVersion === 2);
    expect(f.snapshots.at(-1)!.incident.radiusM).toBe(250);

    const choose = { droneId: 'drone-1', included: true };
    expect((await k.socket.emitWithAck('incident:set-drone', choose)).ok).toBe(false);
    expect((await o.socket.emitWithAck('incident:set-drone', choose)).ok).toBe(true);
    await until(() => f.live.at(-1)?.drones[0]?.id === 'drone-1');
    [o, f, k].forEach((c) => c.socket.close());
  });

  it('shares positions with the incident and ignores ones that arrive out of order', async () => {
    const { owner, join } = await incident([]);
    const fire = await join('fire', 'a');
    const [o, f] = await Promise.all([open(owner.sessionToken), open(fire.sessionToken)]);
    const now = Date.now();
    const at = (latitude: number, sentAt: number) => ({ latitude, longitude: 73.6, source: 'gps', sentAt });
    f.socket.emit('incident:share-position', at(18.5, now));
    f.socket.emit('incident:share-position', at(18.4, now - 1000));
    f.socket.emit('incident:share-position', { latitude: 500, longitude: 0, source: 'gps', sentAt: now });
    await until(() => o.positions.length > 0);
    await settle();
    expect(o.positions).toHaveLength(1);
    expect(o.positions[0]).toMatchObject({ participantId: fire.participantId, latitude: 18.5 });
    [o, f].forEach((c) => c.socket.close());
  });
});

describe('video access', () => {
  it('allows only live members, for their own drones, and only loopback publishing', async () => {
    const { owner, join } = await incident(['drone-1']);
    const fire = await join('fire', 'a');
    const read = (token: string | undefined, path: string) => videoAuth({ action: 'read', path, token, ip: '172.18.0.1' });

    expect(await read(fire.sessionToken, 'drone-1')).toBe(200);
    expect(await read(fire.sessionToken, 'drone-2')).toBe(401);
    expect(await read(undefined, 'drone-1')).toBe(401);
    expect(await read('made-up', 'drone-1')).toBe(401);
    expect(await read(KEY, 'drone-2')).toBe(200);
    expect(await videoAuth({ action: 'publish', path: 'drone-1', ip: '127.0.0.1' })).toBe(200);
    expect(await videoAuth({ action: 'publish', path: 'drone-1', ip: '172.18.0.1' })).toBe(401);

    const c = await open(fire.sessionToken);
    expect((await c.socket.emitWithAck('incident:leave')).ok).toBe(true);
    expect(await read(fire.sessionToken, 'drone-1')).toBe(401);

    const o = await open(owner.sessionToken);
    expect(await read(owner.sessionToken, 'drone-1')).toBe(200);
    expect((await o.socket.emitWithAck('incident:end')).ok).toBe(true);
    expect(await read(owner.sessionToken, 'drone-1')).toBe(401);
    [c, o].forEach((x) => x.socket.close());
  });
});
