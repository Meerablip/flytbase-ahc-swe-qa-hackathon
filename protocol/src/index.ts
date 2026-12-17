export const ORG_ID = 'flytbase';

export type FlightStatus = 'standby' | 'taking_off' | 'in_flight' | 'landing';

export type DroneAttribute =
  | 'heartbeat'
  | 'global_position'
  | 'attitude'
  | 'battery'
  | 'flight_status'
  | 'alerts'
  | 'video'
  | 'camera';

export type DockAttribute = 'heartbeat' | 'dock';

export type TelemetryAttribute = DroneAttribute | DockAttribute;

export const DRONE_ATTRIBUTES: DroneAttribute[] = [
  'heartbeat',
  'global_position',
  'attitude',
  'battery',
  'flight_status',
  'alerts',
  'video',
  'camera',
];

export const DOCK_ATTRIBUTES: DockAttribute[] = ['heartbeat', 'dock'];

export function topic(orgId: string, deviceId: string, attribute: TelemetryAttribute): string {
  return `${orgId}/${deviceId}/telemetry/${attribute}`;
}

export interface ParsedTopic {
  orgId: string;
  deviceId: string;
  attribute: TelemetryAttribute;
}

export function parseTopic(t: string): ParsedTopic | null {
  const parts = t.split('/');
  if (parts.length !== 4 || parts[2] !== 'telemetry') return null;
  return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] as TelemetryAttribute };
}

export interface HeartbeatPayload {
  connected: boolean;
  system_time: number;
  device_heartbeat_timestamp: number;
}

export interface GlobalPositionPayload {
  position: {
    latitude: number;
    longitude: number;
    height: number;
    elevation: number;
    gps_satellites: number;
  };
  speed: { horizontal: number; vertical: number };
  home_position: { latitude: number; longitude: number; distance: number };
  timestamp: number;
}

