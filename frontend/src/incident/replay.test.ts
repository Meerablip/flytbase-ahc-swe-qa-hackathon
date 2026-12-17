import { describe, expect, it } from 'vitest';
import type { Marker, Post, RecordedEvent } from '@cockpit/protocol';
import { reachedAt, replay } from './replay';

let seq = 0;
const event = (at: number, type: string, actorId: string, data: Record<string, unknown> = {}): RecordedEvent => ({ seq: ++seq, at, type, actorId, data });

const marker = (id: string): Marker => ({ id, kind: 'hazard', label: id, note: '', points: [[1, 2]], assignedTo: [], version: 1, createdBy: 'o', createdAt: 0, updatedBy: 'o', updatedAt: 0, removed: false });
const post: Post = { id: 'p1', kind: 'message', from: 'o', at: 30, sentAt: 30, to: 'all', recipients: ['a'], text: 'pull back', urgent: true, receipts: {} };

const events = [
  event(0, 'created', 'o', { incident: { location: { latitude: 1, longitude: 2 }, radiusM: 100, areaVersion: 1 } }),
  event(5, 'connected', 'a'),
  event(10, 'marker', 'o', { marker: marker('early') }),
  event(20, 'disconnected', 'a'),
  event(25, 'marker', 'o', { marker: marker('missed') }),
  event(30, 'post', 'o', { post }),
  event(40, 'connected', 'a'),
  event(42, 'receipt', 'a', { postId: 'p1', kind: 'delivered' }),
  event(50, 'receipt', 'a', { postId: 'p1', kind: 'ack' }),
];

describe('replay', () => {
  it('shows everything as it stood at a moment', () => {
    expect(replay(events, 27).markers.map((m) => m.id)).toEqual(['early', 'missed']);
    expect(replay(events, 27).posts).toEqual([]);
    expect(replay(events, 45).posts[0].receipts.a).toEqual({ deliveredAt: 42 });
    expect(replay(events, 60).posts[0].receipts.a).toEqual({ deliveredAt: 42, ackAt: 50 });
  });

  it('shows what one person had: nothing that happened while they were cut off', () => {
    const then = replay(events, 35, 'a');
    expect(then.asOf).toBe(20);
    expect(then.markers.map((m) => m.id)).toEqual(['early']);
    expect(then.posts).toEqual([]);
    const later = replay(events, 45, 'a');
    expect(later.markers.map((m) => m.id)).toEqual(['early', 'missed']);
    expect(later.posts.map((p) => p.id)).toEqual(['p1']);
    expect(replay(events, 2, 'a').asOf).toBeNull();
  });

  it('says when a change reached someone, if it ever did', () => {
    expect(reachedAt(events, 'a', 10)).toBe(10);
    expect(reachedAt(events, 'a', 25)).toBe(40);
    expect(reachedAt(events, 'nobody', 10)).toBeNull();
  });
});
