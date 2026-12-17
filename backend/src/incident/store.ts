import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncidentSummary, Incident, IncidentSnapshot, Integrity, Participant, ParticipantPosition, ParticipantRole, PositionReport } from '@cockpit/protocol';
import { bug } from '../bugs.js';
import { applyBoard, emptyBoard, type BoardState } from './boardState.js';
import { distanceM } from './geo.js';

export interface RecordEvent {
  seq: number;
  at: number;
  type:
    | 'created'
    | 'joined'
    | 'connected'
    | 'disconnected'
    | 'left'
    | 'ended'
    | 'area'
    | 'drone_added'
    | 'drone_removed'
    | 'position'
    | 'drone_status'
    | 'drone_position'
    | 'alert'
    | 'source'
    | 'marker'
    | 'post'
    | 'receipt'
    | 'request'
    | 'media'
    | 'breach'
    | 'camera'
    | 'handover';
  actorId: string;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

interface State {
  incident: Incident;
  participants: Map<string, Participant>;
  inviteToken: string;
  /** sha256(session token) -> participant id */
  sessions: Map<string, string>;
  /** join requestId -> participant id, so a retried or double-sent join adds one person */
  requests: Map<string, string>;
  sockets: Map<string, number>;
  /** Who has come back after a lost connection; only the position bug looks at this. */
  returned: Set<string>;
  events: RecordEvent[];
  drones: Set<string>;
  positions: Map<string, ParticipantPosition>;
  /** What was last written to the record for each person, so it is sampled rather than flooded. */
  recorded: Map<string, { latitude: number; longitude: number; at: number }>;
  board: BoardState;
}

const MOVE_THRESHOLD_M = 5;
const RECORD_EVERY_MS = 30_000;
const MAX_TRAIL = 60;
const DEFAULT_RADIUS_M = 100;

const validPoint = (latitude: unknown, longitude: unknown): boolean =>
  typeof latitude === 'number' && typeof longitude === 'number' && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;

const token = () => randomBytes(16).toString('base64url');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const eventHash = (e: Omit<RecordEvent, 'hash'>) => sha(JSON.stringify([e.seq, e.at, e.type, e.actorId, e.data, e.prevHash]));

/**
 * Incidents as append-only, hash-chained event logs: one JSONL file each.
 * All state is rebuilt from the log, so a restart loses nothing.
 */
export class IncidentStore {
  private incidents = new Map<string, State>();

  constructor(private dir?: string) {
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) this.load(join(dir, file));
  }

