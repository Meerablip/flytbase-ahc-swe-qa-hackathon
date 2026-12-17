// One round: a short incident lived from start to finish by the robots, with the
// referee looking after every step.
import type { Page } from 'playwright-core';
import { ACTIONS, CENTRE, DEEP_FAULTS, choose, coverageKey, random, type Random, type Stage } from './actions.js';
import { config } from './config.js';
import { offset } from './geo.js';
import { canSee, judge, present, Verdicts } from './rules.js';
import { CLICK_MS, reason, type Robot } from './robot.js';
import { control, type Truth } from './truth.js';
import type { Area, Observation, Person, Step, Violation, Who, World } from './types.js';

export const CAST: Record<Who, { name: string; role: string; north: number; east: number }> = {
  owner: { name: 'Olive', role: 'operator', north: 0, east: 0 },
  commander: { name: 'Cyrus', role: 'commander', north: 60, east: -40 },
  fire: { name: 'Farah', role: 'fire', north: 35, east: 55 },
  police: { name: 'Pavel', role: 'police', north: -55, east: 30 },
  medic: { name: 'Meena', role: 'medical', north: -30, east: -60 },
};

export interface Evidence {
  steps: string[];
  screenshot: Buffer | null;
  round: number;
}

export interface Hooks {
  log(text: string): void;
  found(violation: Violation, evidence: Evidence): void;
  /** Resolves when the run may continue; rejects when it must stop. */
  gate(): Promise<void>;
}

export interface RoundOptions {
  n: number;
  seed: number;
  deep: boolean;
  /** Replay exactly these steps instead of choosing. */
  plan?: Step[];
  /** End early once this rule has been broken (used when confirming). */
  stopOn?: string;
  tried: Map<string, number>;
}

export interface RoundResult {
  broken: Set<string>;
  checked: Map<Area, number>;
  steps: Step[];
  completed: boolean;
}

/** Past the 12 s after which a lost person must no longer look live. */
const OFFLINE_DWELL_MS = 13_000;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const difference = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
const number = (text: string) => Number.parseFloat(text);

export class Round implements Stage {
  readonly world: World;
  private readonly rng: Random;
  private readonly broken = new Set<string>();
  private readonly checked = new Map<Area, number>();
  private readonly steps: Step[] = [];
  private readonly story: string[] = [];
  private incidentId = '';
  private invite = '';
  private readonly briefed = new Set<Who>();

  constructor(
    private readonly robots: Record<Who, Robot>,
    /** The tester's own page: independent video players and the reviewer. */
    private readonly hub: () => Page,
    private readonly truth: Truth,
    private readonly hooks: Hooks,
    private readonly opts: RoundOptions,
  ) {
    this.rng = random(opts.seed);
    const people = new Map<Who, Person>();
    for (const [who, c] of Object.entries(CAST) as Array<[Who, (typeof CAST)[Who]]>) {
      people.set(who, {
        who,
        name: c.name,
        role: c.role,
        joined: false,
        left: false,
        online: true,
        offlineSince: 0,
        owner: who === 'owner',
        sharing: false,
        geo: offset(CENTRE, c.north, c.east),
        movedAt: Date.now(),
      });
    }
    this.world = { title: `QA robot drill ${opts.n}`, startedAt: Date.now(), radius: 100, areaVersion: 1, people, messages: [], marks: [] };
  }

  robot(who: Who): Robot {
    return this.robots[who];
  }

  note(v: Violation): void {
    void this.report(v);
  }

  private async report(v: Violation): Promise<void> {
    if (this.broken.has(v.rule)) return;
    this.broken.add(v.rule);
    const robot = this.robots[v.who ?? 'owner'];
    this.hooks.found(v, { steps: [...this.story], screenshot: await robot.screenshot(60), round: this.opts.n });
  }

  private count(area: Area, n = 1): void {
    this.checked.set(area, (this.checked.get(area) ?? 0) + n);
  }

  private done(): boolean {
    return this.opts.stopOn !== undefined && this.broken.has(this.opts.stopOn);
  }

