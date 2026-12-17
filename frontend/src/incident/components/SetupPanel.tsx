import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import type { DeviceInfo, Incident, Participant } from '@cockpit/protocol';
import { ago } from '../format';

interface Props {
  incident: Incident;
  participants: Participant[];
  me: Participant;
  droneIds: string[];
  fleet: DeviceInfo[];
  invite: string | null;
  offline: boolean;
  now: number;
  onRadius: (radiusM: number) => void;
  onMoveArea: () => void;
  onDrone: (droneId: string, included: boolean) => void;
  onLeave: () => void;
  onEnd: () => void;
  onHandover: (to: string, note: string) => void;
  onCatchUp: () => void;
}

function Invite({ link }: { link: string }) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void QRCode.toDataURL(link, { margin: 1, width: 220 }).then(setQr);
  }, [link]);
  return (
    <section className="panel">
      <h2>Invite</h2>
      <p className="muted">Anyone with this link can join this incident, and nothing else.</p>
      <input readOnly value={link} data-testid="invite-link" aria-label="Invite link" onFocus={(e) => e.target.select()} />
      <button className="btn-secondary" onClick={() => void navigator.clipboard?.writeText(link).then(() => setCopied(true))}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {qr && <img className="qr" src={qr} alt="QR code of the invite link" />}
      {/\/\/(localhost|127\.)/.test(link) && <p className="muted">This link only works on this computer. Open the app by its network address to invite phones.</p>}
    </section>
  );
}

function Handover({ me, participants, offline, onHandover }: Props) {
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const others = participants.filter((p) => p.id !== me.id && p.status !== 'left');
  const chosen = others.find((p) => p.id === to);
  return (
    <section className="panel stack">
      <h2>Shift change</h2>
      <p className="muted">
        {me.isOwner ? 'Pass on ownership: ending, inviting and choosing drones.' : 'Pass on command.'} You swap roles, and sectors assigned to you go with it.
      </p>
      <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Hand over to" data-testid="handover-to">
        <option value="">Choose a person…</option>
        {others.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.role})
          </option>
        ))}
      </select>
      <input value={note} maxLength={150} onChange={(e) => setNote(e.target.value)} placeholder="What they must know (optional)" aria-label="Handover note" data-testid="handover-note" />
      <button
        className="btn-secondary"
        disabled={offline || !chosen}
        onClick={() => chosen && window.confirm(`Hand over to ${chosen.name}?`) && (onHandover(to, note), setTo(''), setNote(''))}
        data-testid="handover"
      >
        Hand over
      </button>
    </section>
  );
}

export function SetupPanel(props: Props) {
  const { incident, me, offline, fleet, droneIds } = props;
  const canEdit = me.isOwner || me.role === 'commander';
  const [radius, setRadius] = useState(String(incident.radiusM));
  useEffect(() => setRadius(String(incident.radiusM)), [incident.radiusM]);
  const changedBy = props.participants.find((p) => p.id === incident.areaChangedBy)?.name ?? 'the owner';

  return (
    <>
      <button className="btn-secondary" onClick={props.onCatchUp} data-testid="open-catch-up">
        What has happened so far
      </button>
      <section className="panel">
        <h2>Affected area</h2>
        <p data-testid="area-info">
          Version {incident.areaVersion} · {incident.radiusM} m radius · set by {changedBy} {ago(props.now - incident.areaChangedAt)} ago
        </p>
        {canEdit && (
          <div className="row">
            <input type="number" min={10} max={5000} value={radius} aria-label="Radius in metres" data-testid="area-radius" onChange={(e) => setRadius(e.target.value)} />
            <button className="btn-secondary" disabled={offline} onClick={() => props.onRadius(Number(radius))} data-testid="area-apply">
              Set radius
            </button>
            <button className="btn-secondary" disabled={offline} onClick={props.onMoveArea} data-testid="area-move">
              Move on map
            </button>
          </div>
        )}
      </section>

      {me.isOwner && (
        <section className="panel">
          <h2>Drones in this incident</h2>
          {fleet.length === 0 && <p className="muted">No drones are reporting.</p>}
          {fleet.map((d) => (
            <label key={d.id} className="check">
              <input type="checkbox" checked={droneIds.includes(d.id)} disabled={offline} onChange={(e) => props.onDrone(d.id, e.target.checked)} data-testid={`include-${d.id}`} />
              {d.name}
            </label>
          ))}
        </section>
      )}

      {props.invite && <Invite link={props.invite} />}

      {canEdit && <Handover {...props} />}

      <section className="panel">
        {me.isOwner ? (
          <button className="btn-danger" disabled={offline} onClick={props.onEnd}>
            End incident
          </button>
        ) : (
          <button className="btn-danger" disabled={offline} onClick={props.onLeave}>
            Leave incident
          </button>
        )}
      </section>
    </>
  );
}
