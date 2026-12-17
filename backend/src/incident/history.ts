import { MARKER_KINDS } from '@cockpit/protocol';
import type { HistoryCategory, HistoryEntry, Marker, Post } from '@cockpit/protocol';
import { bug } from '../bugs.js';
import { canSee } from './board.js';
import type { RecordEvent } from './store.js';

/**
 * Turns the record into sentences. The review and the late joiner's catch-up
 * both read from here, so they never tell different stories.
 */
export function describe(events: readonly RecordEvent[]): HistoryEntry[] {
  const names = new Map<string, string>([['system', 'System']]);
  const posts = new Map<string, Post>();
  const markers = new Map<string, Marker>();
  const out: HistoryEntry[] = [];
  const name = (id: unknown) => names.get(String(id)) ?? 'someone';
  /** `drone-1` is what the machines call it; people say Drone 1. */
  const drone = (id: unknown) => String(id).replace(/^drone-/, 'Drone ');
  const dropped = new Set<string>();

  for (const e of events) {
    const d = e.data;
    const add = (category: HistoryCategory, text: string, more: Partial<HistoryEntry> = {}) =>
      out.push({ seq: e.seq, at: e.at, category, text, actorId: e.actorId, key: false, ...more });

    switch (e.type) {
      case 'created':
        add('incident', `Incident “${(d.incident as { title: string }).title}” started`, { key: true });
        break;
      case 'joined':
        // Later `joined` events for the same person are only new sessions.
        if (!d.name) break;
        names.set(e.actorId, d.name as string);
        add('people', `${d.name as string} joined as ${d.role as string}`);
        break;
      case 'connected':
        // The first connection is part of joining.
        if (dropped.delete(e.actorId)) add('people', `${name(e.actorId)} reconnected`);
        break;
      case 'disconnected':
        dropped.add(e.actorId);
        add('people', `${name(e.actorId)} lost connection`);
        break;
      case 'left':
        add('people', `${name(e.actorId)} left the incident`, { key: true });
        break;
      case 'ended':
        add('incident', `${name(e.actorId)} ended the incident`, { key: true });
        break;
      case 'handover':
        add('people', `${name(e.actorId)} handed over to ${name(d.to)}`, { key: true });
        break;
      case 'area':
        add('places', `${name(e.actorId)} changed the affected area (version ${d.version as number}, ${d.radiusM as number} m)`, { key: true });
        break;
      case 'drone_added':
        add('drones', `${drone(d.droneId)} added to the incident`);
        break;
      case 'drone_removed':
        add('drones', `${drone(d.droneId)} removed from the incident`, { key: true });
        break;
      case 'drone_status':
        add('drones', `${drone(d.deviceId)} is ${String(d.status).replace(/_/g, ' ')}`);
        break;
      case 'drone_position':
        add('positions', `${drone(d.deviceId)} position, ${Math.round(Number(d.height))} m up`);
        break;
      case 'position':
        add('positions', `${name(e.actorId)} position (${d.source === 'manual' ? 'placed on map' : 'GPS'})`);
        break;
      case 'alert':
        add('warnings', String(d.message), { key: d.level !== 'info' });
        break;
      case 'source':
        add('warnings', d.connected ? 'Drone data source connected' : 'Drone data source disconnected', { key: !d.connected });
        break;
      case 'marker': {
        const m = d.marker as Marker;
        const was = markers.get(m.id);
        markers.set(m.id, m);
        const what = `${MARKER_KINDS[m.kind].name.toLowerCase()} “${m.label}”`;
        const verb = m.removed ? 'removed' : was ? 'changed' : 'marked';
        const author = bug('record-author') && was ? m.createdBy : e.actorId;
        add('places', `${name(author)} ${verb} ${what}`, { key: true, markerId: m.id });
        break;
      }
      case 'post': {
        const post = d.post as Post;
        posts.set(post.id, post);
        const to = post.to === 'all' ? 'everyone' : post.recipients.map(name).join(', ');
        const attached = post.media ? (post.media.type.startsWith('audio/') ? ' [voice note]' : ' [picture]') : '';
        const quote = post.text ? `: “${post.text}”` : '';
        const text =
          post.kind === 'alert'
            ? `Warning: ${post.text}`
            : post.kind === 'request'
              ? `${name(post.from)} asked the drone team to ${post.request!.type === 'look' ? 'look at a place' : 'stay on them'}${quote}`
              : `${name(post.from)} to ${to}${post.urgent ? ' (urgent)' : ''}${quote}${attached}`;
        add(post.kind === 'alert' ? 'warnings' : 'messages', text, { key: post.urgent || post.kind === 'request' || Boolean(post.media), postId: post.id });
        break;
      }
      case 'receipt':
        add('receipts', `${name(e.actorId)} ${d.kind === 'ack' ? 'acknowledged' : 'received'} “${posts.get(String(d.postId))?.text || 'a message'}”`, {
          postId: String(d.postId),
        });
        break;
      case 'request':
        add('messages', `${name(e.actorId)} marked a request ${String(d.status)}`, { key: true, postId: String(d.postId) });
        break;
      case 'camera':
        add('messages', `${name(e.actorId)} ${d.on ? 'started' : 'stopped'} sharing live video`);
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * What a participant may be told about the past: the key moments, and only the
 * messages they are allowed to see.
 */
export function catchUp(events: readonly RecordEvent[], participantId: string): HistoryEntry[] {
  const hidden = new Set<string>();
  for (const e of events) {
    if (e.type !== 'post') continue;
    const post = e.data.post as Post;
    if (!canSee(post, participantId)) hidden.add(post.id);
  }
  return describe(events).filter((h) => {
    if (h.postId && hidden.has(h.postId)) return false;
    if (h.category === 'positions' || h.category === 'receipts') return false;
    return h.key || h.category === 'drones' || (h.category === 'people' && !/reconnected|lost connection/.test(h.text));
  });
}

/** The events as a reviewer may have them: everything except the secrets that grant access. */
export function withoutSecrets(events: readonly RecordEvent[]) {
  return events.map(({ seq, at, type, actorId, data }) => {
    const { sessionHash: _s, requestId: _r, inviteToken: _i, ...rest } = data;
    return { seq, at, type, actorId, data: rest };
  });
}