  private say(text: string): void {
    this.story.push(text);
    this.hooks.log(text);
  }

  async run(): Promise<RoundResult> {
    let completed = false;
    try {
      await this.setUp();
      await this.settle();
      await this.play();
      if (!this.done()) await this.finish();
      completed = true;
    } catch (e) {
      if ((e as Error).message === 'stopped') throw e;
      // The product did not let the round go on: that is itself a finding.
      await this.report({
        rule: 'workflow.stuck',
        area: 'Workflow',
        title: 'The journey cannot be completed',
        detail: `Stopped after “${this.story.at(-1) ?? 'starting'}”: ${reason(e)}`,
      });
    } finally {
      await this.tidy();
    }
    return { broken: this.broken, checked: this.checked, steps: this.steps, completed };
  }

  // ---- Starting and joining ----

  private async setUp(): Promise<void> {
    const owner = this.robots.owner;
    await owner.open(this.world.people.get('owner')!.geo);
    await owner.page.goto(config.app);
    await this.enterKey(owner.page);
    owner.answers = [this.world.title, CAST.owner.name];
    this.say(`${CAST.owner.name} starts an incident from the cockpit`);
    await owner.testId('start-incident').click();
    await owner.testId('incident-map').waitFor({ timeout: 20_000 });
    this.world.startedAt = Date.now();
    this.incidentId = new URL(owner.page.url()).pathname.split('/').pop()!;
    this.world.people.get('owner')!.joined = true;
    await owner.testId('tab-incident').click();
    for (const drone of config.drones) {
      const box = owner.testId(`include-${drone}`);
      await box.waitFor();
      if (!(await box.isChecked())) await box.click();
    }
    this.invite = await owner.testId('invite-link').inputValue();
    const area = /Version (\d+) · (\d+) m/.exec(await owner.testId('area-info').innerText());
    if (area) [this.world.areaVersion, this.world.radius] = [Number(area[1]), Number(area[2])];
    await owner.testId('tab-drones').click();

    for (const who of ['commander', 'fire', 'police'] as const) {
      await this.hooks.gate();
      await this.join(who);
    }
    await this.openPlayers().catch((e: Error) =>
      this.report({ rule: 'video.unreachable', area: 'Video', title: 'The video server cannot be reached', detail: e.message.split('\n')[0] }),
    );
  }

  private async enterKey(page: Page): Promise<void> {
    const key = page.locator('input[type=password]');
    await key.or(page.getByTestId('start-incident')).or(page.getByTestId('integrity')).first().waitFor({ timeout: 20_000 });
    if (await key.count()) {
      await key.fill(config.operatorKey);
      await page.locator('form button').click();
    }
  }

  async join(who: Who): Promise<void> {
    const robot = this.robots[who];
    const p = this.world.people.get(who)!;
    await robot.open(p.geo);
    await robot.page.goto(this.invite);
    await robot.page.locator('input').fill(p.name);
    await robot.page.locator('select').selectOption(p.role);
    this.say(`${p.name} joins with the invite link, double-clicking Join`);
    await robot.testId('join-submit').dblclick();
    await robot.testId('incident-map').waitFor({ timeout: 20_000 });
    p.joined = true;
    // Give a briefing or an urgent message time to appear before touching anything.
    await sleep(1500);
    if (await robot.testId('catch-up').count()) this.briefed.add(who);
    await this.clearPopups(who);
    await robot.testId('share-location').click();
    p.sharing = true;
    p.movedAt = Date.now();
  }

  private async openPlayers(): Promise<void> {
    for (const drone of config.drones) await this.hubPlay(drone, drone, config.operatorKey);
    // A participant's own video session, kept open to see whether ending really cuts it.
    const token = await this.tokenOf('fire');
    this.robots.fire.sessionToken = token;
    await this.hubPlay('kept', 'drone-1', token);
  }

  private tokenOf(who: Who): Promise<string> {
    return this.robots[who].page.evaluate(`JSON.parse(localStorage.getItem('incident:${this.incidentId}')).sessionToken`) as Promise<string>;
  }

