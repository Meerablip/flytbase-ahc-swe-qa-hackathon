export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h`;
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** Every leaf of a payload as [path, value], whatever fields it has. */
export function fields(value: unknown, path = ''): Array<[string, unknown]> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([k, v]) => fields(v, path ? `${path}.${k}` : k));
  }
  return [[path || 'value', value]];
}

const UNITS: Record<string, string> = {
  'battery.percent': '%',
  'battery.voltage': 'V',
  'battery.temperature': '°C',
  'battery.remaining_flight_time': 's',
  'global_position.position.height': 'm',
  'global_position.position.elevation': 'm',
  'global_position.speed.horizontal': 'm/s',
  'global_position.speed.vertical': 'm/s',
  'global_position.home_position.distance': 'm',
  'attitude.roll': '°',
  'attitude.pitch': '°',
  'attitude.yaw': '°',
  'camera.gimbal_pitch': '°',
  'camera.gimbal_yaw': '°',
  'camera.zoom': '×',
};

export const label = (path: string): string => path.replace(/[._]/g, ' ');

export function formatField(attribute: string, path: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') {
    if (/(time|timestamp)$/.test(path) && value > 1e12) return new Date(value).toLocaleTimeString();
    const unit = UNITS[`${attribute}.${path}`];
    const n = /latitude|longitude/.test(path) ? value.toFixed(5) : String(Math.round(value * 10) / 10);
    return unit ? `${n} ${unit}` : n;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
