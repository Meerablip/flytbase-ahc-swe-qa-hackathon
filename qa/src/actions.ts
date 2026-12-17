// What robot users do, including the awkward things real people do. Every action
// is a plain record (a Step), so a run can be replayed or cut down exactly.
import { config } from './config.js';
import { offset } from './geo.js';
import { present } from './rules.js';
import { CHECK_ACTIONS } from './checks.js';
import type { Robot } from './robot.js';
import { control } from './truth.js';
import type { Area, Mark, Message, Person, Step, Violation, Who, World } from './types.js';

export const CENTRE = { latitude: 18.5613, longitude: 73.6944 };
const KIND_NAMES = { hazard: 'hazard', staging: 'staging point', nogo: 'no-go area' } as const;

export interface Stage {
  world: World;
  robot(who: Who): Robot;
  /** Join a robot to the running incident through the invite link. */
  join(who: Who): Promise<void>;
  note(problem: Violation): Promise<void>;
  /** Say that something in this area was really looked at. */
  count(area: Area): void;
  metric(name: 'delivery' | 'join', ms: number): void;
  checkDrone(who: Who, droneId: string): Promise<void>;
  /** Deal with anything that popped up over a robot's screen. */
  clearPopups(who: Who): Promise<void>;
  checkCatchUp(who: Who, late: boolean): Promise<void>;
  checkShutOut(who: Who, rule: string, title: string): Promise<void>;
}

export type Random = () => number;

export function random(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(list: T[], rng: Random): T | undefined => list[Math.floor(rng() * list.length)];
export const tagFrom = (rng: Random) => Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(rng() * 31)]).join('');

const PHRASES = ['Smoke thickening on the north side', 'Hydrant at gate 2 is dry', 'Two people seen near tank 3', 'Road from the east is blocked', 'Wind has turned'];
const ORDERS = ['Pull back now', 'Hold position', 'Evacuate the east side', 'Stop work near the tanks'];
const PLACES = ['Tank', 'Valve', 'Drum store', 'Gate', 'Pump house', 'Roof'];

export interface Action {
  type: string;
  weight: number;
  /** Null when it cannot happen right now. */
  propose(world: World, rng: Random): Step | null;
  /** Returns false if it no longer applies (during a replay). */
  run(stage: Stage, step: Step): Promise<boolean>;
  describe(world: World, step: Step): string;
}

const nameOf = (world: World, who: Who) => world.people.get(who)?.name ?? who;
export const person = (world: World, who: Who): Person | undefined => {
  const p = world.people.get(who);
  return p?.joined && !p.left ? p : undefined;
};
const online = (world: World) => present(world).filter((p) => p.online);
const inCharge = (world: World) => online(world).filter((p) => p.owner || p.role === 'commander');
const activeMarks = (world: World) => world.marks.filter((m) => !m.removed && m.sent);
const step = (type: string, who: Who, args: Step['args'] = {}): Step => ({ type, who, args });

export const tab = (robot: Robot, name: string) => robot.testId(`tab-${name}`).click();

export const newMessage = (from: Who, text: string, more: Partial<Message> = {}): Message => ({
  tag: text, text, from, to: 'all', urgent: false, request: false, photo: false, sent: false, acked: new Set(), held: new Set(), accepted: false, ...more,
});

export async function compose(
  stage: Stage,
  who: Who,
  m: { text: string; to: Who | 'all'; urgent: boolean; kind?: 'look'; photo?: boolean; twice?: boolean; onSend?: () => void },
): Promise<void> {
  const robot = stage.robot(who);
  await tab(robot, 'messages');
  await robot.testId('compose-type').selectOption(m.kind ?? '');
  if (!m.kind) {
    await robot.testId('compose-to').selectOption(m.to === 'all' ? 'all' : 'some');
    if (m.to !== 'all') {
      const wanted = stage.world.people.get(m.to)!.name;
      const boxes = robot.page.locator('.recipients label');
      for (let i = 0; i < (await boxes.count()); i++) {
        const box = boxes.nth(i);
        await box.locator('input').setChecked((await box.innerText()).trim().startsWith(wanted));
      }
    }
  }
  if (m.photo) {
    const picture = await robot.page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 240, height: 160 } });
    await robot.testId('compose-photo').setInputFiles({ name: 'sighting.png', mimeType: 'image/png', buffer: picture });
    await robot.testId('compose-attachments').locator('img').waitFor();
  }
  await robot.testId('compose-text').fill(m.text);
  await robot.testId('compose-urgent').setChecked(m.urgent);
  m.onSend?.();
  // An impatient thumb: a second tap must not send it again.
  if (m.twice) await robot.testId('compose-send').dblclick();
  else await robot.testId('compose-send').click();
}