  private hubPlay(key: string, drone: string, token: string): Promise<number> {
    return this.hub().evaluate(`window.__qa.play(${JSON.stringify(key)}, ${JSON.stringify(`${config.video}/${drone}/whep`)}, ${JSON.stringify(token)})`) as Promise<number>;
  }

  // ---- Living the incident ----

  private async play(): Promise<void> {
    const plan = this.opts.plan;
    let stepsOffline = 0;
    const faults = this.opts.deep ? [...DEEP_FAULTS] : [];
    for (let i = 0; i < (plan?.length ?? config.steps) && !this.done(); i++) {
      await this.hooks.gate();
      let step = plan?.[i] ?? null;
      if (!plan) {
        const due = faults.length && i > 0 && i % 4 === 0;
        step = due ? { type: 'fault', who: 'owner', args: { kind: faults.shift()! } } : choose(this.world, this.rng, this.opts.tried, stepsOffline);
      }
      if (!step) continue;
      const action = ACTIONS[step.type];
      const actor = this.world.people.get(step.who)!;
      const sentence = action.describe(this.world, step);
      const key = coverageKey(this.world, step);
      try {
        await this.clearPopups(step.who);
        this.say(actor.joined && !actor.online && step.type !== 'online' ? `${sentence} (while cut off)` : sentence);
        if (!(await action.run(this, step))) {
          this.story.pop();
          continue;
        }
      } catch (e) {
        // Under a deliberate fault an action may rightly fail.
        if (this.truth.faults.size === 0) {
          await this.report({
            rule: `workflow.${step.type}`,
            area: 'Workflow',
            title: `An action cannot be completed (${step.type})`,
            detail: `${sentence} failed: ${reason(e)}`,
            who: step.who,
          });
        }
        continue;
      }
      this.steps.push(step);
      this.opts.tried.set(key, (this.opts.tried.get(key) ?? 0) + 1);
      stepsOffline = present(this.world).some((p) => !p.online) ? stepsOffline + 1 : 0;
      // Stay cut off long enough that every screen must by now admit it.
      if (step.type === 'offline') await sleep(OFFLINE_DWELL_MS);
      await this.settle();
    }
    // Everyone gets their signal back before the books are compared.
    for (const p of present(this.world).filter((p) => !p.online)) {
      const step: Step = { type: 'online', who: p.who, args: {} };
      this.say(ACTIONS.online.describe(this.world, step));
      await ACTIONS.online.run(this, step);
    }
    await this.settle();
    if (!plan) await this.watchDrones();
  }

  /** Every round ends with someone watching each drone, so video and readings are never left to chance. */
  private async watchDrones(): Promise<void> {
    const watchers = present(this.world);
    for (const drone of config.drones) {
      if (this.done() || !watchers.length) return;
      await this.hooks.gate();
      const step: Step = { type: 'look', who: watchers[Math.floor(this.rng() * watchers.length)].who, args: { drone } };
      await this.clearPopups(step.who);
      this.say(ACTIONS.look.describe(this.world, step));
      try {
        if (await ACTIONS.look.run(this, step)) this.steps.push(step);
      } catch (e) {
        if (this.truth.faults.size === 0) {
          await this.report({ rule: 'workflow.look', area: 'Workflow', title: 'A drone cannot be opened', detail: reason(e), who: step.who });
        }
      }
    }
    await this.settle();
  }

  /** Deal with what would be in a person's way: an urgent message, a briefing. */
  async clearPopups(who: Who): Promise<void> {
    const robot = this.robots[who];
    const p = this.world.people.get(who)!;
    if (!p.joined || p.left) return;
    const briefing = robot.testId('catch-up-close');
    for (let i = 0; i < 6; i++) {
      if (await robot.testId('urgent').count()) {
        const problem = await robot.qa<string | null>(`reachable('urgent-ack')`);
        if (problem) await this.report({ rule: 'layout.ack', area: 'Layout', title: 'The Acknowledge button cannot be reached', detail: `On ${p.name}'s screen the button ${problem}.`, who });
        const text = (await robot.testId('urgent-text').innerText()).trim();
        await robot.testId('urgent-ack').click({ timeout: CLICK_MS });
        // Only counts as sent to the author once there is signal.
        const m = this.world.messages.find((x) => x.text === text);
        if (m) (p.online ? m.acked : m.held).add(who);
      } else if (await briefing.count()) {
        await briefing.click();
      } else return;
    }
  }

