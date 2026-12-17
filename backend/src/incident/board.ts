import { randomBytes } from 'node:crypto';
import { MARKER_KINDS } from '@cockpit/protocol';
import type {
  Board,
  LatLng,
  Marker,
  MarkerDraft,
  Participant,
  ParticipantPosition,
  Post,
  PostDraft,
  RequestStatus,
  ViewSnapshot,
} from '@cockpit/protocol';
import { crosses, inside } from './geo.js';
import type { IncidentStore } from './store.js';

export type Result<T> = { ok: true; value: T; changed: boolean } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });
const done = <T>(value: T, changed = true) => ({ ok: true as const, value, changed });

const ID = /^[\w-]{8,64}$/;
const MAX_TEXT = 500;
const MAX_URGENT_TEXT = 200;
const MAX_POINTS = 100;

const validLatLng = (p: unknown): p is LatLng =>
  Array.isArray(p) && p.length === 2 && typeof p[0] === 'number' && typeof p[1] === 'number' && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;

export const canSee = (post: Post, participantId: string): boolean =>
  post.to === 'all' || post.from === participantId || post.recipients.includes(participantId);

function cleanView(v: unknown): ViewSnapshot | undefined {
  const view = v as ViewSnapshot | undefined;
  if (!view || typeof view.droneId !== 'string' || !validLatLng([view.latitude, view.longitude])) return undefined;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    droneId: view.droneId.slice(0, 32),
    droneName: String(view.droneName).slice(0, 40),
    latitude: view.latitude,
    longitude: view.longitude,
    height: n(view.height),
    heading: n(view.heading),
    capturedAt: n(view.capturedAt),
    freshness: ['live', 'delayed', 'stale', 'disconnected'].includes(view.freshness) ? view.freshness : 'unavailable',
  };
}

/** Messages, reports, requests and map marks. Every change goes into the incident record. */
export class BoardService {
  constructor(private store: IncidentStore) {}

  private open(incidentId: string, participantId: string) {
    const content = this.store.content(incidentId);
    const who = content?.participants.get(participantId);
    if (!content || !who || who.status === 'left' || content.incident.status !== 'active') return undefined;
    return { ...content, who };
  }

  private present(incidentId: string): Participant[] {
    return [...(this.store.content(incidentId)?.participants.values() ?? [])].filter((p) => p.status !== 'left');
  }

  board(incidentId: string, participantId: string): Omit<Board, 'cameras'> {
    const content = this.store.content(incidentId);
    if (!content) return { markers: [], posts: [] };
    return {
      markers: [...content.board.markers.values()],
      posts: [...content.board.posts.values()].filter((p) => canSee(p, participantId)),
    };
  }

  post(incidentId: string, postId: string): Post | undefined {
    return this.store.content(incidentId)?.board.posts.get(postId);
  }

