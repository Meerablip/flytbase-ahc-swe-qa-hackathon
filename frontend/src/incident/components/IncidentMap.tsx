import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Freshness, Incident, LatLng, MarkerKind, MarkerShape } from '@cockpit/protocol';
import { config } from '../../config';

export interface MapDrone {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  heading: number;
  cone: Array<[number, number]> | null;
  state: Freshness;
  selected: boolean;
}

export interface MapDock {
  id: string;
  latitude: number;
  longitude: number;
}

export interface MapPerson {
  id: string;
  name: string;
  role: string;
  latitude: number;
  longitude: number;
  state: Freshness;
  note: string;
  me: boolean;
  trail: Array<[number, number]>;
}

export interface MapMark {
  id: string;
  kind: MarkerKind;
  shape: MarkerShape;
  label: string;
  points: LatLng[];
  version: number;
  mine: boolean;
}

/** Something shared that has a place on the map. */
export interface MapPin {
  id: string;
  request: boolean;
  urgent: boolean;
  latitude: number;
  longitude: number;
  label: string;
}

export interface MapProps {
  /** A replay of the record: nothing on it is described as current. */
  recorded?: boolean;
  marks: MapMark[];
  pins: MapPin[];
  /** The mark being drawn, and a pinned place not yet sent. */
  drawing: { shape: MarkerShape; points: LatLng[] } | null;
  pinned: { latitude: number; longitude: number } | null;
  onSelectMark: (id: string) => void;
  onSelectPin: (id: string) => void;
  area: Pick<Incident, 'location' | 'radiusM' | 'areaVersion'>;
  drones: MapDrone[];
  docks: MapDock[];
  people: MapPerson[];
  /** Change `seq` to move the view: to these points, all kept in sight. */
  focus: { points: Array<[number, number]>; seq: number } | null;
  picking: boolean;
  onPick: (latitude: number, longitude: number) => void;
  onSelectDrone: (id: string) => void;
}

const SYMBOL: Record<MarkerKind, string> = { hazard: '⚠', person: '☺', staging: 'S', note: '•', boundary: '', route: '', nogo: '⛔', sector: '', area: '' };

const SHAPE_STYLE: Partial<Record<MarkerKind, L.PathOptions>> = {
  nogo: { color: '#ff3b30', weight: 3, fillOpacity: 0.25, dashArray: '8 6' },
  boundary: { color: '#ff3b30', weight: 5 },
  route: { color: '#38bdf8', weight: 4, dashArray: '10 8' },
  sector: { color: '#c084fc', weight: 3, fillOpacity: 0.15 },
  area: { color: '#fdb022', weight: 2, fillOpacity: 0.12 },
};

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function tileLayer(): L.TileLayer {
  return config.mapTiles === 'osm'
    ? L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors' })
    : L.tileLayer('https://mt{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', { maxZoom: 20, subdomains: ['0', '1', '2', '3'], attribution: 'Google' });
}