  /** Give every screen time to agree with what happened, then judge. */
  private async settle(): Promise<void> {
    const until = Date.now() + config.settleMs;
    for (;;) {
      const seen = new Map<Who, Observation>();
      const joined = [...this.world.people.values()].filter((p) => p.joined);
      await Promise.all(
        joined.map(async (p) => {
          seen.set(p.who, await this.robots[p.who].observe());
        }),
      );
      const verdicts = judge(this.world, seen, this.truth);
      this.urgentRule(seen, verdicts);
      for (const p of joined) {
        for (const message of this.robots[p.who].errors.splice(0)) {
          verdicts.fail({ rule: 'stability.crash', area: 'Stability', title: 'The page crashed with an error', detail: `${p.name}'s browser: ${message.slice(0, 200)}`, who: p.who, now: true });
        }
      }
      for (const p of joined) if (!p.left && seen.get(p.who)!.urgent) await this.clearPopups(p.who);
      for (const v of verdicts.violations.filter((v) => v.now)) await this.report(v);
      const waiting = verdicts.violations.filter((v) => !this.broken.has(v.rule));
      if (!waiting.length || Date.now() > until) {
        for (const v of waiting) await this.report(v);
        for (const [area, n] of verdicts.checked) this.count(area, n);
        this.count('Stability');
        return;
      }
      await sleep(600);
    }
  }

  private urgentRule(seen: Map<Who, Observation>, verdicts: Verdicts): void {
    for (const [who, o] of seen) {
      const p = this.world.people.get(who)!;
      if (p.left || !p.online || o.screen !== 'incident') continue;
      for (const m of this.world.messages) {
        if (!m.urgent || !m.sent || m.from === who || !canSee(m, who) || m.acked.has(who) || m.held.has(who)) continue;
        verdicts.check('Alerts');
        if (!o.urgent) verdicts.fail({ rule: 'alerts.missing', area: 'Alerts', title: 'An urgent message did not interrupt its recipient', detail: `“${m.text}” never took over ${p.name}'s screen.`, who });
      }
    }
  }

  // ---- Particular checks ----

  async checkDrone(who: Who, droneId: string): Promise<void> {
    const robot = this.robots[who];
    const name = this.world.people.get(who)!.name;
    await this.clearPopups(who);
    await robot.testId('tab-drones').click();
    await robot.testId(`drone-${droneId}`).click();
    let view = await robot.droneView();
    const until = Date.now() + 9000;
    while (view?.video !== 'live' && Date.now() < until && this.truth.faults.size === 0) {
      await sleep(500);
      view = await robot.droneView();
    }
    if (!view) return;
    this.count('Workflow');
    if (view.id !== droneId) {
      await this.report({ rule: 'workflow.switch', area: 'Workflow', title: 'Choosing a drone shows a different one', detail: `${name} chose ${droneId} and got ${view.id}.`, who });
      return;
    }

    const lost = ['sim-offline', 'socket-drop'].some((k) => Date.now() - (this.truth.faults.get(k) ?? Date.now()) > 6000);
    if (lost) {
      this.count('Freshness');
      if (view.fresh === 'live' || view.facts.some((f) => f.fresh === 'live')) {
        await this.report({ rule: 'freshness.drone', area: 'Freshness', title: 'Drone data that stopped arriving still looks live', detail: `No data has reached the server for over 6 s; ${name} sees ${droneId} marked live.`, who });
      }
    } else if (this.truth.faults.size === 0) {
      const recent = this.truth.recent(droneId, 6000);
      for (const [key, field, slack] of [
        ['battery-percent', 'battery', 3],
        ['global_position-position.height', 'height', 5],
      ] as const) {
        const fact = view.facts.find((f) => f.key === key);
        if (!fact || fact.fresh !== 'live' || !recent.length) continue;
        this.count('Drone data');
        const value = number(fact.value);
        const values = recent.map((r) => r[field]);
        if (value < Math.min(...values) - slack || value > Math.max(...values) + slack) {
          await this.report({
            rule: `telemetry.${field}`,
            area: 'Drone data',
            title: 'A drone reading is wrong but marked live',
            detail: `${name} sees ${droneId} ${field} ${fact.value}; it is really ${Math.round(values.at(-1)!)}.`,
            who,
          });
        }
      }
    }
    await this.checkVideo(who, droneId, view.video);
  }

