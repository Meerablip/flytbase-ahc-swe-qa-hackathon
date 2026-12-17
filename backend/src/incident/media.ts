import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express, { Router, type Request } from 'express';
import { canSee } from './board.js';
import type { IncidentStore } from './store.js';

/** Photos and voice notes only; nothing a browser would run. */
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/ogg', 'audio/mp4'];
const MAX_BYTES = 4 * 1024 * 1024;

const sessionToken = (req: Request): string => {
  const header = req.get('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : String(req.query.token ?? '');
};

export function mediaRouter(store: IncidentStore): Router {
  const r = Router();
  const memory = new Map<string, Buffer>();
  const root = store.dataDir() ? join(store.dataDir()!, 'media') : undefined;
  if (root) mkdirSync(root, { recursive: true });
  const file = (incidentId: string, id: string) => join(root!, `${incidentId}-${id}`);

  r.post('/', express.raw({ type: TYPES, limit: MAX_BYTES }), (req, res) => {
    const found = store.live(sessionToken(req));
    if (!found) return res.status(401).json({ error: 'no access' });
    const type = (req.get('content-type') ?? '').split(';')[0].trim();
    const id = req.get('x-media-id') ?? '';
    const body = req.body as Buffer;
    if (!TYPES.includes(type) || !Buffer.isBuffer(body) || body.length === 0) return res.status(415).json({ error: 'only photos and voice notes' });
    if (!/^[\w-]{8,64}$/.test(id)) return res.status(400).json({ error: 'x-media-id is required' });

    const { id: incidentId } = found.incident;
    const existing = store.content(incidentId)!.board.media.get(id);
    if (existing) {
      // A retried upload is fine; taking over someone else's id is not.
      return existing.by === found.participant.id ? res.json({ id }) : res.status(409).json({ error: 'id already used' });
    }
    if (root) writeFileSync(file(incidentId, id), body);
    else memory.set(`${incidentId}-${id}`, body);
    const media = { id, type, size: body.length, by: found.participant.id, sha256: createHash('sha256').update(body).digest('hex') };
    store.record(incidentId, 'media', found.participant.id, { media });
    res.status(201).json({ id });
  });

  r.get('/:id', (req, res) => {
    const found = store.live(sessionToken(req));
    if (!found) return res.status(401).json({ error: 'no access' });
    const { id: incidentId } = found.incident;
    const { board } = store.content(incidentId)!;
    const media = board.media.get(req.params.id);
    const me = found.participant.id;
    const visible = media && (media.by === me || [...board.posts.values()].some((p) => p.media?.id === media.id && canSee(p, me)));
    if (!media || !visible) return res.status(404).json({ error: 'not found' });
    res.set({ 'Content-Type': media.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    try {
      res.send(root ? readFileSync(file(incidentId, media.id)) : memory.get(`${incidentId}-${media.id}`));
    } catch {
      res.status(404).end();
    }
  });

  return r;
}
