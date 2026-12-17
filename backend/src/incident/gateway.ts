import { DEVICES_TOPIC, parseTopic } from '@cockpit/protocol';
import type {
  AlertPayload,
  DeviceInfo,
  DroneAlert,
  IncidentDrone,
  IncidentLive,
  PublishMessage,
  TelemetryItem,
} from '@cockpit/protocol';
import type { LatLon } from './geo.js';
import type { IncidentStore } from './store.js';

const MAX_ALERTS = 20;
const RECORD_POSITION_MS = 5000;

export interface GatewayOutput {
  /** Send to one incident. `fleet` goes to its owner only. */
  incident: (incidentId: string, event: 'telemetry' | 'live' | 'source' | 'fleet', payload: unknown) => void;
}

/**
 * Sits between the drone source and incident participants: keeps the last value
 * of everything with the time it was produced, and forwards to each incident
 * only what belongs to its drones.
 */
export class Gateway {
  private latest = new Map<string, TelemetryItem>();
  private alerts = new Map<string, DroneAlert[]>();
  private fleet: DeviceInfo[] = [];
  private sourceConnected = false;
  private positionRecorded = new Map<string, { at: number; height: number }>();

  constructor(
    private store: IncidentStore,
    private out: GatewayOutput,
    private stillAfterMs: number,
  ) {}

  drones(): DeviceInfo[] {
    return this.fleet.filter((d) => d.type === 'drone');
  }

  /** Drone ids of an incident plus the docks they belong to. */
  private members(incidentId: string): Set<string> {
    const ids = new Set(this.store.droneIds(incidentId));
    for (const d of this.drones()) if (d.dockId && ids.has(d.id)) ids.add(d.dockId);
    return ids;
  }

  private incidentsWith(deviceId: string): string[] {
    return this.store.activeIds().filter((id) => this.members(id).has(deviceId));
  }

  ingest(msg: PublishMessage): void {
    if (msg.topic === DEVICES_TOPIC) return this.setFleet(msg.payload as DeviceInfo[]);
    const parsed = parseTopic(msg.topic);
    if (!parsed) return;
    const now = Date.now();
    const { deviceId } = parsed;
    const attribute: string = parsed.attribute;
    const item: TelemetryItem = { deviceId, attribute, payload: msg.payload, sentAt: msg.sentAt ?? now, deliveredAt: now };
    const incidents = this.incidentsWith(deviceId);

    if (attribute === 'alerts') {
      const alert: DroneAlert = { ...(msg.payload as AlertPayload), deviceId };
      this.alerts.set(deviceId, [...(this.alerts.get(deviceId) ?? []), alert].slice(-MAX_ALERTS));
      for (const id of incidents) this.store.recordSystem(id, 'alert', { ...alert });
    } else {
      const key = `${deviceId}/${attribute}`;
      const previous = this.latest.get(key);
      if (!previous || item.sentAt >= previous.sentAt) {
        this.latest.set(key, item);
        this.recordActivity(incidents, item, previous);
      }
    }
    // Forwarded even when late: each client refuses values older than what it has.
    for (const id of incidents) this.out.incident(id, 'telemetry', item);
  }

  private recordActivity(incidents: string[], item: TelemetryItem, previous?: TelemetryItem): void {
    if (item.attribute === 'flight_status') {
      const status = (item.payload as { flight_status?: string }).flight_status;
      if (status === (previous?.payload as { flight_status?: string } | undefined)?.flight_status) return;
      for (const id of incidents) this.store.recordSystem(id, 'drone_status', { deviceId: item.deviceId, status });
      return;
    }
    if (item.attribute !== 'global_position') return;
    const position = (item.payload as { position?: LatLon & { height: number } }).position;
    if (!position) return;
    const battery = (this.latest.get(`${item.deviceId}/battery`)?.payload as { percent?: number } | undefined)?.percent;
    for (const id of incidents) {
      const key = `${id}/${item.deviceId}`;
      const last = this.positionRecorded.get(key);
      // The first sighting and every few seconds in flight, down to the landing; not while parked.
      if (last && (item.deliveredAt - last.at < RECORD_POSITION_MS || (position.height <= 0 && last.height <= 0))) continue;
      this.positionRecorded.set(key, { at: item.deliveredAt, height: position.height });
      const { latitude, longitude, height } = position;
      this.store.recordSystem(id, 'drone_position', { deviceId: item.deviceId, latitude, longitude, height, battery });
    }
  }

  private setFleet(devices: DeviceInfo[]): void {
    if (JSON.stringify(devices) === JSON.stringify(this.fleet)) return;
    this.fleet = devices;
    const ids = new Set(devices.map((d) => d.id));
    for (const [key, item] of this.latest) if (!ids.has(item.deviceId)) this.latest.delete(key);
    for (const deviceId of this.alerts.keys()) if (!ids.has(deviceId)) this.alerts.delete(deviceId);
    for (const id of this.store.activeIds()) {
      this.out.incident(id, 'live', this.live(id));
      this.out.incident(id, 'fleet', this.drones());
    }
  }

  setSourceConnected(connected: boolean): void {
    if (connected === this.sourceConnected) return;
    this.sourceConnected = connected;
    for (const id of this.store.activeIds()) {
      this.store.recordSystem(id, 'source', { connected });
      this.out.incident(id, 'source', connected);
    }
  }

  /** Everything live for one incident, and nothing else. */
  live(incidentId: string): IncidentLive {
    const members = this.members(incidentId);
    const since = this.store.startedAt(incidentId);
    const drones: IncidentDrone[] = this.store.droneIds(incidentId).map((id) => {
      const info = this.drones().find((d) => d.id === id);
      return { id, name: info?.name ?? id, dockId: info?.dockId ?? null, present: info !== undefined };
    });
    return {
      drones,
      telemetry: [...this.latest.values()].filter((t) => members.has(t.deviceId)),
      alerts: [...this.alerts.values()].flat().filter((a) => members.has(a.deviceId) && a.timestamp >= since),
      positions: this.store.positions(incidentId),
      sourceConnected: this.sourceConnected,
      stillAfterMs: this.stillAfterMs,
      serverTime: Date.now(),
    };
  }
}
