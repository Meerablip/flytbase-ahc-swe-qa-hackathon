import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router, type RequestHandler } from 'express';
import type { IncidentStore } from './store.js';
import { catchUp, describe, withoutSecrets } from './history.js';

/** What a participant in a live incident may read about its past. */
export function catchUpRouter(store: IncidentStore): Router {
  const r = Router();
  r.get('/', (req, res) => {
    const header = req.get('authorization') ?? '';
    const found = store.live(header.startsWith('Bearer ') ? header.slice(7) : '');
    if (!found) return res.status(401).json({ error: 'no access' });
    res.json({ entries: catchUp(store.events(found.incident.id), found.participant.id) });
  });
  return r;
}

/**
 * The closed record, for the operator only: once an incident ends, nobody
 * outside the operator sees anything from it. There is nothing here that writes.
 */
export function reviewRouter(store: IncidentStore, requireOperator: RequestHandler): Router {
  const r = Router();
  r.use(requireOperator);

  r.get('/', (_req, res) => res.json({ incidents: store.list() }));

  r.get('/:id', (req, res) => {
    const snapshot = store.snapshot(req.params.id);
    if (!snapshot) return res.status(404).json({ error: 'No such incident' });
    if (snapshot.incident.status !== 'ended') return res.status(409).json({ error: 'This incident is still running' });
    const events = store.events(req.params.id);
    res.set('Cache-Control', 'no-store').json({
      incident: snapshot.incident,
      participants: snapshot.participants,
      entries: describe(events),
      events: withoutSecrets(events),
      integrity: store.verify(req.params.id),
    });
  });

  r.get('/:id/media/:mediaId', (req, res) => {
    const content = store.content(req.params.id);
    const media = content?.board.media.get(req.params.mediaId);
    if (!content || !media || content.incident.status !== 'ended' || !store.dataDir()) return res.status(404).json({ error: 'not found' });
    res.set({ 'Content-Type': media.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    try {
      res.send(readFileSync(join(store.dataDir()!, 'media', `${req.params.id}-${media.id}`)));
    } catch {
      res.status(404).end();
    }
  });

  return r;
}
