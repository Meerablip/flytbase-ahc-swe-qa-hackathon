export interface LatLon {
  latitude: number;
  longitude: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: LatLon, b: LatLon): number {
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Web Mercator, as every slippy map uses: pixels from the top-left of the world. */
function project({ latitude, longitude }: LatLon, zoom: number): [number, number] {
  const size = 256 * 2 ** zoom;
  const s = Math.sin(rad(latitude));
  return [((longitude + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}

function unproject(x: number, y: number, zoom: number): LatLon {
  const size = 256 * 2 ** zoom;
  return {
    longitude: (x / size) * 360 - 180,
    latitude: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI,
  };
}

/** Turn a point on a map, in pixels from its top-left, back into a place. */
export function placeAt(map: { center: [number, number]; zoom: number; width: number; height: number }, x: number, y: number): LatLon {
  const [cx, cy] = project({ latitude: map.center[0], longitude: map.center[1] }, map.zoom);
  return unproject(cx + x - map.width / 2, cy + y - map.height / 2, map.zoom);
}

export function offset(from: LatLon, northM: number, eastM: number): LatLon {
  return {
    latitude: from.latitude + northM / 111_320,
    longitude: from.longitude + eastM / (111_320 * Math.cos(rad(from.latitude))),
  };
}
