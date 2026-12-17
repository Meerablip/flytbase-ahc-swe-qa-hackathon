import { create } from 'zustand';
import type {
  DeviceInfo,
  DroneAlert,
  IncidentDrone,
  IncidentLive,
  ParticipantPosition,
  TelemetryItem,
} from '@cockpit/protocol';

export interface Stamped extends TelemetryItem {
  /** Server-corrected time this viewer got it. */
  receivedAt: number;
}

export interface LiveState {
  drones: IncidentDrone[];
  /** Keyed `deviceId/attribute`. */
  telemetry: Record<string, Stamped>;
  alerts: DroneAlert[];
  positions: Record<string, ParticipantPosition>;
  sourceConnected: boolean;
  stillAfterMs: number;
  fleet: DeviceInfo[];
  load: (live: IncidentLive) => void;
  applyTelemetry: (item: TelemetryItem, receivedAt: number) => void;
  applyPosition: (position: ParticipantPosition) => void;
  setSource: (connected: boolean) => void;
  setFleet: (fleet: DeviceInfo[]) => void;
  reset: () => void;
}

const empty = {
  drones: [],
  telemetry: {},
  alerts: [],
  positions: {},
  sourceConnected: false,
  stillAfterMs: 600_000,
  fleet: [],
};

const sameAlert = (a: DroneAlert, b: DroneAlert) => a.deviceId === b.deviceId && a.code === b.code && a.timestamp === b.timestamp;

export const useLiveStore = create<LiveState>((set) => ({
  ...empty,

  load(live) {
    set((s) => {
      const telemetry: Record<string, Stamped> = {};
      for (const item of live.telemetry) {
        const key = `${item.deviceId}/${item.attribute}`;
        const have = s.telemetry[key];
        telemetry[key] = have && have.sentAt >= item.sentAt ? have : { ...item, receivedAt: item.deliveredAt };
      }
      const positions: Record<string, ParticipantPosition> = {};
      for (const p of live.positions) {
        const have = s.positions[p.participantId];
        positions[p.participantId] = have && have.sentAt >= p.sentAt ? have : p;
      }
      return {
        drones: live.drones,
        telemetry,
        positions,
        alerts: live.alerts,
        sourceConnected: live.sourceConnected,
        stillAfterMs: live.stillAfterMs,
      };
    });
  },

  applyTelemetry(item, receivedAt) {
    set((s) => {
      if (item.attribute === 'alerts') {
        const alert = { ...(item.payload as DroneAlert), deviceId: item.deviceId };
        return s.alerts.some((a) => sameAlert(a, alert)) ? s : { alerts: [...s.alerts, alert].slice(-50) };
      }
      const key = `${item.deviceId}/${item.attribute}`;
      // A value produced earlier than the one shown must never replace it.
      if (s.telemetry[key] && item.sentAt < s.telemetry[key].sentAt) return s;
      return { telemetry: { ...s.telemetry, [key]: { ...item, receivedAt } } };
    });
  },

  applyPosition(position) {
    set((s) => {
      const have = s.positions[position.participantId];
      if (have && position.sentAt < have.sentAt) return s;
      return { positions: { ...s.positions, [position.participantId]: position } };
    });
  },

  setSource(sourceConnected) {
    set({ sourceConnected });
  },

  setFleet(fleet) {
    set({ fleet });
  },

  reset() {
    set(empty);
  },
}));