const message: Action = {
  type: 'message',
  weight: 6,
  propose(world, rng) {
    const from = pick(present(world), rng);
    if (!from) return null;
    const others = present(world).filter((p) => p.who !== from.who);
    const to = rng() < 0.3 ? (pick(others, rng)?.who ?? 'all') : 'all';
    const urgent = rng() < 0.3;
    return step('message', from.who, {
      to,
      urgent,
      photo: rng() < 0.15,
      twice: rng() < 0.3,
      text: `${pick(urgent ? ORDERS : PHRASES, rng)} [${tagFrom(rng)}]`,
    });
  },
  async run(stage, s) {
    const from = person(stage.world, s.who);
    const to = s.args.to as Who | 'all';
    if (!from || (to !== 'all' && !person(stage.world, to))) return false;
    const text = s.args.text as string;
    const m = newMessage(s.who, text, { to, urgent: Boolean(s.args.urgent), photo: Boolean(s.args.photo) });
    await compose(stage, s.who, { ...m, twice: Boolean(s.args.twice) });
    m.sent = from.online;
    stage.world.messages.push(m);
    return true;
  },
  describe: (world, s) =>
    `${nameOf(world, s.who)} sends ${s.args.urgent ? 'an urgent' : 'a'} message to ${s.args.to === 'all' ? 'everyone' : nameOf(world, s.args.to as Who)}` +
    `${s.args.photo ? ' with a picture' : ''}${s.args.twice ? ', tapping Send twice' : ''}: “${s.args.text}”`,
};

const request: Action = {
  type: 'request',
  weight: 1,
  propose(world, rng) {
    const from = pick(online(world).filter((p) => !p.owner), rng);
    return from ? step('request', from.who, { text: `Check behind the warehouse [${tagFrom(rng)}]` }) : null;
  },
  async run(stage, s) {
    const from = person(stage.world, s.who);
    if (!from) return false;
    const text = s.args.text as string;
    await compose(stage, s.who, { text, to: 'all', urgent: false, kind: 'look' });
    stage.world.messages.push(newMessage(s.who, text, { request: true, sent: from.online }));
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} asks the drone team to look somewhere: “${s.args.text}”`,
};

const accept: Action = {
  type: 'accept',
  weight: 2,
  propose(world, rng) {
    const boss = online(world).find((p) => p.owner);
    const open = pick(world.messages.filter((m) => m.request && m.sent && !m.accepted), rng);
    return boss && open ? step('accept', boss.who, { text: open.text }) : null;
  },
  async run(stage, s) {
    const m = stage.world.messages.find((x) => x.text === s.args.text && x.request && x.sent);
    const boss = person(stage.world, s.who);
    if (!m || !boss?.owner || !boss.online) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'messages');
    await robot.testId('post').filter({ hasText: m.text }).getByTestId('request-accept').click();
    m.accepted = true;
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} accepts the request “${s.args.text}”`,
};

/** Tap the map at a fraction of its size, trying nearby if a marker is in the way. */
async function tapMap(robot: Robot, fx: number, fy: number): Promise<void> {
  const map = robot.testId('incident-map');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  // On a phone the marking bar covers the top of the map, so aim below it.
  const bar = await robot.page.locator('.map-tool').boundingBox().catch(() => null);
  const top = bar && bar.y < box.y + box.height / 2 ? Math.max(box.y, bar.y + bar.height) : box.y;
  await robot.page.mouse.click(box.x + box.width * fx, top + (box.y + box.height - top) * fy);
}

async function placeMark(robot: Robot, kind: Mark['kind'], label: string, fx: number, fy: number): Promise<void> {
  await robot.testId('mark').click();
  await robot.testId('mark-kind').selectOption(kind);
  const form = robot.testId('mark-form');
  const shown = (ms: number) => form.waitFor({ timeout: ms }).then(() => true, () => false);
  for (const nudge of [0, 0.09, -0.11]) {
    if (await form.isVisible()) break;
    const x = fx + nudge;
    if (kind === 'nogo') {
      await tapMap(robot, x, fy);
      await tapMap(robot, x + 0.12, fy);
      await tapMap(robot, x + 0.06, fy + 0.1);
      const next = robot.testId('mark-next');
      if ((await next.count()) && (await next.isEnabled())) await next.click();
    } else {
      await tapMap(robot, x, fy);
    }
    if (await shown(2500)) break;
  }
  await robot.testId('mark-label').fill(label);
  await robot.testId('mark-save').click();
}

