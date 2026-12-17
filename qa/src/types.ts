export type Who = 'owner' | 'commander' | 'fire' | 'police' | 'medic';

export const AREAS = [
  'People',
  'Messages',
  'Map',
  'Drone data',
  'Video',
  'Freshness',
  'Alerts',
  'Access',
  'Record',
  'Catch-up',
  'Layout',
  'Workflow',
  'Stability',
  'Voice and camera',
  'Performance',
  'Long running',
  'Accessibility',
  'Usability',
] as const;
export type Area = (typeof AREAS)[number];

/** One thing that was wrong, seen once. */
export interface Violation {
  /** Stable identifier of the rule, so the same fault is one finding however often it is seen. */
  rule: string;
  area: Area;
  title: string;
  detail: string;
  who?: Who;
  /** Never heals by waiting (a duplicate, a leak), so report at once. */
  now?: boolean;
}

/** One thing a robot did. Enough to do it again. */
export interface Step {
  type: string;
  who: Who;
  args: Record<string, string | number | boolean>;
}

export interface Person {
  who: Who;
  name: string;
  role: string;
  joined: boolean;
  left: boolean;
  online: boolean;
  offlineSince: number;
  owner: boolean;
  sharing: boolean;
  geo: { latitude: number; longitude: number };
  movedAt: number;
}

export interface Message {
  tag: string;
  text: string;
  from: Who;
  to: Who | 'all';
  urgent: boolean;
  request: boolean;
  photo: boolean;
  /** False while it waits on the sender's device for signal. */
  sent: boolean;
  acked: Set<Who>;
  /** Acknowledged without signal; reaches the sender on reconnect. */
  held: Set<Who>;
  accepted: boolean;
}

export interface Mark {
  tag: string;
  label: string;
  kind: 'hazard' | 'staging' | 'nogo';
  version: number;
  removed: boolean;
  sent: boolean;
  history: Array<{ verb: 'marked' | 'changed' | 'removed'; by: Who; label: string }>;
}

export interface World {
  title: string;
  startedAt: number;
  radius: number;
  areaVersion: number;
  people: Map<Who, Person>;
  messages: Message[];
  marks: Mark[];
}

/** What a screen showed, as read by inpage.js. */
export interface MapMarker {
  test: string;
  label: string;
  fresh: string | null;
  x: number;
  y: number;
}

export interface Observation {
  screen: 'incident' | 'ended' | 'left' | 'no_access' | 'other';
  message?: string;
  link?: string;
  people?: Array<{ id: string; name: string; sub: string; status: string; fresh: string | null }>;
  places?: Array<{ version: number; label: string; removed: boolean }>;
  posts?: Array<{ kind: string; from: string; text: string; status: string | null; receipts: string[]; picture: boolean }>;
  pending?: string[];
  area?: string;
  map?: { center: [number, number]; zoom: number; width: number; height: number; clipped: boolean; markers: MapMarker[] } | null;
  urgent?: { text: string } | null;
  catchUp?: boolean;
  sideways?: number;
  blocked?: string[];
}

export interface DroneView {
  id: string;
  status: string;
  fresh: string | null;
  video: string | null;
  facts: Array<{ key: string; fresh: string; value: string }>;
}
