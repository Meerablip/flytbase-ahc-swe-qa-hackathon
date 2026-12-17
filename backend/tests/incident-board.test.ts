import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import type { Board, Marker, Post } from '@cockpit/protocol';
import { createApp } from '../src/app';
import { IncidentStore } from '../src/incident/store';

const KEY = 'test-key';
const dir = mkdtempSync(join(tmpdir(), 'board-'));
let app: ReturnType<typeof createApp>;
let url = '';
const open: Client[] = [];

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
  open.forEach((c) => c.socket.close());
  app.io.close();
  app.httpServer.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Client {
  socket: Socket;
  id: string;
  token: string;
  board: Board | null;
  posts: Map<string, Post>;
  markers: Map<string, Marker>;
  cameras: string[];
}

function connect(token: string, id: string): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = ioc(`${url}/incident`, { auth: { token }, transports: ['websocket'], reconnection: false });
    const c: Client = { socket, id, token, board: null, posts: new Map(), markers: new Map(), cameras: [] };
    open.push(c);
    socket.on('incident:post', (p: Post) => c.posts.set(p.id, p));
    socket.on('incident:marker', (m: Marker) => c.markers.set(m.id, m));
    socket.on('incident:cameras', (ids: string[]) => (c.cameras = ids));
    socket.once('incident:board', (b: Board) => {
      c.board = b;
      resolve(c);
    });
    socket.on('connect_error', reject);
  });
}

async function scene(...roles: string[]) {
  const owner = (
    await request(app.app)
      .post('/api/incidents')
      .set('x-operator-key', KEY)
      .send({ title: 'Fire', ownerName: 'Owner', location: { latitude: 18.5, longitude: 73.6 } })
  ).body as { inviteToken: string; sessionToken: string; participantId: string; incidentId: string };
  const join = async (role: string, name = role) => {
    const s = (await request(app.app).post('/api/incidents/join').send({ inviteToken: owner.inviteToken, name, role, requestId: `${role}-${name}` }))
      .body as { sessionToken: string; participantId: string };
    return connect(s.sessionToken, s.participantId);
  };
  const o = await connect(owner.sessionToken, owner.participantId);
  const others: Client[] = [];
  for (const role of roles) others.push(await join(role));
  return { incidentId: owner.incidentId, o, others, join };
}

let n = 0;
const newId = () => `id-${String(++n).padStart(10, '0')}`;
const message = (over: Record<string, unknown> = {}) => ({ id: newId(), kind: 'message', to: 'all', text: 'hello', sentAt: Date.now(), ...over });
const send = (c: Client, draft: unknown) => c.socket.emitWithAck('incident:send', draft);
const settle = () => new Promise((r) => setTimeout(r, 80));

