import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { IncidentSnapshot, Review } from '@cockpit/protocol';
import { createApp } from '../src/app';

const KEY = 'test-key';
const dir = mkdtempSync(join(tmpdir(), 'history-'));
let app: ReturnType<typeof createApp>;
let url = '';
const sockets: Socket[] = [];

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
    dataDir: dir,
  });
  await new Promise<void>((r) => app.httpServer.listen(0, r));
  const addr = app.httpServer.address();
  url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterAll(() => {
  sockets.forEach((s) => s.close());
  app.io.close();
  app.httpServer.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Client {
  socket: Socket;
  id: string;
  token: string;
  snapshot?: IncidentSnapshot;
  invite?: string;
}

function connect(token: string, id: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${url}/incident`, { auth: { token }, transports: ['websocket'], reconnection: false });
    sockets.push(socket);
    const c: Client = { socket, id, token };
    socket.on('incident:snapshot', (s: IncidentSnapshot) => (c.snapshot = s));
    socket.on('incident:invite', (t: string) => (c.invite = t));
    socket.once('incident:board', () => resolve(c));
    socket.on('connect_error', reject);
  });
}

async function scene() {
  const owner = (
    await request(app.app)
      .post('/api/incidents')
      .set('x-operator-key', KEY)
      .send({ title: 'Fire', ownerName: 'Night', location: { latitude: 18.5, longitude: 73.6 } })
  ).body as { inviteToken: string; sessionToken: string; participantId: string; incidentId: string };
  const join = async (name: string, role: string) => {
    const s = (await request(app.app).post('/api/incidents/join').send({ inviteToken: owner.inviteToken, name, role, requestId: name + owner.incidentId }))
      .body as { sessionToken: string; participantId: string };
    return connect(s.sessionToken, s.participantId);
  };
  return { owner, o: await connect(owner.sessionToken, owner.participantId), join };
}

let n = 0;
const send = (c: Client, over: Record<string, unknown>) =>
  c.socket.emitWithAck('incident:send', { id: `post-${String(++n).padStart(8, '0')}`, kind: 'message', to: 'all', text: 'hi', sentAt: Date.now(), ...over });
const settle = () => new Promise((r) => setTimeout(r, 80));
const review = (id: string, key = KEY) => request(app.app).get(`/api/review/${id}`).set('x-operator-key', key);

describe('catching up', () => {
  it('tells a late joiner what happened, without other people’s private messages', async () => {
    const { o, join } = await scene();
    const fire = await join('Asha', 'fire');
    await send(o, { text: 'Evacuate the east side', urgent: true });
    await send(o, { text: 'between us', to: [fire.id] });
    const late = await join('Meena', 'utility');
    const res = await request(app.app).get('/api/incidents/catchup').set('authorization', `Bearer ${late.token}`);
    const text = (res.body.entries as Array<{ text: string }>).map((e) => e.text).join('\n');
    expect(text).toContain('Evacuate the east side');
    expect(text).toContain('Asha joined as fire');
    expect(text).not.toContain('between us');
    expect((await request(app.app).get('/api/incidents/catchup')).status).toBe(401);
  });
});

describe('handover', () => {
  it('moves ownership and role to the successor, who can then run the incident', async () => {
    const { o, owner, join } = await scene();
    const day = await join('Day', 'management');
    const fire = await join('Asha', 'fire');
    expect((await fire.socket.emitWithAck('incident:handover', { to: day.id })).ok).toBe(false);
    expect((await o.socket.emitWithAck('incident:handover', { to: day.id, note: 'Tank 3 is the worry' })).ok).toBe(true);
    await settle();
    const byId = (id: string) => day.snapshot!.participants.find((p) => p.id === id)!;
    expect(byId(day.id)).toMatchObject({ isOwner: true, role: 'operator' });
    expect(byId(o.id)).toMatchObject({ isOwner: false, role: 'management' });
    expect(day.invite).toBe(owner.inviteToken);
    expect((await o.socket.emitWithAck('incident:end')).ok).toBe(false);
    expect((await o.socket.emitWithAck('incident:leave')).ok).toBe(true);
    expect((await day.socket.emitWithAck('incident:end')).ok).toBe(true);
  });
});

describe('the closed record', () => {
  it('is for the operator only, complete, without secrets, and accepts nothing more', async () => {
    const { o, owner, join } = await scene();
    const fire = await join('Asha', 'fire');
    fire.socket.emit('incident:share-position', { latitude: 18.5, longitude: 73.6, source: 'gps', sentAt: Date.now() });
    await send(o, { text: 'Pull back', urgent: true });
    await settle();
    expect((await review(owner.incidentId)).status).toBe(409);
    expect((await o.socket.emitWithAck('incident:end')).ok).toBe(true);
    expect((await review(owner.incidentId, 'wrong')).status).toBe(401);
    expect((await request(app.app).get(`/api/review/${owner.incidentId}`).set('authorization', `Bearer ${fire.token}`)).status).toBe(401);
    expect((await request(app.app).post(`/api/review/${owner.incidentId}`).set('x-operator-key', KEY).send({})).status).toBe(404);

    const body = (await review(owner.incidentId)).body as Review;
    expect(body.integrity).toMatchObject({ ok: true, entries: body.events.length });
    expect(body.entries.map((e) => e.category)).toEqual(expect.arrayContaining(['incident', 'people', 'messages', 'positions']));
    expect(body.events.at(-1)!.type).toBe('ended');
    expect(body.events.map((e) => e.at)).toEqual([...body.events.map((e) => e.at)].sort((a, b) => a - b));
    const raw = JSON.stringify(body);
    for (const secret of ['sessionHash', 'inviteToken', owner.inviteToken]) expect(raw).not.toContain(secret);
    expect(body.participants.find((p) => p.id === fire.id)?.name).toBe('Asha');
  });

  it('shows when it has been altered or cut short', async () => {
    const { o, owner } = await scene();
    await send(o, { text: 'the original words' });
    await o.socket.emitWithAck('incident:end');
    const path = join(dir, `${owner.incidentId}.jsonl`);
    const original = readFileSync(path, 'utf8');
    chmodSync(path, 0o644);

    writeFileSync(path, original.replace('the original words', 'different words'));
    expect((await review(owner.incidentId)).body.integrity).toMatchObject({ ok: false });

    writeFileSync(path, original.trimEnd().split('\n').slice(0, -2).join('\n') + '\n');
    expect((await review(owner.incidentId)).body.integrity.problem).toMatch(/sealed/);

    writeFileSync(path, original);
    expect((await review(owner.incidentId)).body.integrity.ok).toBe(true);
  });
});
