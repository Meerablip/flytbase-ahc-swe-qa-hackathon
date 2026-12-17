import { Router, type RequestHandler } from 'express';
import { PARTICIPANT_ROLES } from '@cockpit/protocol';
import type { ParticipantRole } from '@cockpit/protocol';
import type { IncidentStore } from './store.js';

const text = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && s.length <= max ? s : null;
};

export function incidentRouter(store: IncidentStore, requireOperator: RequestHandler): Router {
  const r = Router();

  r.post('/', requireOperator, (req, res) => {
    const title = text(req.body?.title, 80);
    const ownerName = text(req.body?.ownerName, 40);
    const { latitude, longitude } = req.body?.location ?? {};
    if (!title || !ownerName) return res.status(400).json({ error: 'title and ownerName are required' });
    if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) {
      return res.status(400).json({ error: 'location with latitude and longitude is required' });
    }
    const droneIds = Array.isArray(req.body?.droneIds)
      ? (req.body.droneIds as unknown[]).filter((d): d is string => typeof d === 'string' && /^[\w-]{1,32}$/.test(d)).slice(0, 50)
      : [];
    res.status(201).json(store.create(title, ownerName, { latitude, longitude }, droneIds));
  });

  r.get('/invite/:token', (req, res) => {
    const incident = store.findByInvite(req.params.token);
    if (!incident) return res.status(404).json({ error: 'This invite link is not valid' });
    if (incident.status !== 'active') return res.status(410).json({ error: 'This incident has ended' });
    res.json({ title: incident.title, startedAt: incident.startedAt });
  });

  r.post('/join', (req, res) => {
    const name = text(req.body?.name, 40);
    const requestId = text(req.body?.requestId, 64);
    const inviteToken = text(req.body?.inviteToken, 64);
    const role = req.body?.role as ParticipantRole;
    if (!name || !requestId || !inviteToken || !PARTICIPANT_ROLES.includes(role)) {
      return res.status(400).json({ error: 'inviteToken, name, role and requestId are required' });
    }
    const session = store.join(inviteToken, name, role, requestId);
    if (!session) return res.status(410).json({ error: 'This invite link no longer works' });
    res.status(201).json(session);
  });

  return r;
}