  private async checkVideo(who: Who, droneId: string, label: string | null): Promise<void> {
    const robot = this.robots[who];
    const name = this.world.people.get(who)!.name;
    const faulty = [...this.truth.faults.keys()].some((k) => k.startsWith('video'));
    if (label !== 'live') {
      if (!faulty && this.truth.faults.size === 0) {
        this.count('Video');
        await this.report({ rule: 'video.not-loading', area: 'Video', title: 'A drone’s video does not load', detail: `${name} waited 9 s for ${droneId}; it says “${label}”.`, who });
      }
      return;
    }
    const picture = () => robot.qa<number[] | null>('picture()');
    const stillLive = async () => (await robot.droneView())?.video === 'live';
    const first = await picture();
    await sleep(1500);
    let second = await picture();
    if (!first || !second || !(await stillLive())) return;
    this.count('Video');
    if (difference(first, second) < 0.02) {
      await sleep(1800);
      const third = await picture();
      if (third && (await stillLive()) && difference(second, third) < 0.02) {
        await this.report({ rule: 'video.frozen', area: 'Video', title: 'A frozen picture is labelled live', detail: `${name}'s view of ${droneId} has not changed for over 3 s and still says live.`, who });
      }
      return;
    }
    if (faulty) return;
    // Whose picture is it really? Ask the tester's own players.
    const compare = async () => {
      const shown = await picture();
      const refs = await Promise.all(config.drones.map((d) => this.hub().evaluate(`window.__qa.reference('${d}')`) as Promise<number[] | null>));
      if (!shown || refs.some((r) => !r)) return null;
      const gaps = refs.map((r) => difference(shown, r!));
      const own = gaps[config.drones.indexOf(droneId)];
      const best = Math.min(...gaps);
      return own > 14 && best < own * 0.55 ? config.drones[gaps.indexOf(best)] : null;
    };
    const match = await compare();
    if (match) {
      await sleep(1200);
      second = await picture();
      if ((await compare()) === match) {
        await this.report({ rule: 'video.wrong-drone', area: 'Video', title: 'The video is from a different drone than the label', detail: `${name} chose ${droneId} but the picture is ${match}'s.`, who });
      }
    }
  }

  async checkCatchUp(who: Who, late: boolean): Promise<void> {
    const robot = this.robots[who];
    const p = this.world.people.get(who)!;
    this.count('Catch-up');
    if (late && !this.briefed.has(who)) {
      await this.report({ rule: 'catchup.not-shown', area: 'Catch-up', title: 'A late joiner is not briefed', detail: `${p.name} joined over a minute in and got no summary.`, who });
    }
    await this.clearPopups(who);
    await robot.testId('tab-incident').click();
    await robot.testId('open-catch-up').click();
    await robot.testId('catch-up-history').locator('li').first().waitFor();
    const text = await robot.testId('catch-up').innerText();
    for (const mark of this.world.marks.filter((m) => m.sent && !m.removed)) {
      if (!text.includes(mark.label)) await this.report({ rule: 'catchup.missing', area: 'Catch-up', title: 'The briefing leaves something out', detail: `“${mark.label}” applies now but is not in ${p.name}'s summary.`, who });
    }
    for (const m of this.world.messages.filter((m) => m.sent)) {
      if (m.urgent && m.to === 'all' && !text.includes(m.text)) await this.report({ rule: 'catchup.missing', area: 'Catch-up', title: 'The briefing leaves something out', detail: `The urgent “${m.text}” is not in ${p.name}'s summary.`, who });
      if (!canSee(m, who) && text.includes(m.text)) await this.report({ rule: 'catchup.private', area: 'Catch-up', title: 'The briefing reveals a private message', detail: `${p.name} can read “${m.text}” in the summary.`, who });
    }
    await robot.testId('catch-up-close').click();
  }

