export interface LatLon {
  latitude: number;
  longitude: number;
}

const R = 6371000;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function destination(from: LatLon, bearing: number, distM: number): [number, number] {
  const br = toRad(bearing);
  const la1 = toRad(from.latitude);
  const ad = distM / R;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(ad) + Math.cos(la1) * Math.sin(ad) * Math.cos(br));
  const lo2 = toRad(from.longitude) + Math.atan2(Math.sin(br) * Math.sin(ad) * Math.cos(la1), Math.cos(ad) - Math.sin(la1) * Math.sin(la2));
  return [toDeg(la2), toDeg(lo2)];
}

const HALF_ANGLE = 30;

/** Roughly the ground the camera faces, from height, gimbal pitch and heading. Null on the ground. */
export function viewCone(from: LatLon, height: number, heading: number, pitch: number): Array<[number, number]> | null {
  if (!(height > 1)) return null;
  const down = Math.min(89, Math.max(10, Math.abs(pitch)));
  const range = Math.min(200, Math.max(20, (height / Math.tan(toRad(down))) * 1.8));
  const arc = [-HALF_ANGLE, -HALF_ANGLE / 2, 0, HALF_ANGLE / 2, HALF_ANGLE].map((a) => destination(from, heading + a, range));
  return [[from.latitude, from.longitude], ...arc];
}

/** "120 m NE": how to get from one place to another. */
export function directions(from: LatLon, to: LatLon): string {
  const d = distanceM(from, to);
  const la1 = toRad(from.latitude);
  const la2 = toRad(to.latitude);
  const dLon = toRad(to.longitude - from.longitude);
  const bearing = toDeg(Math.atan2(Math.sin(dLon) * Math.cos(la2), Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon)));
  const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((bearing + 360) % 360) / 45) % 8];
  return `${d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`} ${compass}`;
}

/** Whether a point lies inside a polygon of [latitude, longitude] corners. */
export function inside([y, x]: [number, number], polygon: ReadonlyArray<[number, number]>): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