  send(incidentId: string, participantId: string, draft: PostDraft): Result<Post> {
    const c = this.open(incidentId, participantId);
    if (!c) return fail('not_active');
    if (!draft || !ID.test(String(draft.id))) return fail('invalid id');
    const existing = c.board.posts.get(draft.id);
    // The same draft arriving again (double tap, retry after a lost reply) is one post.
    if (existing) return existing.from === participantId ? done(existing, false) : fail('id already used');

    if (!['message', 'report', 'request'].includes(draft.kind)) return fail('unknown kind');
    const urgent = draft.urgent === true;
    const text = typeof draft.text === 'string' ? draft.text.trim() : '';
    if (text.length > (urgent ? MAX_URGENT_TEXT : MAX_TEXT)) return fail(`too long: ${urgent ? MAX_URGENT_TEXT : MAX_TEXT} characters at most`);
    const media = draft.mediaId ? c.board.media.get(draft.mediaId) : undefined;
    if (draft.mediaId && media?.by !== participantId) return fail('attachment not found');
    const view = cleanView(draft.view);
    if (!text && !media && !view && draft.kind !== 'request') return fail('nothing to send');
    if (draft.kind === 'request' && draft.requestType !== 'look' && draft.requestType !== 'stay') return fail('unknown request');

    const present = this.present(incidentId);
    let recipients: string[];
    if (draft.to === 'all') recipients = present.map((p) => p.id).filter((id) => id !== participantId);
    else if (Array.isArray(draft.to)) {
      recipients = [...new Set(draft.to)].filter((id) => id !== participantId && present.some((p) => p.id === id));
      if (recipients.length === 0) return fail('choose at least one person');
    } else return fail('choose who to send to');

    const pinned = draft.place && validLatLng([draft.place.latitude, draft.place.longitude]) ? draft.place : undefined;
    const own = c.positions.get(participantId);
    const now = Date.now();
    const post: Post = {
      id: draft.id,
      kind: draft.kind,
      from: participantId,
      at: now,
      sentAt: Number.isFinite(draft.sentAt) ? Math.min(draft.sentAt, now) : now,
      to: draft.to === 'all' ? 'all' : 'people',
      recipients,
      text,
      urgent,
      place: pinned
        ? { latitude: pinned.latitude, longitude: pinned.longitude, source: 'pinned' }
        : own
          ? { latitude: own.latitude, longitude: own.longitude, source: 'sender' }
          : undefined,
      media: media ? { id: media.id, type: media.type, size: media.size } : undefined,
      view,
      request: draft.kind === 'request' ? { type: draft.requestType!, status: 'open', updatedAt: now } : undefined,
      receipts: {},
    };
    this.store.record(incidentId, 'post', participantId, { post });
    return done(this.post(incidentId, post.id)!);
  }

  receipt(incidentId: string, participantId: string, postId: string, kind: 'delivered' | 'ack'): Post | undefined {
    const c = this.open(incidentId, participantId);
    const post = c?.board.posts.get(postId);
    if (!post || post.from === participantId || !canSee(post, participantId)) return undefined;
    const have = post.receipts[participantId];
    if (kind === 'ack' ? have?.ackAt : have?.deliveredAt) return undefined;
    this.store.record(incidentId, 'receipt', participantId, { postId, kind });
    return post;
  }

  requestStatus(incidentId: string, participantId: string, body: { id?: unknown; status?: unknown; droneId?: unknown }): Result<Post> {
    const c = this.open(incidentId, participantId);
    if (!c) return fail('not_active');
    if (!c.who.isOwner && c.who.role !== 'operator') return fail('only the drone team can answer a request');
    const post = c.board.posts.get(String(body?.id));
    const status = body?.status as RequestStatus;
    if (!post?.request) return fail('no such request');
    if (!['accepted', 'declined', 'done'].includes(status)) return fail('unknown status');
    const droneId = typeof body.droneId === 'string' && body.droneId ? body.droneId.slice(0, 32) : undefined;
    if (post.request.status === status && (!droneId || post.request.droneId === droneId)) return done(post, false);
    this.store.record(incidentId, 'request', participantId, { postId: post.id, status, droneId });
    return done(post);
  }