  async checkShutOut(who: Who, rule: string, title: string): Promise<void> {
    await sleep(2500);
    const token = this.robots[who].sessionToken;
    const name = this.world.people.get(who)!.name;
    this.count('Access');
    const read = await fetch(`${config.api}/api/incidents/catchup`, { headers: { authorization: `Bearer ${token}` } });
    const video = (await this.hub().evaluate(`window.__qa.ask('${config.video}/drone-1/whep', ${JSON.stringify(token)})`)) as number;
    if (read.status !== 401 || video < 300) {
      await this.report({ rule, area: 'Access', title, detail: `${name}'s old access still ${read.status !== 401 ? 'reads the incident' : 'opens drone video'}.`, who });
    }
  }

  // ---- Ending, access and the record ----

  private async finish(): Promise<void> {
    await this.hooks.gate();
    const boss = present(this.world).find((p) => p.owner)!;
    await this.clearPopups(boss.who);
    const robot = this.robots[boss.who];
    const tokens = new Map<Who, string>();
    for (const p of present(this.world)) tokens.set(p.who, await this.tokenOf(p.who));
    this.say(`${boss.name} ends the incident`);
    await robot.testId('tab-incident').click();
    await robot.page.getByRole('button', { name: 'End incident' }).click();
    const endedAt = Date.now();

    for (const [who, token] of tokens) {
      this.robots[who].sessionToken = token;
      const name = this.world.people.get(who)!.name;
      this.count('Access');
      await this.robots[who].page
        .getByRole('heading', { name: 'Incident ended' })
        .waitFor({ timeout: config.settleMs })
        .catch(() => this.report({ rule: 'access.end-screen', area: 'Access', title: 'A participant still sees an ended incident', detail: `${name}'s screen did not close.`, who }));
      await this.checkShutOut(who, 'access.after-end', 'Access survives the end of the incident');
    }

    await sleep(Math.max(0, 6000 - (Date.now() - endedAt)));
    const frames = () => this.hub().evaluate(`window.__qa.frames('kept')`) as Promise<number>;
    const before = await frames();
    await sleep(3000);
    this.count('Access');
    if ((await frames()) > before + 5) {
      await this.report({ rule: 'access.video-after-end', area: 'Access', title: 'Video keeps playing after the incident ends', detail: 'A participant’s video session was still receiving frames 9 s after the end.', who: 'fire' });
    }

    // Nothing of the operator's is open to outsiders or participants (FR-1.6).
    const participant = tokens.get('fire') ?? '';
    for (const [path, auth] of [
      ['/api/devices', ''],
      ['/api/devices', participant],
      ['/api/review', participant],
    ]) {
      this.count('Access');
      const res = await fetch(`${config.api}${path}`, { headers: auth ? { authorization: `Bearer ${auth}` } : {} });
      if (res.status !== 401) await this.report({ rule: 'access.operator', area: 'Access', title: 'Operator data is open to outsiders', detail: `${path} answered ${res.status} without the operator key.` });
    }
    await this.checkRecord();
  }

