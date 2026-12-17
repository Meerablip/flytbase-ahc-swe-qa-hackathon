import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PARTICIPANT_ROLES } from '@cockpit/protocol';
import type { IncidentSession, ParticipantRole } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { bug } from '../incident/bugs';
import { newId, sessions } from '../incident/session';

export function JoinPage() {
  const { inviteToken = '' } = useParams();
  const navigate = useNavigate();
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<ParticipantRole>('fire');
  const [joining, setJoining] = useState(false);
  const requestId = useRef(newId());

  useEffect(() => {
    const known = sessions.forInvite(inviteToken);
    if (known) return navigate(`/incident/${known.incidentId}`, { replace: true });
    apiFetch<{ title: string }>(`/api/incidents/invite/${encodeURIComponent(inviteToken)}`)
      .then((r) => setTitle(r.title))
      .catch((e: Error) => setError(e.message));
  }, [inviteToken, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setJoining(true);
    setError('');
    try {
      const session = await apiFetch<IncidentSession>('/api/incidents/join', {
        method: 'POST',
        body: { inviteToken, name, role, requestId: requestId.current },
      });
      sessions.save(session);
      sessions.rememberInvite(inviteToken, session.incidentId);
      navigate(`/incident/${session.incidentId}`, { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setJoining(false);
    }
  };

  return (
    <div className="centered">
      <form className="card" onSubmit={submit}>
        <h1>{title ?? 'Join incident'}</h1>
        {title && (
          <>
            <label>
              Your name
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus />
            </label>
            <label>
              Your role
              <select value={role} onChange={(e) => setRole(e.target.value as ParticipantRole)}>
                {PARTICIPANT_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn-primary" disabled={(joining && !bug('double-join')) || !name.trim()} data-testid="join-submit">
              {joining ? 'Joining…' : 'Join'}
            </button>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </div>
  );
}
