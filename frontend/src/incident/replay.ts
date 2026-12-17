import type { Incident, Marker, Post, RecordedEvent } from '@cockpit/protocol';

export interface ReplayPoint {
  latitude: number;
  longitude: number;
  at: number;
}

export interface Scene {
  /** The moment the picture dates from: earlier than asked for if the viewer was cut off. */
  asOf: number | null;
  area: Pick<Incident, 'location' | 'radiusM' | 'areaVersion'> | null;
  people: Array<ReplayPoint & { id: string; trail: Array<[number, number]> }>;
  drones: Array<ReplayPoint & { id: string; height: number; status: string }>;
  markers: Marker[];
  posts: Post[];
}

/** When this person's screen was connected: from each `connected` to the next loss. */
function connections(events: readonly RecordedEvent[], personId: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let since: number | null = null;
  for (const e of events) {
    if (e.type === 'connected' && e.actorId === personId) since ??= e.at;
    const lost = e.type === 'ended' || ((e.type === 'disconnected' || e.type === 'left') && e.actorId === personId);
    if (lost && since !== null) {
      spans.push([since, e.at]);
      since = null;
    }
  }
  if (since !== null) spans.push([since, Number.POSITIVE_INFINITY]);
  return spans;
}

/** When something that changed at `at` reached this person's screen, or null if it never did. */
export function reachedAt(events: readonly RecordedEvent[], personId: string, at: number): number | null {
  for (const [from, to] of connections(events, personId)) {
    if (at >= from && at <= to) return at;
    if (from > at) return from;
  }
  return null;
}

/**
 * The incident as it stood at `time`. With `viewerId`, as that person had it:
 * the world frozen at their last connection, and only messages that had arrived.
 */
export function replay(events: readonly RecordedEvent[], time: number, viewerId: string | null = null): Scene {
  let asOf: number | null = time;
  if (viewerId) {
    asOf = null;
    for (const [from, to] of connections(events, viewerId)) if (from <= time) asOf = Math.min(to, time);
  }

  let area: Scene['area'] = null;
  const people = new Map<string, Scene['people'][number]>();
  const drones = new Map<string, Scene['drones'][number]>();
  const markers = new Map<string, Marker>();
  const posts = new Map<string, Post>();
  const delivered = new Set<string>();

  for (const e of events) {
    if (e.at > time) break;
    const d = e.data;
    // Messages travel by their receipts, not by the state of the connection.
    if (e.type === 'post') posts.set((d.post as Post).id, { ...(d.post as Post), receipts: {} });
    if (e.type === 'receipt') {
      const post = posts.get(d.postId as string);
      if (post) {
        const receipt = (post.receipts[e.actorId] ??= {});
        receipt.deliveredAt ??= e.at;
        if (d.kind === 'ack') receipt.ackAt ??= e.at;
        if (e.actorId === viewerId) delivered.add(post.id);
      }
    }
    if (e.type === 'request') {
      const request = posts.get(d.postId as string)?.request;
      if (request) posts.get(d.postId as string)!.request = { ...request, status: d.status as typeof request.status, handledBy: e.actorId, updatedAt: e.at };
    }
    if (asOf === null || e.at > asOf) continue;

    if (e.type === 'created') {
      const i = d.incident as Incident;
      area = { location: i.location, radiusM: i.radiusM, areaVersion: i.areaVersion };
    } else if (e.type === 'area') {
      area = { location: { latitude: d.latitude as number, longitude: d.longitude as number }, radiusM: d.radiusM as number, areaVersion: d.version as number };
    } else if (e.type === 'position') {
      const at: [number, number] = [d.latitude as number, d.longitude as number];
      const trail = [...(people.get(e.actorId)?.trail ?? []), at].slice(-60);
      people.set(e.actorId, { id: e.actorId, latitude: at[0], longitude: at[1], at: e.at, trail });
    } else if (e.type === 'left') {
      people.delete(e.actorId);
    } else if (e.type === 'drone_position' || e.type === 'drone_status') {
      const id = d.deviceId as string;
      const have = drones.get(id);
      if (e.type === 'drone_status') {
        if (have) drones.set(id, { ...have, status: d.status as string });
        else drones.set(id, { id, status: d.status as string, latitude: NaN, longitude: NaN, height: 0, at: e.at });
      } else {
        drones.set(id, { id, status: have?.status ?? 'unknown', latitude: d.latitude as number, longitude: d.longitude as number, height: d.height as number, at: e.at });
      }
    } else if (e.type === 'drone_removed') {
      drones.delete(d.droneId as string);
    } else if (e.type === 'marker') {
      const m = d.marker as Marker;
      markers.set(m.id, m);
    }
  }

  return {
    asOf,
    area,
    people: [...people.values()],
    drones: [...drones.values()].filter((d) => Number.isFinite(d.latitude)),
    markers: [...markers.values()].filter((m) => !m.removed),
    posts: [...posts.values()].filter((p) => !viewerId || p.from === viewerId || delivered.has(p.id)),
  };
}