  private async checkRecord(): Promise<void> {
    const page = this.hub();
    await page.goto(`${config.app}/review/${this.incidentId}`);
    await this.enterKey(page);
    await page.getByTestId('integrity').waitFor({ timeout: 20_000 });
    const record = (await page.evaluate(`({
      intact: document.querySelector('[data-testid=integrity]').dataset.ok === 'true',
      entries: [...document.querySelectorAll('[data-testid=timeline-entry]')].map((li) => ({
        category: li.dataset.category,
        text: li.querySelector('button > span').textContent,
      })),
    })`)) as { intact: boolean; entries: Array<{ category: string; text: string }> };
    const fail = (rule: string, title: string, detail: string) => this.report({ rule, area: 'Record', title, detail });
    this.count('Record');
    if (!record.intact) await fail('record.integrity', 'The closed record reports damage', 'The integrity check failed.');

    const { events } = await control<{ events: Array<{ seq: number; at: number }> }>(`/api/review/${this.incidentId}`);
    if (events.some((e, i) => i > 0 && (e.at < events[i - 1].at || e.seq !== events[i - 1].seq + 1))) {
      await fail('record.order', 'The record is out of order', 'Entries are not in the order they happened.');
    }

    const name = (who: Who) => this.world.people.get(who)!.name;
    for (const m of this.world.messages.filter((m) => m.sent)) {
      this.count('Record');
      const found = record.entries.filter((e) => e.category === 'messages' && e.text.includes(`“${m.text}”`));
      if (found.length !== 1) {
        await fail(found.length ? 'record.duplicate' : 'record.missing', found.length ? 'A message is in the record twice' : 'A message is missing from the record', `“${m.text}” from ${name(m.from)} appears ${found.length} times.`);
        continue;
      }
      const expected = m.request ? `${name(m.from)} asked the drone team` : `${name(m.from)} to ${m.to === 'all' ? 'everyone' : name(m.to)}`;
      if (!found[0].text.startsWith(expected)) await fail('record.wrong-person', 'The record names the wrong person', `It reads “${found[0].text}” but ${name(m.from)} sent it.`);
    }
    for (const mark of this.world.marks.filter((m) => m.sent)) {
      for (const h of mark.history) {
        this.count('Record');
        // Who, what was done and which mark; the app's exact wording is its own business.
        const about = record.entries.filter((e) => e.category === 'places' && e.text.includes(`“${h.label}”`) && e.text.includes(` ${h.verb} `));
        if (!about.length) await fail('record.missing-mark', 'A map change is missing from the record', `Nothing says “${h.label}” was ${h.verb}.`);
        else if (!about.some((e) => e.text.startsWith(`${name(h.by)} ${h.verb} `))) await fail('record.wrong-person', 'The record names the wrong person', `It reads “${about[0].text}” but ${name(h.by)} did it.`);
      }
    }
    for (const p of [...this.world.people.values()].filter((p) => p.joined)) {
      this.count('Record');
      const joins = record.entries.filter((e) => e.text.startsWith(`${p.name} joined as `)).length;
      if (joins !== 1) await fail('record.join', 'Who took part is recorded wrongly', `${p.name} is recorded as joining ${joins} times.`);
      if (p.left && !record.entries.some((e) => e.text === `${p.name} left the incident`)) await fail('record.leave', 'Someone leaving is not recorded', `${p.name} left but the record does not say so.`);
    }
  }

  private async tidy(): Promise<void> {
    // Never leave an incident running behind a failed round.
    const boss = present(this.world).find((p) => p.owner);
    if (boss && this.robots[boss.who].page && !this.robots[boss.who].page.isClosed()) {
      const robot = this.robots[boss.who];
      await robot.offline(false).catch(() => undefined);
      const stillRunning = await robot.testId('tab-incident').count().catch(() => 0);
      if (stillRunning) {
        await this.clearPopups(boss.who).catch(() => undefined);
        await robot.testId('tab-incident').click().catch(() => undefined);
        await robot.page.getByRole('button', { name: 'End incident' }).click({ timeout: 3000 }).catch(() => undefined);
        await sleep(800);
      }
    }
    for (const drone of [...config.drones, 'kept']) await this.hub().evaluate(`window.__qa?.stop('${drone}')`).catch(() => undefined);
    await control('/api/control/command', 'POST', { deviceId: config.flyer, type: 'land' }).catch(() => undefined);
    await Promise.all(Object.values(this.robots).map((r) => r.close()));
  }
}

