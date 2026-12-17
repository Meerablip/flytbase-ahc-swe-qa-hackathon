// What happens in one round. Certain moments are played every time, so nothing
// important is left to luck; random actions are mixed in between them, so no two
// rounds are the same.
import { ACTIONS, choose, DEEP_FAULTS, tagFrom, type Random } from './actions.js';
import { present } from './rules.js';
import type { Step, Who, World } from './types.js';

/** Losing and regaining signal is scripted, so random steps leave it alone. */
const SCRIPTED_ONLY = new Set(['offline', 'online']);

export function* script(world: World, rng: Random, tried: Map<string, number>, deep: boolean): Generator<Step | null> {
  const step = (type: string, who: Who, args: Step['args'] = {}): Step => ({ type, who, args });
  const boss = () => present(world).find((p) => p.owner)?.who ?? 'owner';
  // Whoever is in charge checks what was sent, unless they are the sender: after a
  // handover they can be, and nobody is shown their own camera.
  const checker = (sender: Who) => (boss() !== sender ? boss() : present(world).find((p) => p.online && p.who !== sender && p.who !== 'medic')?.who ?? 'owner');
  const explore = () => choose(world, rng, tried, SCRIPTED_ONLY);
  const faults = deep ? [...DEEP_FAULTS] : [];
  const fault = () => (faults.length ? step('fault', 'owner', { kind: faults.shift()! }) : null);
  const text = (words: string) => `${words} [${tagFrom(rng)}]`;

  // Three different phones take the three hands-on parts.
  const phones = (['commander', 'fire', 'police'] as Who[]).sort(() => rng() - 0.5);
  const [cutOff, talker, inspector] = phones;

  yield step('speed', talker, { receiver: cutOff, text: text('Timing check') });
  yield explore();
  const mark = ACTIONS.mark.propose(world, rng);
  yield mark && { ...mark, who: 'fire' };
  const marked = world.marks.find((m) => !m.removed && m.sent && m.history[0].by === 'fire');
  yield marked ? step('rename', boss(), { tag: marked.tag, label: `Renamed ${tagFrom(rng)}` }) : null;
  yield fault();
  yield explore();

  // Without signal: write, have the area change, come back, and walk away.
  yield step('offline', cutOff);
  yield step('message', cutOff, { to: 'all', urgent: false, photo: false, twice: true, text: text('Sent without signal') });
  yield step('radius', boss(), { value: world.radius === 180 ? 130 : 180 });
  yield step('online', cutOff);
  yield step('move', cutOff, { north: rng() < 0.5 ? 95 : -95, east: rng() < 0.5 ? 95 : -95 });

  yield step('message', boss(), { to: 'all', urgent: true, photo: false, twice: false, text: text('Pull back now') });
  yield fault();
  yield step('voice', talker, { receiver: checker(talker), text: text('Voice note') });
  yield step('camera', talker, { receiver: checker(talker) });
  yield step('keyboard', 'owner', { text: text('Typed without a mouse') });
  yield step('audit', inspector);
  yield explore();
  yield step('late-join', 'medic');
  yield fault();
  yield explore();

  // One person watches both drones, so a picture that does not follow the choice shows.
  const watchers = present(world).filter((p) => p.online && p.who !== 'medic');
  const watcher = watchers[Math.floor(rng() * watchers.length)]?.who ?? 'owner';
  yield step('look', watcher, { drone: 'drone-1' });
  yield step('look', watcher, { drone: 'drone-2' });
}