describe('messages', () => {
  it('keeps each incident to itself and refuses a message with nobody to receive it', async () => {
    const { others } = await scene('fire', 'police');
    const [fire, police] = others;
    const other = await scene('site');
    const draft = message({ text: 'for this incident' });
    expect((await send(police, draft)).ok).toBe(true);
    await settle();
    expect(fire.posts.get(draft.id)?.text).toBe('for this incident');
    expect(other.o.posts.size + other.others[0].posts.size).toBe(0);
    expect((await send(police, message({ to: [police.id] }))).ok).toBe(false);
    expect((await send(police, message({ to: [other.o.id] }))).ok).toBe(false);
  });

  it('keeps a direct message from people it was not sent to', async () => {
    const { o, others } = await scene('fire', 'police');
    const [fire, police] = others;
    const draft = message({ to: [fire.id] });
    await send(o, draft);
    await settle();
    expect(fire.posts.has(draft.id)).toBe(true);
    expect(police.posts.has(draft.id)).toBe(false);
    const rejoined = await connect(police.token, police.id);
    expect(rejoined.board!.posts.some((p) => p.id === draft.id)).toBe(false);
  });

  it('records a retried send once and refuses another person reusing its id', async () => {
    const { o, others } = await scene('fire');
    const draft = message();
    expect((await send(o, draft)).ok).toBe(true);
    expect((await send(o, draft)).ok).toBe(true);
    expect((await send(others[0], draft)).ok).toBe(false);
    const again = await connect(o.token, o.id);
    expect(again.board!.posts.filter((p) => p.id === draft.id)).toHaveLength(1);
    expect(again.board!.posts[0].from).toBe(o.id);
  });

  it('shows the author who received and who acknowledged', async () => {
    const { o, others } = await scene('fire', 'police');
    const [fire] = others;
    const draft = message({ urgent: true, text: 'Pull back' });
    await send(o, draft);
    await settle();
    expect(o.posts.get(draft.id)!.recipients).toHaveLength(2);
    fire.socket.emit('incident:receipt', { ids: [draft.id], kind: 'delivered' });
    await settle();
    expect(o.posts.get(draft.id)!.receipts[fire.id].deliveredAt).toBeTypeOf('number');
    expect(o.posts.get(draft.id)!.receipts[fire.id].ackAt).toBeUndefined();
    fire.socket.emit('incident:receipt', { ids: [draft.id], kind: 'ack' });
    await settle();
    expect(o.posts.get(draft.id)!.receipts[fire.id].ackAt).toBeTypeOf('number');
    expect(Object.keys(o.posts.get(draft.id)!.receipts)).toEqual([fire.id]);
  });

  it('lets only the drone team answer a request', async () => {
    const { o, others } = await scene('fire');
    const [fire] = others;
    const draft = message({ kind: 'request', requestType: 'look', text: 'behind C', place: { latitude: 18.5, longitude: 73.6 } });
    await send(fire, draft);
    expect((await fire.socket.emitWithAck('incident:request-status', { id: draft.id, status: 'accepted' })).ok).toBe(false);
    expect((await o.socket.emitWithAck('incident:request-status', { id: draft.id, status: 'accepted', droneId: 'drone-1' })).ok).toBe(true);
    await settle();
    expect(fire.posts.get(draft.id)!.request).toMatchObject({ status: 'accepted', droneId: 'drone-1', handledBy: o.id });
  });
});

describe('marks on the map', () => {
  const square = [
    [18.501, 73.599],
    [18.501, 73.601],
    [18.503, 73.601],
    [18.503, 73.599],
  ];

  it('versions edits, rejects edits of an old version and others without the right', async () => {
    const { others } = await scene('fire', 'police', 'commander');
    const [fire, police, commander] = others;
    const draft = { id: newId(), kind: 'hazard', label: 'Tank 3', points: [[18.5, 73.6]] };
    const save = (c: Client, over: object = {}) => c.socket.emitWithAck('incident:save-marker', { ...draft, ...over });
    expect((await save(fire)).ok).toBe(true);
    expect((await save(fire)).ok).toBe(true); // a retry changes nothing
    expect((await save(police, { label: 'Tank 4', baseVersion: 1 })).ok).toBe(false);
    expect((await save(commander, { label: 'Tank 4', baseVersion: 1 })).ok).toBe(true);
    expect((await save(fire, { label: 'Tank 5', baseVersion: 1 })).ok).toBe(false);
    await settle();
    expect(police.markers.get(draft.id)).toMatchObject({ label: 'Tank 4', version: 2, updatedBy: commander.id, createdBy: fire.id });
    expect((await commander.socket.emitWithAck('incident:remove-marker', draft.id)).ok).toBe(true);
    await settle();
    expect(police.markers.get(draft.id)).toMatchObject({ removed: true, version: 3 });
  });

  it('warns the person and those in charge when someone is inside a no-go area or crosses a line', async () => {
    const { o, others } = await scene('fire', 'police', 'commander');
    const [fire, police, commander] = others;
    const move = async (latitude: number, longitude = 73.6) => {
      fire.socket.emit('incident:share-position', { latitude, longitude, source: 'gps', sentAt: Date.now() });
      await settle();
    };
    const alerts = (c: Client) => [...c.posts.values()].filter((p) => p.kind === 'alert');
    await move(18.5);
    await commander.socket.emitWithAck('incident:save-marker', { id: newId(), kind: 'nogo', label: 'Fire zone', points: square });
    await settle();
    expect(alerts(fire)).toHaveLength(0);
    await move(18.502);
    expect(alerts(fire)).toHaveLength(1);
    expect(alerts(commander)).toHaveLength(1);
    expect(alerts(o)).toHaveLength(1);
    expect(alerts(police)).toHaveLength(0);
    await move(18.5021);
    expect(alerts(fire)).toHaveLength(1); // still inside: said once
    await move(18.5);
    await move(18.502);
    expect(alerts(fire)).toHaveLength(2);

    await commander.socket.emitWithAck('incident:save-marker', { id: newId(), kind: 'boundary', label: 'Access road', points: [[18.4995, 73.59], [18.4995, 73.61]] });
    await move(18.5);
    await move(18.499);
    expect(alerts(fire).some((a) => a.text.includes('crossed “Access road”'))).toBe(true);
  });
});