export interface AttitudePayload {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface BatteryPayload {
  percent: number;
  voltage: number;
  temperature: number;
  remaining_flight_time: number;
}

export interface FlightStatusPayload {
  flight_status: FlightStatus;
  mode: 'auto' | 'manual';
  in_air: boolean;
  armed: boolean;
}

export interface AlertPayload {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

export interface CameraPayload {
  /** Degrees below the horizon are negative. */
  gimbal_pitch: number;
  /** Degrees clockwise from the drone's heading. */
  gimbal_yaw: number;
  zoom: number;
}

export interface VideoPayload {
  enabled: boolean;
  url: string | null;
}

export type DockStatus = 'closed' | 'opening' | 'open' | 'closing';

export interface DockPayload {
  status: DockStatus;
  dock_location: { latitude: number; longitude: number; altitude: number };
  weather: {
    temperature: number;
    humidity: number;
    rainfall: number;
    wind: { speed: number; direction: number };
  };
}

export type CommandType = 'takeoff' | 'land';

export interface Command {
  deviceId: string;
  type: CommandType;
}

export interface CommandAck {
  ok: boolean;
  error?: string;
}

export interface SimControl {
  action: 'start' | 'stop' | 'reset';
  speed?: number;
}

export interface VideoControl {
  action: 'start' | 'stop';
  deviceId?: string;
}

export interface DeviceInfo {
  id: string;
  type: 'drone' | 'dock';
  name: string;
  dockId?: string;
  droneId?: string;
}

export interface DroneSnapshot {
  id: string;
  status: FlightStatus;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}

export interface SimSnapshot {
  running: boolean;
  speed: number;
  tick: number;
  drones: Record<string, DroneSnapshot>;
}

export const DEVICES_TOPIC = 'devices';

export interface AddDroneRequest {
  name?: string;
  latitude?: number;
  longitude?: number;
}

export interface PublishMessage {
  topic: string;
  payload: unknown;
  /** Epoch ms when the source produced it; what freshness is measured from. */
  sentAt?: number;
}

export const CLIENT_EVENTS = {
  SUBSCRIBE: 'Subscribe',
  UNSUBSCRIBE: 'Unsubscribe',
  COMMAND: 'command',
} as const;

export const SIM_EVENTS = {
  PUBLISH: 'publish',
} as const;

export type FaultKind =
  | 'socket-kick'
  | 'socket-refuse'
  | 'socket-delay'
  | 'socket-drop'
  | 'sim-offline'
  | 'video-freeze'
  | 'video-stutter'
  | 'video-degrade'
  | 'video-flicker';

export const FAULT_KINDS: FaultKind[] = [
  'socket-kick',
  'socket-refuse',
  'socket-delay',
  'socket-drop',
  'sim-offline',
  'video-freeze',
  'video-stutter',
  'video-degrade',
  'video-flicker',
];

export interface FaultRequest {
  kind: FaultKind;
  /** Video faults only: one drone, or every drone when omitted. */
  deviceId?: string;
  /** How long the fault stays active. Omitted = until cleared (kick is instantaneous). */
  seconds?: number;
  /** socket-delay: milliseconds; socket-drop: percent 0..100; video-flicker: restart period in seconds. */
  value?: number;
}

export interface ActiveFault {
  kind: FaultKind;
  deviceId?: string;
  /** Epoch ms when it clears itself, or null when it stays until cleared. */
  until: number | null;
  value?: number;
}

// ---- Live incident response ----

export const INCIDENT_NAMESPACE = '/incident';

export const PARTICIPANT_ROLES = ['operator', 'commander', 'fire', 'police', 'medical', 'utility', 'site', 'management'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export type ParticipantStatus = 'connected' | 'disconnected' | 'left';

export interface Participant {
  id: string;
  name: string;
  role: ParticipantRole;
  isOwner: boolean;
  status: ParticipantStatus;
  joinedAt: number;
  leftAt: number | null;
}

export interface Incident {
  id: string;
  title: string;
  status: 'active' | 'ended';
  startedAt: number;
  endedAt: number | null;
  location: { latitude: number; longitude: number };
  /** Size of the affected area around the location. */
  radiusM: number;
  /** Goes up on every change to the location or area, so an old boundary is never mistaken for the current one. */
  areaVersion: number;
  areaChangedAt: number;
  areaChangedBy: string;
}

export interface IncidentSnapshot {
  incident: Incident;
  participants: Participant[];
  droneIds: string[];
  /** Server clock at send time, so clients can correct their own clock. */
  serverTime: number;
}

export interface IncidentSession {
  incidentId: string;
  participantId: string;
  sessionToken: string;
  /** Only the owner receives this. */
  inviteToken?: string;
}

export const INCIDENT_EVENTS = {
  SNAPSHOT: 'incident:snapshot',
  ENDED: 'incident:ended',
  LEAVE: 'incident:leave',
  END: 'incident:end',
  /** Everything live, sent to a client when it connects or the drone set changes. */
  LIVE: 'incident:live',
  TELEMETRY: 'incident:telemetry',
  SOURCE: 'incident:source',
  POSITION: 'incident:position',
  /** The operator's whole fleet; sent to the incident owner only. */
  FLEET: 'incident:fleet',
  SHARE_POSITION: 'incident:share-position',
  SET_AREA: 'incident:set-area',
  SET_DRONE: 'incident:set-drone',
  PING: 'incident:ping',
} as const;

export interface TelemetryItem {
  deviceId: string;
  /** Any attribute a device reports, including ones this code has never heard of. */
  attribute: string;
  payload: unknown;
  sentAt: number;
  /** Server clock when the backend passed it on. */
  deliveredAt: number;
}

export interface DroneAlert extends AlertPayload {
  deviceId: string;
}

export interface IncidentDrone {
  id: string;
  name: string;
  dockId: string | null;
  /** False once the drone is no longer in the fleet. */
  present: boolean;
}

export interface PositionReport {
  latitude: number;
  longitude: number;
  accuracy?: number;
  /** `gps` is measured by the device; `manual` was placed on the map by the person. */
  source: 'gps' | 'manual';
  sentAt: number;
}

export interface ParticipantPosition extends PositionReport {
  participantId: string;
  receivedAt: number;
  /** Last time they were more than a few metres from where they were before. */
  movedAt: number;
  trail: Array<[latitude: number, longitude: number]>;
}

export interface IncidentLive {
  drones: IncidentDrone[];
  telemetry: TelemetryItem[];
  alerts: DroneAlert[];
  positions: ParticipantPosition[];
  /** Whether the drone source (simulator) is connected to the backend. */
  sourceConnected: boolean;
  stillAfterMs: number;
  serverTime: number;
}

export type Freshness = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';

/** The one place freshness thresholds are defined. */
export const FRESHNESS_LIMITS = {
  telemetry: { delayedGapMs: 2500, delayedLagMs: 1500, staleGapMs: 5000 },
  position: { delayedGapMs: 5000, delayedLagMs: 3000, staleGapMs: 10000 },
  video: { delayedGapMs: 1000, delayedLagMs: Number.POSITIVE_INFINITY, staleGapMs: 2000 },
} as const;

export function freshness(
  kind: keyof typeof FRESHNESS_LIMITS,
  input: { now: number; sentAt?: number; receivedAt?: number; connected: boolean },
): Freshness {
  const { now, sentAt, receivedAt, connected } = input;
  if (sentAt === undefined || receivedAt === undefined) return 'unavailable';
  if (!connected) return 'disconnected';
  const limits = FRESHNESS_LIMITS[kind];
  const gap = now - receivedAt;
  if (gap > limits.staleGapMs) return 'stale';
  // Values replayed to a late joiner arrive "just now" but are old, so age counts too.
  if (receivedAt - sentAt > limits.staleGapMs && gap > limits.delayedGapMs) return 'stale';
  if (gap > limits.delayedGapMs || receivedAt - sentAt >= limits.delayedLagMs) return 'delayed';
  return 'live';
}

// ---- Sharing, messaging and pointing things out ----

export type LatLng = [latitude: number, longitude: number];

export type MarkerShape = 'point' | 'line' | 'area';

/** What can be marked on the map, and the geometry each one is drawn with. */
export const MARKER_KINDS = {
  hazard: { shape: 'point', name: 'Hazard' },
  person: { shape: 'point', name: 'Person found' },
  staging: { shape: 'point', name: 'Staging point' },
  note: { shape: 'point', name: 'Point of interest' },
  boundary: { shape: 'line', name: 'Do-not-cross line' },
  route: { shape: 'line', name: 'Route' },
  nogo: { shape: 'area', name: 'No-go area' },
  sector: { shape: 'area', name: 'Search sector' },
  area: { shape: 'area', name: 'Area' },
} as const satisfies Record<string, { shape: MarkerShape; name: string }>;
export type MarkerKind = keyof typeof MARKER_KINDS;

/** What the drone was looking at when something was shared. */
export interface ViewSnapshot {
  droneId: string;
  droneName: string;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  capturedAt: number;
  /** How current the picture was at that moment, so an old frame is never read as new. */
  freshness: Freshness;
}

export interface MarkerDraft {
  /** Chosen by the client, so a retried save is recognised. */
  id: string;
  kind: MarkerKind;
  label: string;
  note?: string;
  points: LatLng[];
  assignedTo?: string[];
  /** Version being edited; 0 or omitted for a new marker. */
  baseVersion?: number;
}

export interface Marker {
  id: string;
  kind: MarkerKind;
  label: string;
  note: string;
  points: LatLng[];
  assignedTo: string[];
  /** Goes up on every edit; only the latest geometry applies. */
  version: number;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  removed: boolean;
}

export interface Attachment {
  id: string;
  type: string;
  size: number;
}

export interface Place {
  latitude: number;
  longitude: number;
  /** `pinned` was chosen by the author; `sender` is where the author was. */
  source: 'pinned' | 'sender';
}

export interface Receipt {
  deliveredAt?: number;
  ackAt?: number;
}

export type RequestType = 'look' | 'stay';
export type RequestStatus = 'open' | 'accepted' | 'declined' | 'done';

export interface PostDraft {
  id: string;
  kind: 'message' | 'report' | 'request';
  to: 'all' | string[];
  text: string;
  urgent?: boolean;
  place?: { latitude: number; longitude: number };
  mediaId?: string;
  view?: ViewSnapshot;
  requestType?: RequestType;
  /** When the author wrote it; differs from `at` if it waited for signal. */
  sentAt: number;
}

export interface Post {
  id: string;
  kind: 'message' | 'report' | 'request' | 'alert';
  /** A participant id, or `system` for warnings the product raises itself. */
  from: string;
  at: number;
  sentAt: number;
  to: 'all' | 'people';
  /** Who it was meant for when it was sent. */
  recipients: string[];
  text: string;
  urgent: boolean;
  place?: Place;
  media?: Attachment;
  view?: ViewSnapshot;
  markerId?: string;
  /** Alerts: who the warning is about. */
  subject?: string;
  request?: { type: RequestType; status: RequestStatus; handledBy?: string; droneId?: string; updatedAt: number };
  receipts: Record<string, Receipt>;
}

export interface Board {
  markers: Marker[];
  /** Only what this participant may see. */
  posts: Post[];
  /** Participants sharing their phone camera right now. */
  cameras: string[];
}

export const cameraPath = (participantId: string): string => `cam-${participantId}`;

export const BOARD_EVENTS = {
  BOARD: 'incident:board',
  MARKER: 'incident:marker',
  POST: 'incident:post',
  CAMERAS: 'incident:cameras',
  SEND: 'incident:send',
  SAVE_MARKER: 'incident:save-marker',
  REMOVE_MARKER: 'incident:remove-marker',
  RECEIPT: 'incident:receipt',
  REQUEST_STATUS: 'incident:request-status',
  CAMERA: 'incident:camera',
} as const;

// ---- History, review and handover ----

export type HistoryCategory = 'incident' | 'people' | 'places' | 'messages' | 'drones' | 'warnings' | 'positions' | 'receipts';

/** One line of the record, in words. */
export interface HistoryEntry {
  seq: number;
  at: number;
  category: HistoryCategory;
  text: string;
  actorId: string;
  /** Worth seeing even when skimming. */
  key: boolean;
  postId?: string;
  markerId?: string;
}

export interface RecordedEvent {
  seq: number;
  at: number;
  type: string;
  actorId: string;
  data: Record<string, unknown>;
}

export interface Integrity {
  ok: boolean;
  entries: number;
  /** Fingerprint of the last entry; changes if anything before it changes. */
  lastHash: string;
  problem?: string;
}

export interface Review {
  incident: Incident;
  participants: Participant[];
  entries: HistoryEntry[];
  events: RecordedEvent[];
  integrity: Integrity;
}

export interface IncidentSummary {
  id: string;
  title: string;
  status: 'active' | 'ended';
  startedAt: number;
  endedAt: number | null;
  people: number;
}

export const HANDOVER_EVENTS = {
  /** A commander or the owner passes their role on. */
  HANDOVER: 'incident:handover',
  /** The invite token, sent to whoever currently owns the incident. */
  INVITE: 'incident:invite',
} as const;