  saveMarker(incidentId: string, participantId: string, draft: MarkerDraft): Result<Marker> {
    const c = this.open(incidentId, participantId);
    if (!c) return fail('not_active');
    if (!draft || !ID.test(String(draft.id))) return fail('invalid id');
    const spec = MARKER_KINDS[draft.kind];
    if (!spec) return fail('unknown kind of mark');
    const label = typeof draft.label === 'string' ? draft.label.trim() : '';
    if (!label || label.length > 40) return fail('a name of up to 40 characters is required');
    const points = draft.points;
    const need = { point: [1, 1], line: [2, MAX_POINTS], area: [3, MAX_POINTS] }[spec.shape];
    if (!Array.isArray(points) || points.length < need[0] || points.length > need[1] || !points.every(validLatLng)) {
      return fail(`a ${spec.shape} needs ${need[0] === need[1] ? need[0] : `at least ${need[0]}`} point(s)`);
    }
    const note = typeof draft.note === 'string' ? draft.note.trim().slice(0, 200) : '';
    const assignedTo = Array.isArray(draft.assignedTo) ? [...new Set(draft.assignedTo)].filter((id) => c.participants.has(id)) : [];

    const old = c.board.markers.get(draft.id);
    if (old) {
      const same = JSON.stringify([old.kind, old.label, old.note, old.points, old.assignedTo]) === JSON.stringify([draft.kind, label, note, points, assignedTo]);
      if (same && !old.removed) return done(old, false);
      if (old.createdBy !== participantId && !c.who.isOwner && c.who.role !== 'commander') {
        return fail('only its author, the owner or a commander can change this');
      }
      if (old.removed) return fail('it was removed');
      if (draft.baseVersion !== old.version) return fail('someone else changed it first; look again and retry');
    }
    const now = Date.now();
    const marker: Marker = {
      id: draft.id,
      kind: draft.kind,
      label,
      note,
      points,
      assignedTo,
      version: (old?.version ?? 0) + 1,
      createdBy: old?.createdBy ?? participantId,
      createdAt: old?.createdAt ?? now,
      updatedBy: participantId,
      updatedAt: now,
      removed: false,
    };
    this.store.record(incidentId, 'marker', participantId, { marker });
    return done(marker);
  }

  removeMarker(incidentId: string, participantId: string, id: string): Result<Marker> {
    const c = this.open(incidentId, participantId);
    const old = c?.board.markers.get(id);
    if (!c || !old) return fail('no such mark');
    if (old.removed) return done(old, false);
    if (old.createdBy !== participantId && !c.who.isOwner && c.who.role !== 'commander') {
      return fail('only its author, the owner or a commander can remove this');
    }
    const marker: Marker = { ...old, removed: true, version: old.version + 1, updatedBy: participantId, updatedAt: Date.now() };
    this.store.record(incidentId, 'marker', participantId, { marker });
    return done(marker);
  }

  /**
   * Warn when someone is inside a no-go area or has crossed a do-not-cross line.
   * `movedFrom` is given for the person who just moved.
   */
  checkBreaches(incidentId: string, movedFrom?: { participantId: string; position: ParticipantPosition }): Post[] {
    const content = this.store.content(incidentId);
    if (!content || content.incident.status !== 'active') return [];
    const raised: Post[] = [];
    const present = this.present(incidentId);
    const markers = [...content.board.markers.values()];

    for (const person of present) {
      const at = content.positions.get(person.id);
      if (!at) continue;
      const here: LatLng = [at.latitude, at.longitude];
      for (const m of markers) {
        if (m.kind === 'nogo') {
          const key = `${person.id}|${m.id}`;
          const isInside = !m.removed && inside(here, m.points);
          if (isInside === content.board.inside.has(key)) continue;
          this.store.record(incidentId, 'breach', 'system', { participantId: person.id, markerId: m.id, inside: isInside });
          if (isInside) raised.push(this.alert(incidentId, person, m, `${person.name} is inside no-go area “${m.label}”`, here));
        } else if (m.kind === 'boundary' && !m.removed && movedFrom?.participantId === person.id) {
          const before: LatLng = [movedFrom.position.latitude, movedFrom.position.longitude];
          if (crosses(before, here, m.points)) raised.push(this.alert(incidentId, person, m, `${person.name} crossed “${m.label}”`, here));
        }
      }
    }
    return raised;
  }

  /** An urgent warning to the person concerned and to those in charge. */
  private alert(incidentId: string, subject: Participant, marker: Marker, text: string, at: LatLng): Post {
    const now = Date.now();
    const post: Post = {
      id: randomBytes(16).toString('hex'),
      kind: 'alert',
      from: 'system',
      at: now,
      sentAt: now,
      to: 'people',
      recipients: this.present(incidentId)
        .filter((p) => p.id === subject.id || p.isOwner || p.role === 'commander')
        .map((p) => p.id),
      text,
      urgent: true,
      place: { latitude: at[0], longitude: at[1], source: 'sender' },
      markerId: marker.id,
      subject: subject.id,
      receipts: {},
    };
    this.store.record(incidentId, 'post', 'system', { post });
    return this.post(incidentId, post.id)!;
  }
}