describe('attachments and cameras', () => {
  const upload = (token: string, id: string, type = 'image/jpeg') =>
    request(app.app).post('/api/incidents/media').set('authorization', `Bearer ${token}`).set('x-media-id', id).set('content-type', type).send(Buffer.from('picture'));
  const fetchMedia = (token: string, id: string) => request(app.app).get(`/api/incidents/media/${id}?token=${token}`);

  it('serves a photo only to those who may see the message it is on, until the end', async () => {
    const { o, others } = await scene('fire', 'police');
    const [fire, police] = others;
    const id = newId();
    expect((await upload(fire.token, id, 'text/html')).status).toBe(415);
    expect((await upload('nope', id)).status).toBe(401);
    expect((await upload(fire.token, id)).status).toBe(201);
    expect((await upload(police.token, id)).status).toBe(409);
    expect((await send(police, message({ mediaId: id }))).ok).toBe(false); // not theirs
    expect((await send(fire, message({ to: [o.id], mediaId: id }))).ok).toBe(true);
    expect((await fetchMedia(o.token, id)).status).toBe(200);
    expect((await fetchMedia(police.token, id)).status).toBe(404);
    expect((await o.socket.emitWithAck('incident:end')).ok).toBe(true);
    expect((await fetchMedia(o.token, id)).status).toBe(401);
  });

  it('lets a phone publish only its own camera and only members watch it', async () => {
    const { others } = await scene('fire', 'police');
    const [fire, police] = others;
    const { others: outsiders } = await scene('site');
    const auth = (action: string, path: string, token: string) =>
      request(app.app).post('/api/video-auth').send({ action, path, token, ip: '172.18.0.1' }).then((r) => r.status);
    expect(await auth('publish', `cam-${fire.id}`, fire.token)).toBe(200);
    expect(await auth('publish', `cam-${fire.id}`, police.token)).toBe(401);
    expect(await auth('publish', `cam-${fire.id}`, KEY)).toBe(401);
    expect(await auth('read', `cam-${fire.id}`, police.token)).toBe(200);
    expect(await auth('read', `cam-${fire.id}`, outsiders[0].token)).toBe(401);
    fire.socket.emit('incident:camera', true);
    await settle();
    expect(police.cameras).toEqual([fire.id]);
    fire.socket.close();
    await settle();
    expect(police.cameras).toEqual([]);
  });

  it('rebuilds everything shared from the record after a restart', async () => {
    const { incidentId, o, others } = await scene('fire');
    const draft = message({ text: 'persist me' });
    await send(o, draft);
    others[0].socket.emit('incident:receipt', { ids: [draft.id], kind: 'ack' });
    const mark = { id: newId(), kind: 'staging', label: 'Gate B', points: [[18.5, 73.6]] };
    await o.socket.emitWithAck('incident:save-marker', mark);
    await settle();
    const reloaded = new IncidentStore(dir).content(incidentId)!.board;
    expect(reloaded.posts.get(draft.id)).toMatchObject({ text: 'persist me' });
    expect(reloaded.posts.get(draft.id)!.receipts[others[0].id].ackAt).toBeTypeOf('number');
    expect(reloaded.markers.get(mark.id)).toMatchObject({ label: 'Gate B', version: 1 });
  });
});