const mark: Action = {
  type: 'mark',
  weight: 3,
  propose(world, rng) {
    const by = pick(present(world).filter((p) => p.owner || p.role === 'commander' || p.role === 'fire'), rng);
    if (!by || world.marks.length >= 5) return null;
    const kind = rng() < 0.5 ? 'hazard' : rng() < 0.6 ? 'staging' : 'nogo';
    // Spread them out so taps land on open map.
    const slot = world.marks.length;
    return step('mark', by.who, { kind, label: `${pick(PLACES, rng)} ${tagFrom(rng)}`, fx: 0.18 + (slot % 3) * 0.26, fy: 0.28 + Math.floor(slot / 3) * 0.25 });
  },
  async run(stage, s) {
    const by = person(stage.world, s.who);
    if (!by) return false;
    const kind = s.args.kind as Mark['kind'];
    const label = s.args.label as string;
    await placeMark(stage.robot(s.who), kind, label, s.args.fx as number, s.args.fy as number);
    stage.world.marks.push({ tag: label, label, kind, version: 1, removed: false, sent: by.online, history: [{ verb: 'marked', by: s.who, label }] });
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} marks a ${KIND_NAMES[s.args.kind as Mark['kind']]} “${s.args.label}”`,
};

const placeRow = (robot: Robot, label: string) => robot.testId('place').filter({ has: robot.page.locator('header strong', { hasText: label }) });

const rename: Action = {
  type: 'rename',
  weight: 2,
  propose(world, rng) {
    const by = pick(inCharge(world), rng);
    const target = pick(activeMarks(world), rng);
    return by && target ? step('rename', by.who, { tag: target.tag, label: `${pick(PLACES, rng)} ${tagFrom(rng)}` }) : null;
  },
  async run(stage, s) {
    const m = activeMarks(stage.world).find((x) => x.tag === s.args.tag);
    if (!m || !inCharge(stage.world).some((p) => p.who === s.who)) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'places');
    await placeRow(robot, m.label).getByTestId('place-edit').click();
    await robot.testId('mark-label').fill(s.args.label as string);
    await robot.testId('mark-save').click();
    m.label = s.args.label as string;
    m.version += 1;
    m.history.push({ verb: 'changed', by: s.who, label: m.label });
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} renames a mark to “${s.args.label}”`,
};

const remove: Action = {
  type: 'remove',
  weight: 1,
  propose(world, rng) {
    const by = pick(inCharge(world), rng);
    const target = pick(activeMarks(world), rng);
    return by && target ? step('remove', by.who, { tag: target.tag }) : null;
  },
  async run(stage, s) {
    const m = activeMarks(stage.world).find((x) => x.tag === s.args.tag);
    if (!m || !inCharge(stage.world).some((p) => p.who === s.who)) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'places');
    await placeRow(robot, m.label).getByTestId('place-remove').click();
    m.removed = true;
    m.history.push({ verb: 'removed', by: s.who, label: m.label });
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} removes a mark`,
};

const radius: Action = {
  type: 'radius',
  weight: 1.2,
  propose(world, rng) {
    const by = pick(inCharge(world), rng);
    if (!by) return null;
    const value = pick([80, 120, 150, 200, 250].filter((v) => v !== world.radius), rng)!;
    return step('radius', by.who, { value });
  },
  async run(stage, s) {
    if (!inCharge(stage.world).some((p) => p.who === s.who) || s.args.value === stage.world.radius) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'incident');
    await robot.testId('area-radius').fill(String(s.args.value));
    await robot.testId('area-apply').click();
    stage.world.radius = s.args.value as number;
    stage.world.areaVersion += 1;
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} changes the affected area to ${s.args.value} m`,
};

