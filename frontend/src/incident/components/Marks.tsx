import { MARKER_KINDS } from '@cockpit/protocol';
import type { LatLng, Marker, MarkerDraft, MarkerKind, Participant } from '@cockpit/protocol';
import { ago } from '../format';
import { directions, type LatLon } from '../geo';
import { nameOf } from './Feed';

/** A mark being drawn or edited. `naming` once its geometry is complete. */
export interface Draft extends MarkerDraft {
  naming: boolean;
}

export const shapeOf = (kind: MarkerKind) => MARKER_KINDS[kind].shape;
const NEEDED = { point: 1, line: 2, area: 3 } as const;

export const centreOf = (points: LatLng[]): LatLon => ({
  latitude: points.reduce((sum, p) => sum + p[0], 0) / points.length,
  longitude: points.reduce((sum, p) => sum + p[1], 0) / points.length,
});

/** Add a tapped point to the drawing. */
export function addPoint(draft: Draft, at: LatLng): Draft {
  const shape = shapeOf(draft.kind);
  return shape === 'point' ? { ...draft, points: [at], naming: true } : { ...draft, points: [...draft.points, at] };
}

interface ToolProps {
  draft: Draft;
  participants: Participant[];
  onChange: (draft: Draft | null) => void;
  onSave: (draft: Draft) => void;
}

export function MarkTool({ draft, participants, onChange, onSave }: ToolProps) {
  const shape = shapeOf(draft.kind);
  const enough = draft.points.length >= NEEDED[shape];
  const assigned = draft.assignedTo ?? [];

  if (!draft.naming) {
    return (
      <div className="map-tool" data-testid="mark-tool">
        <select
          value={draft.kind}
          onChange={(e) => onChange({ ...draft, kind: e.target.value as MarkerKind, points: [] })}
          disabled={(draft.baseVersion ?? 0) > 0}
          aria-label="What are you marking"
          data-testid="mark-kind"
        >
          {Object.entries(MARKER_KINDS).map(([kind, spec]) => (
            <option key={kind} value={kind}>
              {spec.name}
            </option>
          ))}
        </select>
        <span>{shape === 'point' ? 'Tap the spot' : `Tap the corners (${draft.points.length})`}</span>
        {shape !== 'point' && (
          <>
            <button type="button" className="btn-secondary" disabled={draft.points.length === 0} onClick={() => onChange({ ...draft, points: draft.points.slice(0, -1) })}>
              Undo
            </button>
            <button type="button" className="btn-primary" disabled={!enough} onClick={() => onChange({ ...draft, naming: true })} data-testid="mark-next">
              Next
            </button>
          </>
        )}
        <button type="button" className="btn-secondary" onClick={() => onChange(null)}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <form
      className="map-tool naming"
      data-testid="mark-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.label.trim()) onSave(draft);
      }}
    >
      <strong>{MARKER_KINDS[draft.kind].name}</strong>
      <input autoFocus required maxLength={40} value={draft.label} placeholder="Name, e.g. Tank 3" aria-label="Name" onChange={(e) => onChange({ ...draft, label: e.target.value })} data-testid="mark-label" />
      <input maxLength={200} value={draft.note ?? ''} placeholder="Note (optional)" aria-label="Note" onChange={(e) => onChange({ ...draft, note: e.target.value })} data-testid="mark-note" />
      <details open={draft.kind === 'sector'}>
        <summary>Assign to people ({assigned.length})</summary>
        {participants
          .filter((p) => p.status !== 'left')
          .map((p) => (
            <label key={p.id} className="check">
              <input
                type="checkbox"
                checked={assigned.includes(p.id)}
                onChange={(e) => onChange({ ...draft, assignedTo: e.target.checked ? [...assigned, p.id] : assigned.filter((id) => id !== p.id) })}
                data-testid={`assign-${p.id}`}
              />
              {p.name} <span className="muted">{p.role}</span>
            </label>
          ))}
      </details>
      <div className="row">
        <button type="submit" className="btn-primary" data-testid="mark-save">
          Save
        </button>
        <button type="button" className="btn-secondary" onClick={() => onChange(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface ListProps {
  markers: Marker[];
  participants: Participant[];
  me: Participant;
  now: number;
  myPosition: LatLon | null;
  selected: string | null;
  seenBy: (latitude: number, longitude: number) => string[];
  onShow: (marker: Marker) => void;
  onEdit: (marker: Marker, redraw: boolean) => void;
  onRemove: (marker: Marker) => void;
}

export function MarkList({ markers, participants, me, now, myPosition, selected, seenBy, onShow, onEdit, onRemove }: ListProps) {
  const sorted = [...markers].sort((a, b) => Number(a.removed) - Number(b.removed) || b.updatedAt - a.updatedAt);
  return (
    <ul className="feed" aria-label="Marked places">
      {sorted.map((m) => {
        const centre = centreOf(m.points);
        const seen = shapeOf(m.kind) === 'point' ? seenBy(centre.latitude, centre.longitude) : [];
        const canEdit = !m.removed && (m.createdBy === me.id || me.isOwner || me.role === 'commander');
        return (
          <li key={m.id} className={`post ${m.removed ? 'removed' : ''} ${selected === m.id ? 'selected' : ''}`} data-testid="place" data-marker={m.id} data-version={m.version}>
            <header>
              <strong>{m.label}</strong>
              <span className={`tag ${m.kind === 'nogo' || m.kind === 'boundary' || m.kind === 'hazard' ? 'tag-danger' : ''}`}>{MARKER_KINDS[m.kind].name}</span>
              {m.assignedTo.includes(me.id) && <span className="tag tag-warn">yours</span>}
            </header>
            {m.note && <p>{m.note}</p>}
            <p className="muted">
              {m.removed ? 'Removed' : m.version > 1 ? `Version ${m.version}, changed` : 'Added'} by {nameOf(participants, m.updatedBy)} {ago(now - m.updatedAt)} ago
              {m.removed ? '. It no longer applies.' : ''}
            </p>
            {m.assignedTo.length > 0 && <p className="muted">Assigned to {m.assignedTo.map((id) => nameOf(participants, id)).join(', ')}</p>}
            {!m.removed && (myPosition || seen.length > 0) && (
              <p className="muted">
                {myPosition ? `${directions(myPosition, centre)} of you` : ''}
                {seen.length > 0 ? ` · in view of ${seen.join(', ')} now` : ''}
              </p>
            )}
            {!m.removed && (
              <div className="row">
                <button type="button" onClick={() => onShow(m)}>
                  Show on map
                </button>
                {canEdit && (
                  <>
                    <button type="button" onClick={() => onEdit(m, false)} data-testid="place-edit">
                      Rename
                    </button>
                    <button type="button" onClick={() => onEdit(m, true)} data-testid="place-redraw">
                      Redraw
                    </button>
                    <button type="button" onClick={() => onRemove(m)} data-testid="place-remove">
                      Remove
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
      {markers.length === 0 && <li className="muted">Nothing marked yet. Use “Mark” under the map.</li>}
    </ul>
  );
}
