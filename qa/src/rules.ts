// The referee: what must be true of every screen, given what the robots did.
// Rules come from the requirements, not from how the app is written.
import { distanceM, placeAt } from './geo.js';
import type { Truth } from './truth.js';
import { config } from './config.js';
import type { Area, Message, Observation, Person, Violation, Who, World } from './types.js';

/** A connection that has been gone this long must be visible as gone. */
const OFFLINE_SEEN_MS = 7000;

export const canSee = (m: Message, who: Who): boolean => m.to === 'all' || m.to === who || m.from === who;

export const present = (world: World): Person[] => [...world.people.values()].filter((p) => p.joined && !p.left);

export class Verdicts {
  readonly violations: Violation[] = [];
  /** Areas that were actually looked at, so "passed" is never claimed for something untested. */
  readonly checked = new Map<Area, number>();

  check(area: Area): void {
    this.checked.set(area, (this.checked.get(area) ?? 0) + 1);
  }

  fail(v: Violation): void {
    this.violations.push(v);
  }
}

export function judge(world: World, seen: Map<Who, Observation>, truth: Truth): Verdicts {
  const out = new Verdicts();
  const now = Date.now();
  const nameOf = (who: Who) => world.people.get(who)!.name;
  const marksAt = new Map<string, Array<{ who: Who; latitude: number; longitude: number }>>();

  for (const [who, o] of seen) {
    const me = world.people.get(who)!;
    const name = me.name;

    out.check('Workflow');
    if (me.left) {
      out.check('Access');
      if (o.screen !== 'left' && o.screen !== 'no_access') {
        out.fail({ rule: 'access.leaver', area: 'Access', title: 'Someone who left can still see the incident', detail: `${name} left but still sees the “${o.screen}” screen.`, who });
      }
      continue;
    }
    if (o.screen !== 'incident') {
      out.fail({ rule: 'workflow.lost', area: 'Workflow', title: 'A participant lost the incident screen', detail: `${name} should be in the running incident but sees: ${o.message ?? o.screen}`, who });
      continue;
    }

    // ---- Layout: judged on every screen, online or not.
    out.check('Layout');
    if ((o.sideways ?? 0) > 2) out.fail({ rule: 'layout.sideways', area: 'Layout', title: 'The page scrolls sideways', detail: `${name}'s screen is ${o.sideways}px wider than the device.`, who });
    if (o.blocked?.length) out.fail({ rule: 'layout.blocked', area: 'Layout', title: 'A button cannot be reached', detail: `On ${name}'s screen: ${o.blocked.join('; ')}.`, who });
    if (o.map && !o.map.clipped) out.fail({ rule: 'layout.map-spill', area: 'Layout', title: 'The map spills outside its box', detail: `Map content is not clipped on ${name}'s screen.`, who });

    if (!me.online) {
      // ---- Offline: nothing on this screen may claim to be current.
      if (now - me.offlineSince < OFFLINE_SEEN_MS) continue;
      out.check('Freshness');
      if (o.link === 'connected') out.fail({ rule: 'freshness.own-link', area: 'Freshness', title: 'A cut-off screen still says connected', detail: `${name} has had no signal for ${Math.round((now - me.offlineSince) / 1000)} s and the top bar says connected.`, who });
      const live = [
        ...(o.people ?? []).filter((p) => p.fresh === 'live').map((p) => `${p.name}'s position`),
        ...(o.map?.markers ?? []).filter((m) => m.fresh === 'live').map((m) => `map marker ${m.label}`),
      ];
      if (live.length) out.fail({ rule: 'freshness.offline-live', area: 'Freshness', title: 'Old information is shown as live while cut off', detail: `${name} is cut off, yet these say live: ${live.slice(0, 4).join(', ')}.`, who });
      continue;
    }

    if (o.link !== 'connected') out.fail({ rule: 'workflow.reconnect', area: 'Workflow', title: 'A screen does not reconnect', detail: `${name} has signal but the top bar says “${o.link}”.`, who });

    // ---- People (FR-1.4)
    for (const p of world.people.values()) {
      if (!p.joined) continue;
      out.check('People');
      const rows = (o.people ?? []).filter((r) => r.name === p.name);
      if (rows.length > 1) {
        out.fail({ rule: 'people.duplicate', area: 'People', title: 'The same person appears more than once', detail: `${p.name} is listed ${rows.length} times on ${name}'s screen.`, who, now: true });
        continue;
      }
      if (rows.length === 0) {
        out.fail({ rule: 'people.missing', area: 'People', title: 'Someone is missing from the people list', detail: `${p.name} is not listed for ${name}.`, who });
        continue;
      }
      const status = rows[0].status;
      const want = p.left ? 'left' : p.online ? 'connected' : 'disconnected';
      if (p.who === who || (!p.online && !p.left && now - p.offlineSince < OFFLINE_SEEN_MS)) continue;
      if (status !== want) out.fail({ rule: `people.status-${want}`, area: 'People', title: 'A person’s connection status is wrong', detail: `${p.name} should show as ${want}; ${name} sees “${status}”.`, who });
    }

    // ---- Messages (FR-4.2, privacy 8.4)
    for (const m of world.messages) {
      const sender = world.people.get(m.from)!;
      if (!m.sent) continue;
      const rows = (o.posts ?? []).filter((r) => r.kind !== 'alert' && r.text === m.text);
      out.check('Messages');
      if (!canSee(m, who)) {
        if (rows.length) out.fail({ rule: 'messages.private', area: 'Messages', title: 'A private message was shown to someone else', detail: `${name} can read “${m.text}”, sent by ${sender.name} to ${nameOf(m.to as Who)}.`, who, now: true });
        continue;
      }
      if (rows.length === 0) out.fail({ rule: 'messages.missing', area: 'Messages', title: 'A message never arrived', detail: `“${m.text}” from ${sender.name} is not on ${name}'s screen.`, who });
      if (rows.length > 1) out.fail({ rule: 'messages.duplicate', area: 'Messages', title: 'A message appears more than once', detail: `“${m.text}” is shown ${rows.length} times to ${name}.`, who, now: true });
      if (rows.length !== 1) continue;
      const from = m.from === who ? 'You' : sender.name;
      if (rows[0].from !== from) out.fail({ rule: 'messages.sender', area: 'Messages', title: 'A message is shown under the wrong name', detail: `“${m.text}” was sent by ${sender.name}; ${name} sees “${rows[0].from}”.`, who, now: true });
      if (m.photo && !rows[0].picture) out.fail({ rule: 'messages.photo', area: 'Messages', title: 'A shared picture is missing', detail: `The picture on “${m.text}” is not shown to ${name}.`, who });
      if (m.from === who) {
        for (const reader of m.acked) {
          if (!rows[0].receipts.some((r) => r.startsWith(`${nameOf(reader)}: acknowledged`))) {
            out.fail({ rule: 'messages.receipt', area: 'Messages', title: 'The sender is not told it was acknowledged', detail: `${nameOf(reader)} acknowledged “${m.text}” but ${name} does not see that.`, who });
          }
        }
      }
      if (m.request && m.accepted && rows[0].status !== 'accepted') {
        out.fail({ rule: 'messages.request', area: 'Messages', title: 'A drone request shows the wrong state', detail: `“${m.text}” was accepted; ${name} sees “${rows[0].status}”.`, who });
      }
    }

    // ---- Marked places (FR-4.3)
    for (const mark of world.marks) {
      if (!mark.sent) continue;
      out.check('Map');
      const rows = (o.places ?? []).filter((r) => r.label === mark.label);
      const onMap = (o.map?.markers ?? []).filter((m) => m.test === 'map-mark' && m.label.replace(/ · yours$/, '') === mark.label);
      if (mark.removed) {
        if (onMap.length || rows.some((r) => !r.removed)) out.fail({ rule: 'map.removed-stays', area: 'Map', title: 'A removed mark still applies on someone’s screen', detail: `“${mark.label}” was removed but ${name} still sees it.`, who });
        continue;
      }
      if (rows.length > 1 || onMap.length > 1) out.fail({ rule: 'map.duplicate', area: 'Map', title: 'A marked place appears twice', detail: `“${mark.label}” is duplicated for ${name}.`, who, now: true });
      else if (!rows.length || !onMap.length) out.fail({ rule: 'map.missing', area: 'Map', title: 'A marked place never appears', detail: `“${mark.label}” is not on ${name}'s ${onMap.length ? 'list' : 'map'}.`, who });
      else if (rows[0].version !== mark.version) out.fail({ rule: 'map.old-version', area: 'Map', title: 'Someone is looking at an old version of a mark', detail: `“${mark.label}” is at version ${mark.version}; ${name} has ${rows[0].version}.`, who });
      if (onMap.length === 1 && o.map) {
        const list = marksAt.get(mark.label) ?? [];
        list.push({ who, ...placeAt(o.map, onMap[0].x, onMap[0].y) });
        marksAt.set(mark.label, list);
      }
    }

    // ---- Affected area (FR-2.4)
    out.check('Map');
    const area = /Version (\d+) · (\d+) m/.exec(o.area ?? '');
    if (area && (Number(area[1]) !== world.areaVersion || Number(area[2]) !== world.radius)) {
      out.fail({ rule: 'map.area', area: 'Map', title: 'The affected area is out of date', detail: `It is ${world.radius} m (version ${world.areaVersion}); ${name} sees ${area[2]} m (version ${area[1]}).`, who });
    }

    // ---- Where people are (FR-2.2, 8.1)
    for (const p of present(world)) {
      if (p.who === who || !p.sharing) continue;
      const marker = (o.map?.markers ?? []).find((m) => m.test === 'map-person' && (m.label === p.name || m.label.startsWith(`${p.name} ·`)));
      if (!p.online) {
        if (now - p.offlineSince > 12_000 && marker) {
          out.check('Freshness');
          if (marker.fresh === 'live') out.fail({ rule: 'freshness.person', area: 'Freshness', title: 'A lost person’s position still looks live', detail: `${p.name} has had no signal for over 12 s; ${name} sees them as live.`, who });
        }
        continue;
      }
      out.check('Map');
      if (!marker) {
        out.fail({ rule: 'map.person-missing', area: 'Map', title: 'A participant is missing from the map', detail: `${p.name} is sharing a location but ${name} cannot see them.`, who });
      } else if (o.map) {
        const off = distanceM(placeAt(o.map, marker.x, marker.y), p.geo);
        if (off > 20) out.fail({ rule: 'map.person-wrong', area: 'Map', title: 'A participant is in the wrong place on the map', detail: `${name} sees ${p.name} ${Math.round(off)} m from where they are.`, who });
      }
    }

    // ---- Where drones are (FR-2.3)
    for (const droneId of config.drones) {
      const marker = o.map?.markers.find((m) => m.test === `map-${droneId}`);
      if (!marker || marker.fresh !== 'live' || !o.map) continue;
      const places = truth.places(droneId, 5000);
      if (!places.length) continue;
      out.check('Map');
      const at = placeAt(o.map, marker.x, marker.y);
      const off = Math.min(...places.map((p) => distanceM(at, p)));
      if (off > 25) out.fail({ rule: 'map.drone-wrong', area: 'Map', title: 'A drone is in the wrong place on the map', detail: `${name} sees ${droneId} ${Math.round(off)} m from where it is, marked live.`, who });
    }
  }

  // ---- Everyone must see a mark in the same place (FR-4.3).
  for (const [label, list] of marksAt) {
    const [first, ...rest] = list;
    const apart = Math.max(0, ...rest.map((r) => distanceM(first, r)));
    if (apart > 12) out.fail({ rule: 'map.disagree', area: 'Map', title: 'People see the same mark in different places', detail: `“${label}” differs by ${Math.round(apart)} m between screens.` });
  }
  return out;
}
