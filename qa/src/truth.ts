// What is really happening, asked of the simulator directly rather than read
// from any screen.
import { config } from './config.js';
import type { LatLon } from './geo.js';

export interface DroneTruth {
  latitude: number;
  longitude: number;
  height: number;
  battery: number;
}

export const headers = { 'content-type': 'application/json', 'x-operator-key': config.operatorKey };

export async function control<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${config.api}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}`);
  return (await res.json()) as T;
}

const KEEP_MS = 30_000;

export class Truth {
  private history: Array<{ at: number; drones: Record<string, DroneTruth> }> = [];
  /** Environment faults that are active, and since when. */
  faults = new Map<string, number>();
  reachable = false;
  private timer?: NodeJS.Timeout;

  start(): void {
    let busy = false;
    this.timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void this.poll().finally(() => (busy = false));
    }, 500);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  async poll(): Promise<void> {
    try {
      const state = await control<{ drones: Record<string, DroneTruth> }>('/api/control/state');
      const now = Date.now();
      this.history = [...this.history.filter((h) => now - h.at < KEEP_MS), { at: now, drones: state.drones }];
      const { faults } = await control<{ faults: Array<{ kind: string }> }>('/api/control/fault');
      const active = new Set(faults.map((f) => f.kind));
      for (const kind of this.faults.keys()) if (!active.has(kind)) this.faults.delete(kind);
      for (const kind of active) if (!this.faults.has(kind)) this.faults.set(kind, now);
      this.reachable = true;
    } catch {
      this.reachable = false;
    }
  }

  /** Everything the drone really was over the last `ms`. */
  recent(droneId: string, ms: number): DroneTruth[] {
    const now = Date.now();
    return this.history.filter((h) => now - h.at <= ms && h.drones[droneId]).map((h) => h.drones[droneId]);
  }

  places(droneId: string, ms: number): LatLon[] {
    return this.recent(droneId, ms);
  }
}