const move: Action = {
  type: 'move',
  weight: 2.5,
  propose(world, rng) {
    // Not the medic: the iPhone engine goes on reporting its first position after
    // the simulated one changes, which would look like a fault in the app.
    const who = pick(online(world).filter((p) => p.sharing && p.who !== 'medic'), rng);
    return who ? step('move', who.who, { north: Math.round(rng() * 140 - 70), east: Math.round(rng() * 140 - 70) }) : null;
  },
  async run(stage, s) {
    const p = person(stage.world, s.who);
    if (!p?.sharing || !p.online) return false;
    p.geo = offset(CENTRE, s.args.north as number, s.args.east as number);
    p.movedAt = Date.now();
    await stage.robot(s.who).moveTo(p.geo);
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} walks to a new spot`,
};

const offline: Action = {
  type: 'offline',
  weight: 3,
  propose(world, rng) {
    if (present(world).some((p) => !p.online)) return null;
    const who = pick(online(world).filter((p) => !p.owner && p.who !== 'medic'), rng);
    return who ? step('offline', who.who) : null;
  },
  async run(stage, s) {
    const p = person(stage.world, s.who);
    if (!p?.online) return false;
    await stage.robot(s.who).offline(true);
    p.online = false;
    p.offlineSince = Date.now();
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} loses signal`,
};

const back: Action = {
  type: 'online',
  weight: 3,
  propose(world, rng) {
    const who = pick(present(world).filter((p) => !p.online), rng);
    return who ? step('online', who.who) : null;
  },
  async run(stage, s) {
    const p = person(stage.world, s.who);
    if (!p || p.online) return false;
    await stage.robot(s.who).offline(false);
    p.online = true;
    // What waited on the device now goes out.
    for (const m of stage.world.messages) {
      if (m.from === s.who) m.sent = true;
      if (m.held.delete(s.who)) m.acked.add(s.who);
    }
    for (const m of stage.world.marks) if (m.history[0].by === s.who) m.sent = true;
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} gets signal back`,
};

const refresh: Action = {
  type: 'refresh',
  weight: 1.2,
  propose(world, rng) {
    const who = pick(online(world), rng);
    return who ? step('refresh', who.who) : null;
  },
  async run(stage, s) {
    const p = person(stage.world, s.who);
    if (!p?.online) return false;
    const robot = stage.robot(s.who);
    await robot.page.reload();
    await robot.testId('incident-map').waitFor({ timeout: 15_000 });
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} refreshes the page`,
};

const look: Action = {
  type: 'look',
  weight: 2.5,
  propose(world, rng) {
    const who = pick(online(world), rng);
    return who ? step('look', who.who, { drone: pick(config.drones, rng)! }) : null;
  },
  async run(stage, s) {
    if (!person(stage.world, s.who)?.online) return false;
    await stage.checkDrone(s.who, s.args.drone as string);
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} switches to ${s.args.drone} and watches it`,
};

const fly: Action = {
  type: 'fly',
  weight: 1,
  propose(world, rng) {
    const boss = present(world).find((p) => p.owner);
    return boss ? step('fly', boss.who, { command: rng() < 0.65 ? 'takeoff' : 'land' }) : null;
  },
  async run(stage, s) {
    // Refused when it is already doing that; that is fine.
    await control('/api/control/command', 'POST', { deviceId: config.flyer, type: s.args.command }).catch(() => undefined);
    return true;
  },
  describe: (world, s) => `The drone team tells drone 2 to ${s.args.command === 'takeoff' ? 'take off' : 'land'}`,
};

const lateJoin: Action = {
  type: 'late-join',
  weight: 1.5,
  propose: (world) => (world.people.get('medic')?.joined ? null : step('late-join', 'medic')),
  async run(stage, s) {
    if (stage.world.people.get(s.who)?.joined) return false;
    const age = Date.now() - stage.world.startedAt;
    await stage.join(s.who);
    // Briefing is owed to anyone arriving after a minute; near the line, do not judge.
    await stage.checkCatchUp(s.who, age > 65_000);
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} joins late, double-clicking Join`,
};

const leave: Action = {
  type: 'leave',
  weight: 0.6,
  propose(world, rng) {
    if ([...world.people.values()].some((p) => p.left)) return null;
    const who = pick(online(world).filter((p) => !p.owner && (p.who === 'police' || p.who === 'medic')), rng);
    return who ? step('leave', who.who) : null;
  },
  async run(stage, s) {
    const p = person(stage.world, s.who);
    if (!p?.online || p.owner) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'incident');
    const token = await stage.robot(s.who).page.evaluate(`JSON.parse(localStorage.getItem('incident:' + location.pathname.split('/').pop())).sessionToken`);
    robot.sessionToken = token as string;
    await robot.page.getByRole('button', { name: 'Leave incident' }).click();
    p.left = true;
    await stage.checkShutOut(s.who, 'access.leaver-token', 'Someone who left still has access');
    return true;
  },
  describe: (world, s) => `${nameOf(world, s.who)} leaves the incident`,
};

