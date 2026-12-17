import type { Freshness, Participant, ParticipantPosition } from '@cockpit/protocol';
import { ago } from '../format';
import { FreshnessChip } from './FreshnessChip';

export interface PersonView {
  participant: Participant;
  position?: ParticipantPosition;
  state: Freshness;
  /** Metres from the incident location. */
  distance?: number;
  inArea: boolean;
  /** How long without moving, once past the threshold. */
  stillFor?: number;
}

interface Props {
  people: PersonView[];
  meId: string;
  offline: boolean;
  now: number;
  onFocus: (position: ParticipantPosition) => void;
}

export function PeoplePanel({ people, meId, offline, now, onFocus }: Props) {
  const present = people.filter((p) => p.participant.status !== 'left');
  return (
    <>
      <p className="muted" data-testid="people-count">
        {present.filter((p) => p.participant.status === 'connected').length} connected · {present.filter((p) => p.inArea).length} inside the area
      </p>
      <ul className="device-list">
        {people.map(({ participant: p, position, state, distance, inArea, stillFor }) => (
          <li key={p.id} className="device-row" data-testid="participant" data-participant={p.id}>
            <button className="person" disabled={!position || p.status === 'left'} onClick={() => position && onFocus(position)}>
              <span className="device-name">
                {p.name}
                {p.id === meId ? ' (you)' : ''}
              </span>
              <span className="device-sub">
                {p.role}
                {p.isOwner ? ' · owner' : ''}
                {p.status === 'left' && p.leftAt ? ` · left ${ago(now - p.leftAt)} ago` : ''}
              </span>
              {p.status !== 'left' && (
                <span className="person-where">
                  <FreshnessChip state={state} age={position ? now - position.receivedAt : undefined} testid="position-freshness" />
                  {position?.source === 'manual' && <span className="muted">placed on map {ago(now - position.sentAt)} ago</span>}
                  {!position && <span className="muted">no location shared</span>}
                  {distance !== undefined && <span className="muted">{Math.round(distance)} m from incident</span>}
                  {inArea && <span className="tag tag-danger">in area</span>}
                  {stillFor !== undefined && <span className="tag tag-warn">not moved {ago(stillFor)}</span>}
                </span>
              )}
            </button>
            <span className={`pill pill-${offline ? 'unknown' : p.status}`} data-testid="participant-status">
              {offline ? `last seen ${p.status}` : p.status}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
