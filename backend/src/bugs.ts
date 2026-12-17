// Bugs that can be switched on. Each one turns on a small piece of genuinely
// wrong code in the product, so everyone using it sees the problem. All are off
// after a restart. The testing system never reads this.
import { randomInt } from 'node:crypto';
import { Router, type RequestHandler } from 'express';

export const BUGS = [
  { id: 'double-join', level: 1, category: 'Functional', title: 'Double-clicking Join adds you twice', browser: true },
  { id: 'duplicate-resend', level: 3, category: 'Network recovery', title: 'A message written without signal is sent twice', browser: true },
  { id: 'position-stuck', level: 2, category: 'Map', title: 'After reconnecting, your old position replaces your new one', browser: false },
  { id: 'video-stuck', level: 2, category: 'Video', title: 'Switching drones keeps showing the first drone’s video', browser: true },
  { id: 'frozen-live', level: 2, category: 'Video', title: 'The picture freezes but still says Live', browser: true },
  { id: 'ended-video', level: 3, category: 'Security', title: 'Video keeps playing after the incident ends', browser: false },
  { id: 'lost-area', level: 3, category: 'State', title: 'A changed area never reaches someone who was offline', browser: true },
  { id: 'record-author', level: 3, category: 'Audit', title: 'The record credits a map change to the wrong person', browser: false },
  { id: 'hidden-ack', level: 1, category: 'Responsive', title: 'On phones the Acknowledge button is off the screen', browser: true },
  { id: 'slow-delivery', level: 3, category: 'Performance', title: 'Messages take five seconds to arrive', browser: false },
  { id: 'memory-leak', level: 3, category: 'Long running', title: 'A screen left open keeps growing', browser: true },
  { id: 'faint-text', level: 3, category: 'Accessibility', title: 'Button text is too faint to read', browser: true },
  { id: 'tiny-buttons', level: 3, category: 'Usability', title: 'Map buttons are too small to tap', browser: true },
  { id: 'silent-voice', level: 2, category: 'Voice', title: 'Voice notes arrive with no sound', browser: true },
  { id: 'camera-stays-on', level: 3, category: 'Security', title: 'Stopping your camera leaves it streaming', browser: true },
  { id: 'edit-unassigns', level: 2, category: 'Functional', title: 'Renaming or redrawing a mark unassigns its people', browser: true },
  { id: 'ack-all', level: 3, category: 'State', title: 'Acknowledging one urgent message acknowledges them all', browser: true },
] as const;

export type BugId = (typeof BUGS)[number]['id'];

const on = new Set<BugId>();
/** Set by “Surprise me”: the panel does not say which one is on until revealed. */
let hidden = false;

export const bug = (id: BugId): boolean => on.has(id);

export function bugRouter(requireOperator: RequestHandler): Router {
  const r = Router();

  // The app's own screens ask which of the browser-side bugs to act out.
  r.get('/flags', (_req, res) => {
    res.set('cache-control', 'no-store').json({ on: BUGS.filter((b) => b.browser && on.has(b.id)).map((b) => b.id) });
  });

  r.use(requireOperator);
  const state = () => ({
    hidden,
    active: on.size,
    bugs: BUGS.map(({ browser: _, ...b }) => ({ ...b, on: !hidden && on.has(b.id) })),
  });
  r.get('/', (_req, res) => res.json(state()));
  r.post('/surprise', (_req, res) => {
    on.clear();
    on.add(BUGS[randomInt(BUGS.length)].id);
    hidden = true;
    res.json(state());
  });
  r.post('/reveal', (_req, res) => {
    hidden = false;
    res.json(state());
  });
  r.post('/:id', (req, res) => {
    const found = BUGS.find((b) => b.id === req.params.id);
    if (!found) return res.status(404).json({ error: 'no such bug' });
    if (req.body?.on === true) on.add(found.id);
    else on.delete(found.id);
    res.json(state());
  });
  r.delete('/', (_req, res) => {
    on.clear();
    hidden = false;
    res.json(state());
  });
  return r;
}
