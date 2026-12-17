import { beforeEach, describe, expect, it } from 'vitest';
import { freshness } from '@cockpit/protocol';
import { useLiveStore } from './store';

const item = (sentAt: number, value: number) => ({
  deviceId: 'drone-1',
  attribute: 'battery',
  payload: { percent: value },
  sentAt,
  deliveredAt: sentAt,
});
const shown = () => useLiveStore.getState().telemetry['drone-1/battery'].payload;

describe('live store', () => {
  beforeEach(() => useLiveStore.getState().reset());

  it('never lets an older value replace a newer one', () => {
    const s = useLiveStore.getState();
    s.applyTelemetry(item(2000, 50), 2000);
    s.applyTelemetry(item(1000, 90), 2100);
    expect(shown()).toEqual({ percent: 50 });
    s.load({ drones: [], telemetry: [item(1500, 70)], alerts: [], positions: [], sourceConnected: true, stillAfterMs: 1, serverTime: 0 });
    expect(shown()).toEqual({ percent: 50 });
  });

  it('keeps one copy of an alert that arrives twice', () => {
    const alert = { deviceId: 'drone-1', attribute: 'alerts', payload: { code: 'X', level: 'info', message: 'm', timestamp: 5 }, sentAt: 5, deliveredAt: 5 };
    useLiveStore.getState().applyTelemetry(alert, 5);
    useLiveStore.getState().applyTelemetry(alert, 6);
    expect(useLiveStore.getState().alerts).toHaveLength(1);
  });
});

describe('freshness', () => {
  const at = (now: number, sentAt: number, receivedAt: number, connected = true) =>
    freshness('telemetry', { now, sentAt, receivedAt, connected });

  it('goes live, delayed, stale', () => {
    expect(at(1000, 1000, 1000)).toBe('live');
    expect(at(4000, 1000, 1000)).toBe('delayed');
    expect(at(6001, 1000, 1000)).toBe('stale');
  });
  it('is delayed while updating behind, even by a lot', () => {
    expect(at(10_000, 8000, 10_000)).toBe('delayed');
    expect(at(60_000, 30_000, 60_000)).toBe('delayed');
  });
  it('does not call an old replayed value delayed for long', () => {
    expect(at(64_000, 1000, 61_000)).toBe('stale');
  });
  it('is disconnected or unavailable when it cannot know', () => {
    expect(at(1000, 1000, 1000, false)).toBe('disconnected');
    expect(freshness('telemetry', { now: 1, connected: true })).toBe('unavailable');
  });
});
