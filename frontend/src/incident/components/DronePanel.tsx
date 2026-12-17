import { freshness, type Freshness, type IncidentDrone, type VideoPayload, type ViewSnapshot } from '@cockpit/protocol';
import { ago, fields, formatField, label } from '../format';
import type { Stamped, LiveState } from '../store';
import { FreshnessChip } from './FreshnessChip';
import { VideoView } from './VideoView';

interface Props {
  drone: IncidentDrone;
  telemetry: LiveState['telemetry'];
  alerts: LiveState['alerts'];
  /** Viewer is connected, and the drone source is connected to the server. */
  online: boolean;
  sourceConnected: boolean;
  now: number;
  token: string;
  onShare: (view: ViewSnapshot, frame: string) => void;
}

/** Below this the drone will land soon; say so before the view goes. */
const BATTERY_WARN = 25;
/** The simulator lands a drone at 5 %, which at its drain rate is this many seconds of flight. */
const RESERVE_SECONDS = 50;

export function itemFreshness(item: Stamped | undefined, now: number, connected: boolean, present: boolean): Freshness {
  if (!present) return 'unavailable';
  return freshness('telemetry', { now, sentAt: item?.sentAt, receivedAt: item?.receivedAt, connected });
}

export function DronePanel({ drone, telemetry, alerts, online, sourceConnected, now, token, onShare }: Props) {
  const mine = Object.values(telemetry).filter((t) => t.deviceId === drone.id);
  const dock = drone.dockId ? Object.values(telemetry).filter((t) => t.deviceId === drone.dockId) : [];
  const get = <T,>(attribute: string) => mine.find((t) => t.attribute === attribute)?.payload as T | undefined;
  const connected = online && sourceConnected;
  const state = (item?: Stamped) => itemFreshness(item, now, connected, drone.present);
  const age = (item?: Stamped) => (item ? now - item.sentAt : undefined);

  const battery = get<{ percent?: number; remaining_flight_time?: number }>('battery');
  const flight = get<{ flight_status?: string; in_air?: boolean }>('flight_status');
  const video = get<VideoPayload>('video');

  const share = (frame: string, pictureState: Freshness, capturedAt: number) => {
    const position = get<{ position?: { latitude: number; longitude: number; height: number } }>('global_position')?.position;
    if (!position) return;
    const heading = (get<{ yaw?: number }>('attitude')?.yaw ?? 0) + (get<{ gimbal_yaw?: number }>('camera')?.gimbal_yaw ?? 0);
    const { latitude, longitude, height } = position;
    onShare({ droneId: drone.id, droneName: drone.name, latitude, longitude, height, heading, capturedAt, freshness: pictureState }, frame);
  };

  const key = (name: string, attribute: string, path: string) => {
    const item = mine.find((t) => t.attribute === attribute);
    const value = item ? fields(item.payload).find(([p]) => p === path)?.[1] : undefined;
    const s = value === undefined ? 'unavailable' : state(item);
    return (
      <div className={`fact fresh-text-${s}`} data-testid={`fact-${attribute}-${path}`} data-freshness={s}>
        <dt>{name}</dt>
        <dd>{formatField(attribute, path, value)}</dd>
        {s !== 'live' && s !== 'unavailable' && <small>{`${s} · ${ago(age(item) ?? 0)} old`}</small>}
      </div>
    );
  };

  const warnings: string[] = [];
  if (!drone.present) warnings.push('This drone has been removed from the fleet.');
  else if (!sourceConnected) warnings.push('The drone source is disconnected. Values are the last known ones.');
  if (flight?.flight_status === 'landing') warnings.push('Drone is landing. This view is about to end.');
  else if (flight?.in_air && typeof battery?.percent === 'number' && battery.percent <= BATTERY_WARN) {
    const left = battery.remaining_flight_time;
    const eta = typeof left === 'number' ? ` in about ${ago(Math.max(0, left - RESERVE_SECONDS) * 1000)}` : ' soon';
    warnings.push(`Battery ${Math.round(battery.percent)}%. Expect to lose this view${eta}.`);
  }

  const headline = mine.find((t) => t.attribute === 'global_position');
  const recent = alerts.filter((a) => a.deviceId === drone.id).slice(-4).reverse();

  return (
    <div className="drone-detail" data-testid="drone-panel" data-drone={drone.id}>
      <div className="drone-head">
        <strong>{drone.name}</strong>
        <span className={`pill pill-${flight?.flight_status ?? 'unknown'}`} data-testid="drone-status">
          {flight?.flight_status ?? 'unknown'}
        </span>
        <FreshnessChip state={state(headline)} age={age(headline)} testid="drone-freshness" />
      </div>

      {warnings.map((w) => (
        <div key={w} className="warning" role="alert">
          {w}
        </div>
      ))}

      <VideoView
        key={video?.enabled ? video.url ?? 'off' : 'off'}
        url={video?.enabled && drone.present ? `${video.url}` : null}
        token={token}
        online={online}
        onShare={share}
      />

      <dl className="facts">
        {key('Battery', 'battery', 'percent')}
        {key('Height', 'global_position', 'position.height')}
        {key('Speed', 'global_position', 'speed.horizontal')}
        {key('From dock', 'global_position', 'home_position.distance')}
        {key('Heading', 'attitude', 'yaw')}
      </dl>

      {recent.length > 0 && (
        <ul className="alerts">
          {recent.map((a) => (
            <li key={`${a.code}-${a.timestamp}`} className={`alert-${a.level}`} data-testid="drone-alert">
              {a.message} <span className="muted">{ago(now - a.timestamp)} ago</span>
            </li>
          ))}
        </ul>
      )}

      <details className="all-telemetry">
        <summary>Everything this drone reports</summary>
        {[...mine, ...dock]
          .filter((t) => t.attribute !== 'video')
          .sort((a, b) => a.deviceId.localeCompare(b.deviceId) || a.attribute.localeCompare(b.attribute))
          .map((item) => (
            <section key={`${item.deviceId}/${item.attribute}`} data-testid={`attribute-${item.attribute}`}>
              <h3>
                {item.deviceId === drone.id ? '' : 'dock · '}
                {label(item.attribute)}
                <FreshnessChip state={state(item)} age={age(item)} />
              </h3>
              <dl>
                {fields(item.payload).map(([path, value]) => (
                  <div key={path}>
                    <dt>{label(path)}</dt>
                    <dd>{formatField(item.attribute, path, value)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
      </details>
    </div>
  );
}