export function IncidentMap(props: MapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layers = useRef(new Map<string, { layer: L.Layer; drawn: string }>());
  const callbacks = useRef(props);
  callbacks.current = props;

  useEffect(() => {
    const el = containerRef.current!;
    const { latitude, longitude } = callbacks.current.area.location;
    const map = L.map(el).setView([latitude, longitude], 17);
    mapRef.current = map;
    tileLayer().addTo(map);
    // Lets a test turn what is on screen back into coordinates.
    const report = () => {
      const c = map.getCenter();
      el.dataset.center = `${c.lat},${c.lng}`;
      el.dataset.zoom = String(map.getZoom());
    };
    map.on('moveend zoomend', report);
    map.on('click', (e) => callbacks.current.picking && callbacks.current.onPick(e.latlng.lat, e.latlng.lng));
    report();
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(el);
    const drawn = layers.current;
    return () => {
      resize.disconnect();
      map.remove();
      mapRef.current = null;
      drawn.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<string>();
    /** Create once, then only touch the layer when what it shows has changed. */
    const draw = <T extends L.Layer>(key: string, signature: string, create: () => T, update: (layer: T) => void) => {
      seen.add(key);
      let entry = layers.current.get(key);
      if (!entry) {
        entry = { layer: create().addTo(map), drawn: '' };
        layers.current.set(key, entry);
      }
      if (entry.drawn === signature) return;
      update(entry.layer as T);
      entry.drawn = signature;
    };

    const marker = (key: string, at: [number, number], html: string, size: number, z: number, onClick?: () => void) =>
      draw(
        key,
        `${at}|${html}`,
        () => {
          // Given its icon from the start, or Leaflet asks for default images first.
          // Only what can be pressed is offered as a button; the rest is just drawn.
          const m = L.marker(at, { icon: L.divIcon({ html: '', className: 'mk-wrap', iconSize: [size, size] }), zIndexOffset: z, keyboard: Boolean(onClick) });
          if (onClick) m.on('click', onClick);
          return m;
        },
        (m: L.Marker) => {
          m.setLatLng(at);
          const icon = L.divIcon({ html, className: 'mk-wrap', iconSize: [size, size] });
          m.setIcon(icon);
        },
      );

    const { location, radiusM, areaVersion } = props.area;
    const centre: [number, number] = [location.latitude, location.longitude];
    draw(
      'area',
      `${centre}|${radiusM}`,
      () => L.circle(centre, { radius: radiusM, color: '#f8473a', weight: 2, fillOpacity: 0.12, interactive: false }),
      (c: L.Circle) => c.setLatLng(centre).setRadius(radiusM),
    );
    marker(
      'incident',
      centre,
      `<div class="mk mk-incident" data-testid="map-incident">!<span class="mk-label">Incident · v${areaVersion}</span></div>`,
      26,
      100,
    );

    for (const d of props.docks) {
      marker(`dock:${d.id}`, [d.latitude, d.longitude], `<div class="mk mk-dock" data-testid="map-${escape(d.id)}"></div>`, 14, 0);
    }

    for (const d of props.drones) {
      const live = d.state === 'live' || d.state === 'delayed';
      if (d.cone) {
        const cone = d.cone;
        draw(
          `cone:${d.id}`,
          `${cone}|${live}`,
          () => L.polygon(cone, { interactive: false, weight: 1 }),
          (p: L.Polygon) => p.setLatLngs(cone).setStyle({ color: live ? '#92a7de' : '#888', fillOpacity: live ? 0.2 : 0.08, dashArray: live ? undefined : '4' }),
        );
      }
      marker(
        `drone:${d.id}`,
        [d.latitude, d.longitude],
        `<div class="mk mk-drone fresh-${d.state} ${d.selected ? 'selected' : ''}" data-testid="map-${escape(d.id)}" data-freshness="${props.recorded ? 'recorded' : d.state}">` +
          `<span class="mk-arrow" style="transform: rotate(${Math.round(d.heading)}deg)">▲</span>` +
          `<span class="mk-label">${escape(d.name)}${d.state === 'live' ? '' : ` · ${d.state}`}</span></div>`,
        30,
        500,
        () => callbacks.current.onSelectDrone(d.id),
      );
    }

    for (const p of props.people) {
      const initials = p.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
      if (p.trail.length > 1) {
        draw(
          `trail:${p.id}`,
          `${p.trail.length}|${p.trail[p.trail.length - 1]}`,
          () => L.polyline(p.trail, { interactive: false, weight: 2, color: '#fdb022', dashArray: '2 6' }),
          (line: L.Polyline) => line.setLatLngs(p.trail),
        );
      }
      marker(
        `person:${p.id}`,
        [p.latitude, p.longitude],
        `<div class="mk mk-person role-${escape(p.role)} fresh-${p.state} ${p.me ? 'me' : ''}" data-testid="map-person" data-participant="${escape(p.id)}" data-freshness="${props.recorded ? 'recorded' : p.state}">` +
          `${escape(initials)}<span class="mk-label">${escape(p.name)}${p.note ? ` · ${escape(p.note)}` : ''}</span></div>`,
        28,
        300,
      );
    }

    for (const m of props.marks) {
      const centre: [number, number] = [
        m.points.reduce((sum, q) => sum + q[0], 0) / m.points.length,
        m.points.reduce((sum, q) => sum + q[1], 0) / m.points.length,
      ];
      // The version is in the key, so an old shape can never outlive an edit.
      if (m.shape !== 'point') {
        draw(
          `shape:${m.id}:${m.version}`,
          `${m.points}`,
          () => {
            const style = { ...SHAPE_STYLE[m.kind], interactive: false };
            return m.shape === 'area' ? L.polygon(m.points, style) : L.polyline(m.points, style);
          },
          () => undefined,
        );
      }
      marker(
        `mark:${m.id}`,
        centre,
        `<div class="mk mk-mark kind-${m.kind} ${m.shape !== 'point' ? 'shape' : ''} ${m.mine ? 'mine' : ''}" data-testid="map-mark" data-marker="${escape(m.id)}" data-kind="${m.kind}" data-version="${m.version}">` +
          `${SYMBOL[m.kind]}<span class="mk-label">${escape(m.label)}${m.mine ? ' · yours' : ''}</span></div>`,
        m.shape === 'point' ? 26 : 12,
        200,
        () => callbacks.current.onSelectMark(m.id),
      );
    }

    for (const pin of props.pins) {
      marker(
        `pin:${pin.id}`,
        [pin.latitude, pin.longitude],
        `<div class="mk mk-pin ${pin.urgent ? 'urgent' : ''}" data-testid="map-pin" data-post="${escape(pin.id)}">${pin.request ? '?' : '✉'}<span class="mk-label">${escape(pin.label)}</span></div>`,
        22,
        150,
        () => callbacks.current.onSelectPin(pin.id),
      );
    }

    if (props.pinned) {
      marker('pinned', [props.pinned.latitude, props.pinned.longitude], `<div class="mk mk-pin draft" data-testid="map-pinned">+<span class="mk-label">Not sent yet</span></div>`, 22, 600);
    }

    if (props.drawing && props.drawing.points.length > 0) {
      const { shape, points } = props.drawing;
      draw(
        `drawing:${shape}:${points.length}`,
        `${points}`,
        () => {
          const style = { color: '#fff', weight: 3, dashArray: '4 6', interactive: false };
          return shape === 'area' && points.length > 2 ? L.polygon(points, style) : L.polyline(points, style);
        },
        () => undefined,
      );
      points.forEach((at, i) => marker(`vertex:${i}`, at, '<div class="mk mk-vertex" data-testid="map-vertex"></div>', 12, 700));
    }

    for (const [key, entry] of layers.current) {
      if (seen.has(key)) continue;
      entry.layer.remove();
      layers.current.delete(key);
    }
  });

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !props.focus) return;
    const [first, ...rest] = props.focus.points;
    if (rest.length === 0) map.setView(first, Math.max(map.getZoom(), 17));
    else map.fitBounds(L.latLngBounds(props.focus.points), { padding: [40, 40], maxZoom: 18 });
  }, [props.focus?.seq]);

  // Leaflet adds its own classes to this element, so React must never rewrite className.
  return <div ref={containerRef} className="incident-map" data-picking={props.picking} data-testid="incident-map" />;
}