  private load(path: string): void {
    let state: State | undefined;
    let prevHash = '';
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line) continue;
      let e: RecordEvent;
      try {
        e = JSON.parse(line) as RecordEvent;
      } catch {
        console.warn(`[incident] unreadable line in ${path}; ignoring the rest`);
        break;
      }
      if (e.prevHash !== prevHash || e.hash !== eventHash(e)) {
        console.warn(`[incident] broken hash chain in ${path} at seq ${e.seq}; ignoring the rest`);
        break;
      }
      prevHash = e.hash;
      if (e.type === 'created') {
        state = emptyState(e.data.incident as Incident, e.data.inviteToken as string);
        this.incidents.set(state.incident.id, state);
      }
      if (state) apply(state, e);
    }
    // Nobody is connected to a server that has just started.
    for (const p of state?.participants.values() ?? []) if (p.status === 'connected') p.status = 'disconnected';
  }

  private append(state: State, type: RecordEvent['type'], actorId: string, data: Record<string, unknown> = {}): void {
    // A closed record takes nothing more, whoever asks.
    if (state.events[state.events.length - 1]?.type === 'ended') return;
    const last = state.events[state.events.length - 1];
    const base = { seq: state.events.length + 1, at: Date.now(), type, actorId, data, prevHash: last?.hash ?? '' };
    const event: RecordEvent = { ...base, hash: eventHash(base) };
    if (this.dir) appendFileSync(join(this.dir, `${state.incident.id}.jsonl`), `${JSON.stringify(event)}\n`);
    apply(state, event);
  }

  create(title: string, ownerName: string, location: Incident['location'], droneIds: string[] = []) {
    const now = Date.now();
    const ownerId = token();
    const incident: Incident = {
      id: token(),
      title,
      status: 'active',
      startedAt: now,
      endedAt: null,
      location,
      radiusM: DEFAULT_RADIUS_M,
      areaVersion: 1,
      areaChangedAt: now,
      areaChangedBy: ownerId,
    };
    const inviteToken = token();
    const state = emptyState(incident, inviteToken);
    this.incidents.set(incident.id, state);
    this.append(state, 'created', ownerId, { incident, inviteToken });
    const session = this.addParticipant(state, ownerId, ownerName, 'operator', true);
    for (const droneId of droneIds) this.append(state, 'drone_added', ownerId, { droneId });
    return { ...session, inviteToken };
  }

  findByInvite(inviteToken: string): Incident | undefined {
    for (const s of this.incidents.values()) if (s.inviteToken === inviteToken) return s.incident;
    return undefined;
  }

  join(inviteToken: string, name: string, role: ParticipantRole, requestId: string) {
    const state = [...this.incidents.values()].find((s) => s.inviteToken === inviteToken);
    if (!state || state.incident.status !== 'active') return undefined;
    const existing = bug('double-join') ? undefined : state.requests.get(requestId);
    if (existing) {
      const sessionToken = token();
      // Same request seen before: hand out a session for the same person.
      this.append(state, 'joined', existing, { sessionHash: sha(sessionToken), requestId });
      return { incidentId: state.incident.id, participantId: existing, sessionToken };
    }
    return this.addParticipant(state, token(), name, role, false, requestId);
  }

  private addParticipant(state: State, id: string, name: string, role: ParticipantRole, isOwner: boolean, requestId?: string) {
    const sessionToken = token();
    this.append(state, 'joined', id, { name, role, isOwner, requestId, sessionHash: sha(sessionToken) });
    return { incidentId: state.incident.id, participantId: id, sessionToken };
  }

  /** Who this session belongs to, whether or not they still have live access. */
  resolve(sessionToken: string): { incident: Incident; participant: Participant } | undefined {
    const hash = sha(sessionToken);
    for (const s of this.incidents.values()) {
      const id = s.sessions.get(hash);
      const participant = id ? s.participants.get(id) : undefined;
      if (participant) return { incident: s.incident, participant };
    }
    return undefined;
  }

  /** Live access: the incident is active and the participant has not left. */
  live(sessionToken: string) {
    const found = this.resolve(sessionToken);
    return found && found.incident.status === 'active' && found.participant.status !== 'left' ? found : undefined;
  }

  connect(incidentId: string, participantId: string): void {
    const s = this.incidents.get(incidentId);
    if (!s) return;
    const n = (s.sockets.get(participantId) ?? 0) + 1;
    s.sockets.set(participantId, n);
    if (n === 1 && s.participants.get(participantId)?.status === 'disconnected') {
      if (s.positions.has(participantId)) s.returned.add(participantId);
      this.append(s, 'connected', participantId);
    }
  }

  disconnect(incidentId: string, participantId: string): void {
    const s = this.incidents.get(incidentId);
    if (!s) return;
    const n = Math.max(0, (s.sockets.get(participantId) ?? 0) - 1);
    s.sockets.set(participantId, n);
    if (n === 0 && s.incident.status === 'active' && s.participants.get(participantId)?.status === 'connected') {
      this.append(s, 'disconnected', participantId);
    }
  }

  leave(incidentId: string, participantId: string): { ok: boolean; error?: string } {
    const s = this.incidents.get(incidentId);
    const p = s?.participants.get(participantId);
    if (!s || !p || s.incident.status !== 'active') return { ok: false, error: 'not_active' };
    if (p.isOwner) return { ok: false, error: 'owner_must_end' };
    if (p.status !== 'left') this.append(s, 'left', participantId);
    return { ok: true };
  }

  end(incidentId: string, participantId: string): { ok: boolean; error?: string } {
    const s = this.incidents.get(incidentId);
    if (!s || s.incident.status !== 'active') return { ok: false, error: 'not_active' };
    if (!s.participants.get(participantId)?.isOwner) return { ok: false, error: 'not_owner' };
    this.append(s, 'ended', participantId);
    this.seal(s);
    return { ok: true };
  }

  /** Note the final entry beside the record and make both read-only. */
  private seal(s: State): void {
    if (!this.dir) return;
    const record = join(this.dir, `${s.incident.id}.jsonl`);
    const last = s.events[s.events.length - 1];
    try {
      writeFileSync(join(this.dir, `${s.incident.id}.seal`), JSON.stringify({ entries: s.events.length, lastHash: last.hash }));
      chmodSync(record, 0o444);
      chmodSync(join(this.dir, `${s.incident.id}.seal`), 0o444);
    } catch (e) {
      console.warn(`[incident] could not seal ${record}: ${(e as Error).message}`);
    }
  }

  /** Re-read the record from disk and check nothing in it was changed, removed or added. */
  verify(incidentId: string): Integrity {
    const held = this.events(incidentId);
    const bad = (problem: string, entries: number, lastHash: string): Integrity => ({ ok: false, entries, lastHash, problem });
    let events: readonly RecordEvent[] = held;
    if (this.dir) {
      try {
        events = readFileSync(join(this.dir, `${incidentId}.jsonl`), 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as RecordEvent);
      } catch {
        return bad('the record cannot be read', 0, '');
      }
    }
    let prevHash = '';
    for (const [i, e] of events.entries()) {
      if (e.seq !== i + 1 || e.prevHash !== prevHash || e.hash !== eventHash(e)) return bad(`entry ${i + 1} was altered`, events.length, prevHash);
      prevHash = e.hash;
    }
    const sealPath = this.dir && join(this.dir, `${incidentId}.seal`);
    if (sealPath && existsSync(sealPath)) {
      const seal = JSON.parse(readFileSync(sealPath, 'utf8')) as { entries: number; lastHash: string };
      if (seal.entries !== events.length || seal.lastHash !== prevHash) return bad('it differs from how it was sealed', events.length, prevHash);
    } else if (this.dir && events[events.length - 1]?.type === 'ended') {
      return bad('its seal is missing', events.length, prevHash);
    }
    return { ok: true, entries: events.length, lastHash: prevHash };
  }

  list(): IncidentSummary[] {
    return [...this.incidents.values()]
      .map(({ incident: i, participants }) => ({ id: i.id, title: i.title, status: i.status, startedAt: i.startedAt, endedAt: i.endedAt, people: participants.size }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  inviteTokenFor(incidentId: string, participantId: string): string | undefined {
    const s = this.incidents.get(incidentId);
    return s?.participants.get(participantId)?.isOwner ? s.inviteToken : undefined;
  }

  /**
   * Shift change: the owner or a commander gives their role, and ownership if
   * they hold it, to someone present. The two swap roles.
   */
  handover(incidentId: string, fromId: string, toId: string): { ok: boolean; error?: string } {
    const s = this.incidents.get(incidentId);
    const from = s?.participants.get(fromId);
    const to = s?.participants.get(toId);
    if (!s || !from || s.incident.status !== 'active') return { ok: false, error: 'not_active' };
    if (!from.isOwner && from.role !== 'commander') return { ok: false, error: 'only the owner or a commander can hand over' };
    if (!to || to.id === from.id || to.status === 'left') return { ok: false, error: 'choose someone who is in the incident' };
    this.append(s, 'handover', fromId, { to: toId, owner: from.isOwner, fromRole: to.role, toRole: from.role });
    return { ok: true };
  }

  snapshot(incidentId: string): IncidentSnapshot | undefined {
    const s = this.incidents.get(incidentId);
    if (!s) return undefined;
    return {
      incident: { ...s.incident },
      participants: [...s.participants.values()].map((p) => ({ ...p })),
      droneIds: [...s.drones],
      serverTime: Date.now(),
    };
  }

  activeIds(): string[] {
    return [...this.incidents.values()].filter((s) => s.incident.status === 'active').map((s) => s.incident.id);
  }

  droneIds(incidentId: string): string[] {
    return [...(this.incidents.get(incidentId)?.drones ?? [])];
  }

  startedAt(incidentId: string): number {
    return this.incidents.get(incidentId)?.incident.startedAt ?? 0;
  }

  setDrone(incidentId: string, actorId: string, droneId: string, included: boolean): { ok: boolean; error?: string } {
    const s = this.incidents.get(incidentId);
    if (!s || s.incident.status !== 'active') return { ok: false, error: 'not_active' };
    if (!s.participants.get(actorId)?.isOwner) return { ok: false, error: 'not_owner' };
    if (s.drones.has(droneId) !== included) this.append(s, included ? 'drone_added' : 'drone_removed', actorId, { droneId });
    return { ok: true };
  }

  setArea(incidentId: string, actorId: string, area: { latitude?: unknown; longitude?: unknown; radiusM?: unknown }): { ok: boolean; error?: string } {
    const s = this.incidents.get(incidentId);
    const who = s?.participants.get(actorId);
    if (!s || !who || s.incident.status !== 'active') return { ok: false, error: 'not_active' };
    if (!who.isOwner && who.role !== 'commander') return { ok: false, error: 'only the owner or a commander can change the area' };
    const { latitude, longitude, radiusM } = area;
    if (!validPoint(latitude, longitude) || typeof radiusM !== 'number' || !(radiusM >= 10 && radiusM <= 5000)) {
      return { ok: false, error: 'a location and a radius between 10 and 5000 m are required' };
    }
    this.append(s, 'area', actorId, { latitude, longitude, radiusM, version: s.incident.areaVersion + 1 });
    return { ok: true };
  }

  /** Accept a participant's position. Out-of-order reports are dropped. */
  sharePosition(incidentId: string, participantId: string, report: PositionReport): ParticipantPosition | null {
    const s = this.incidents.get(incidentId);
    if (!s || s.incident.status !== 'active' || !s.participants.has(participantId)) return null;
    const { latitude, longitude, source, sentAt, accuracy } = report ?? {};
    if (!validPoint(latitude, longitude) || (source !== 'gps' && source !== 'manual') || !Number.isFinite(sentAt)) return null;
    const previous = s.positions.get(participantId);
    if (previous && sentAt < previous.sentAt) return null;

    const now = Date.now();
    const stuck = bug('position-stuck') && previous && s.returned.has(participantId);
    const here = stuck ? { latitude: previous.latitude, longitude: previous.longitude } : { latitude, longitude };
    // Movement is measured from where they last moved to, so slow drift still counts eventually.
    const anchor = previous?.trail[previous.trail.length - 1];
    const moved = !anchor || distanceM({ latitude: anchor[0], longitude: anchor[1] }, here) > MOVE_THRESHOLD_M;
    const position: ParticipantPosition = {
      participantId,
      latitude: here.latitude,
      longitude: here.longitude,
      accuracy: Number.isFinite(accuracy) ? accuracy : undefined,
      source,
      sentAt: Math.min(sentAt, now),
      receivedAt: now,
      movedAt: moved ? now : previous!.movedAt,
      trail: moved ? [...(previous?.trail ?? []), [latitude, longitude] as [number, number]].slice(-MAX_TRAIL) : previous!.trail,
    };

    const last = s.recorded.get(participantId);
    if (!last || distanceM(last, here) > MOVE_THRESHOLD_M || now - last.at >= RECORD_EVERY_MS) {
      this.append(s, 'position', participantId, { latitude, longitude, source, sentAt: position.sentAt });
    }
    s.positions.set(participantId, position);
    return position;
  }

  positions(incidentId: string): ParticipantPosition[] {
    const s = this.incidents.get(incidentId);
    if (!s) return [];
    return [...s.positions.values()].filter((p) => s.participants.get(p.participantId)?.status !== 'left');
  }

  /** Something the system saw: drone activity, alerts, source connection changes. */
  recordSystem(incidentId: string, type: 'drone_status' | 'drone_position' | 'alert' | 'source', data: Record<string, unknown>): void {
    const s = this.incidents.get(incidentId);
    if (s && s.incident.status === 'active') this.append(s, type, 'system', data);
  }

  /** What has been shared and marked, plus who is there to see it. */
  content(incidentId: string): Pick<State, 'incident' | 'participants' | 'board' | 'positions'> | undefined {
    return this.incidents.get(incidentId);
  }

  /** Add an event about shared content to a live incident's record. */
  record(incidentId: string, type: 'marker' | 'post' | 'receipt' | 'request' | 'media' | 'breach' | 'camera', actorId: string, data: Record<string, unknown>): void {
    const s = this.incidents.get(incidentId);
    if (s && s.incident.status === 'active') this.append(s, type, actorId, data);
  }

  dataDir(): string | undefined {
    return this.dir;
  }

  events(incidentId: string): readonly RecordEvent[] {
    return this.incidents.get(incidentId)?.events ?? [];
  }
}

function emptyState(incident: Incident, inviteToken: string): State {
  return {
    incident: { ...incident },
    participants: new Map(),
    inviteToken,
    sessions: new Map(),
    requests: new Map(),
    sockets: new Map(),
    returned: new Set(),
    events: [],
    drones: new Set(),
    positions: new Map(),
    recorded: new Map(),
    board: emptyBoard(),
  };
}

function apply(s: State, e: RecordEvent): void {
  s.events.push(e);
  const p = s.participants.get(e.actorId);
  switch (e.type) {
    case 'joined': {
      s.sessions.set(e.data.sessionHash as string, e.actorId);
      if (e.data.requestId) s.requests.set(e.data.requestId as string, e.actorId);
      if (!p) {
        s.participants.set(e.actorId, {
          id: e.actorId,
          name: e.data.name as string,
          role: e.data.role as ParticipantRole,
          isOwner: e.data.isOwner === true,
          status: 'disconnected',
          joinedAt: e.at,
          leftAt: null,
        });
      }
      break;
    }
    case 'connected':
      if (p) p.status = 'connected';
      break;
    case 'disconnected':
      if (p) p.status = 'disconnected';
      break;
    case 'left':
      if (p) Object.assign(p, { status: 'left', leftAt: e.at });
      break;
    case 'ended':
      Object.assign(s.incident, { status: 'ended', endedAt: e.at });
      break;
    case 'handover': {
      const to = s.participants.get(e.data.to as string);
      if (!p || !to) break;
      to.role = e.data.toRole as ParticipantRole;
      p.role = e.data.fromRole as ParticipantRole;
      if (e.data.owner) {
        p.isOwner = false;
        to.isOwner = true;
      }
      break;
    }
    case 'area':
      Object.assign(s.incident, {
        location: { latitude: e.data.latitude as number, longitude: e.data.longitude as number },
        radiusM: e.data.radiusM as number,
        areaVersion: e.data.version as number,
        areaChangedAt: e.at,
        areaChangedBy: e.actorId,
      });
      break;
    case 'drone_added':
      s.drones.add(e.data.droneId as string);
      break;
    case 'drone_removed':
      s.drones.delete(e.data.droneId as string);
      break;
    case 'position': {
      const { latitude, longitude, source, sentAt } = e.data as unknown as PositionReport;
      const trail = s.positions.get(e.actorId)?.trail ?? [];
      // While running, sharePosition replaces this entry right after; on reload this restores it.
      s.positions.set(e.actorId, {
        participantId: e.actorId,
        latitude,
        longitude,
        source,
        sentAt,
        receivedAt: e.at,
        movedAt: e.at,
        trail: [...trail, [latitude, longitude] as [number, number]].slice(-MAX_TRAIL),
      });
      s.recorded.set(e.actorId, { latitude, longitude, at: e.at });
      break;
    }
    default:
      applyBoard(s.board, e);
      break;
  }
}