const handover: Action = {
  type: 'handover',
  weight: 0.6,
  propose(world) {
    const boss = online(world).find((p) => p.owner);
    const next = online(world).find((p) => p.who === 'commander');
    return boss?.who === 'owner' && next ? step('handover', 'owner') : null;
  },
  async run(stage, s) {
    const boss = person(stage.world, s.who);
    const next = person(stage.world, 'commander');
    if (!boss?.owner || !boss.online || !next?.online) return false;
    const robot = stage.robot(s.who);
    await tab(robot, 'incident');
    const value = await robot.testId('handover-to').locator('option', { hasText: next.name }).getAttribute('value');
    await robot.testId('handover-to').selectOption(value!);
    await robot.testId('handover').click();
    boss.owner = false;
    next.owner = true;
    [boss.role, next.role] = [next.role, boss.role];
    const heir = stage.robot(next.who);
    // Being handed over to interrupts, as it should.
    await heir.testId('urgent').waitFor({ timeout: 4000 }).catch(() => undefined);
    await stage.clearPopups(next.who);
    await tab(heir, 'incident');
    await heir
      .testId('invite-link')
      .waitFor()
      .catch(() => void stage.note({ rule: 'workflow.handover', area: 'Workflow', title: 'A handover does not give the successor control', detail: `${next.name} took over but has no invite link or controls.`, who: next.who }));
    return true;
  },
  describe: (world) => `${nameOf(world, 'owner')} hands over to ${nameOf(world, 'commander')}`,
};

/** Environment faults, used only in a deep check: they affect everyone using the app. */
const fault: Action = {
  type: 'fault',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const kind = s.args.kind as string;
    const body =
      kind === 'video-freeze' ? { kind, deviceId: 'drone-1', seconds: 14 } : kind === 'socket-drop' ? { kind, value: 100, seconds: 12 } : { kind, seconds: 11 };
    await control('/api/control/fault', 'POST', body);
    // Look while it is happening.
    await new Promise((r) => setTimeout(r, 6500));
    const watcher = online(stage.world).find((p) => p.who !== 'owner') ?? online(stage.world)[0];
    if (watcher) await stage.checkDrone(watcher.who, 'drone-1');
    await new Promise((r) => setTimeout(r, 5000));
    return true;
  },
  describe: (_world, s) =>
    ({ 'video-freeze': 'The video server freezes drone 1’s picture', 'socket-drop': 'All live data is lost on the way', 'sim-offline': 'The drone data source goes offline' })[s.args.kind as string] ?? 'A fault',
};

export const DEEP_FAULTS = ['video-freeze', 'socket-drop', 'sim-offline'];

export const ACTIONS: Record<string, Action> = Object.fromEntries(
  [message, request, accept, mark, rename, remove, radius, move, offline, back, refresh, look, fly, lateJoin, leave, handover, fault].map((a) => [a.type, a]),
);

// Added on first use: the checks module imports from this one.
export function actionFor(type: string): Action {
  for (const a of CHECK_ACTIONS) ACTIONS[a.type] ??= a;
  return ACTIONS[type];
}

export const coverageKey = (world: World, s: Step): string => {
  const actor = world.people.get(s.who);
  const condition = actor && actor.joined && !actor.online ? 'while cut off' : present(world).some((p) => !p.online) ? 'with someone cut off' : 'all connected';
  return `${s.type}|${condition}`;
};

/** Choose the next thing to do, favouring what has been tried least. */
export function choose(world: World, rng: Random, tried: Map<string, number>, leaveOut: Set<string> = new Set()): Step | null {
  const options: Array<{ step: Step; weight: number }> = [];
  for (const action of Object.values(ACTIONS)) {
    if (!action.weight || leaveOut.has(action.type)) continue;
    const s = action.propose(world, rng);
    if (s) options.push({ step: s, weight: action.weight / Math.sqrt(1 + (tried.get(coverageKey(world, s)) ?? 0)) });
  }
  let roll = rng() * options.reduce((sum, o) => sum + o.weight, 0);
  for (const o of options) {
    roll -= o.weight;
    if (roll <= 0) return o.step;
  }
  return options[0]?.step ?? null;
}
