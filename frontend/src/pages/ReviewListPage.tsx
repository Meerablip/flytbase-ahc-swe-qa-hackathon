import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { IncidentSummary } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { duration } from '../incident/format';

export function ReviewListPage() {
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ incidents: IncidentSummary[] }>('/api/review').then(
      (r) => setIncidents(r.incidents),
      (e: Error) => setError(e.message),
    );
  }, []);

  return (
    <div className="review-list">
      <header className="incident-top">
        <strong>Past incidents</strong>
        <Link to="/">Back to cockpit</Link>
      </header>
      {error && <p className="error">{error}</p>}
      {!incidents && !error && <p className="muted">Loading…</p>}
      {incidents?.length === 0 && <p className="muted">No incidents yet.</p>}
      <ul className="feed">
        {incidents?.map((i) => (
          <li key={i.id} className="post" data-testid="review-item">
            <header>
              <strong>{i.title}</strong>
              <span className="tag">{i.status === 'ended' ? 'closed' : 'still running'}</span>
            </header>
            <p className="muted">
              {new Date(i.startedAt).toLocaleString()} · {i.people} {i.people === 1 ? 'person' : 'people'}
              {i.endedAt ? ` · lasted ${duration(i.endedAt - i.startedAt)}` : ''}
            </p>
            {i.status === 'ended' && (
              <Link to={`/review/${i.id}`} data-testid="open-review">
                Open the record
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
