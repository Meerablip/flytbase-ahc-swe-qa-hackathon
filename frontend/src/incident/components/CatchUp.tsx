import { useEffect, useState } from 'react';
import { MARKER_KINDS } from '@cockpit/protocol';
import type { HistoryEntry, Incident, Marker, Participant, Post } from '@cockpit/protocol';
import { config } from '../../config';
import { ago, label } from '../format';
import { nameOf } from './Feed';

interface Props {
  incident: Incident;
  participants: Participant[];
  markers: Marker[];
  posts: Post[];
  drones: Array<{ id: string; name: string; status: string }>;
  token: string;
  now: number;
  onClose: () => void;
}

/** For someone who has just arrived: what is true now, then how it got that way. */
export function CatchUp({ incident, participants, markers, posts, drones, token, now, onClose }: Props) {
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  useEffect(() => {
    fetch(`${config.apiUrl}/api/incidents/catchup`, { headers: { authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(
        (r: { entries: HistoryEntry[] }) => setHistory(r.entries),
        () => setHistory([]),
      );
  }, [token]);

  const present = participants.filter((p) => p.status !== 'left');
  const inCharge = present.filter((p) => p.isOwner || p.role === 'commander');
  const rules = markers.filter((m) => !m.removed);
  const requests = posts.filter((p) => p.request && (p.request.status === 'open' || p.request.status === 'accepted'));
  const recent = posts
    .filter((p) => (p.urgent && now - p.at < 30 * 60_000) || p.media || p.view)
    .sort((a, b) => b.at - a.at)
    .slice(0, 6);

  return (
    <div className="catch-up" role="dialog" aria-modal="true" aria-label="What has happened so far" data-testid="catch-up">
      <div className="catch-up-body">
        <h1>What has happened so far</h1>
        <p>
          <strong>{incident.title}</strong> has been running for {ago(now - incident.startedAt)}. The affected area is {incident.radiusM} m across the
          centre{incident.areaVersion > 1 ? `, and has changed ${incident.areaVersion - 1} time(s)` : ''}.
        </p>
        <h2>Right now</h2>
        <ul>
          <li>In charge: {inCharge.map((p) => `${p.name} (${p.isOwner ? 'owner' : p.role})`).join(', ') || 'nobody'}</li>
          <li>{present.filter((p) => p.status === 'connected').length} of {present.length} people connected</li>
          {drones.map((d) => (
            <li key={d.id}>
              {d.name}: {label(d.status)}
            </li>
          ))}
          {rules.map((m) => (
            <li key={m.id} className={m.kind === 'nogo' || m.kind === 'boundary' || m.kind === 'hazard' ? 'danger' : ''}>
              {MARKER_KINDS[m.kind].name}: {m.label}
              {m.note ? ` (${m.note})` : ''}
            </li>
          ))}
          {requests.map((p) => (
            <li key={p.id}>
              {nameOf(participants, p.from)} is asking the drone team: {p.text || (p.request!.type === 'look' ? 'look at a place' : 'stay on them')}
            </li>
          ))}
        </ul>
        {recent.length > 0 && (
          <>
            <h2>Worth reading</h2>
            <ul>
              {recent.map((p) => (
                <li key={p.id} className={p.urgent ? 'danger' : ''}>
                  {nameOf(participants, p.from)}, {ago(now - p.at)} ago: {p.text || (p.media ? 'shared an attachment' : 'shared a drone view')}
                </li>
              ))}
            </ul>
          </>
        )}
        <h2>How it got here</h2>
        {!history && <p className="muted">Loading…</p>}
        <ol data-testid="catch-up-history">
          {history?.map((h) => (
            <li key={h.seq}>
              <span className="muted">{new Date(h.at).toLocaleTimeString()}</span> {h.text}
            </li>
          ))}
        </ol>
        <button className="btn-primary" autoFocus onClick={onClose} data-testid="catch-up-close">
          Show me the live picture
        </button>
      </div>
    </div>
  );
}
