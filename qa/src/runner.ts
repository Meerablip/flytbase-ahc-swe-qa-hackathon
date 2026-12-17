// Runs rounds for as long as it is left on: explore, confirm what was found,
// cut it down to the steps that matter, and explore again. Beside them, one
// incident is left open and watched.
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { Findings, type Finding } from './findings.js';
import { DESK, IPHONE, PHONE, Robot, TABLET } from './robot.js';
import { CAST, Round, type Evidence, type RoundResult } from './round.js';
import { Shrinker } from './shrink.js';
import { Soak, type SoakStats } from './soak.js';
import { control, Truth } from './truth.js';
import { sleep, Stopped } from './util.js';
import { AREAS, type Area, type Step, type Violation, type Who } from './types.js';

interface Job {
  kind: 'confirm' | 'shorten';
  finding: Finding;
  plan: Step[];
  seed: number;
  deep: boolean;
  shrink?: Shrinker<Step>;
}

const WHOS = Object.keys(CAST) as Who[];
const SHRINK_TRIES = 3;

export class Runner {
  readonly findings = new Findings();
  readonly screens = new Map<Who, Buffer>();
  readonly evidence = new Map<string, Buffer>();
  readonly log: Array<{ at: number; text: string }> = [];
  readonly areas = new Map<Area, { checks: number; lastAt: number }>(AREAS.map((a) => [a, { checks: 0, lastAt: 0 }]));
  readonly tried = new Map<string, number>();
  readonly metrics = { delivery: [] as number[], join: [] as number[] };
  readonly startedAt = Date.now();
  paused = false;
  /** Every other round also breaks the network and video, for everyone. */
  deep = false;
  private deepOnce = false;
  rounds = 0;
  completed = 0;
  current: { n: number; kind: string; doing: string } = { n: 0, kind: 'starting', doing: 'Opening the robots’ browsers' };
  private queue: Job[] = [];
  private browsers: Browser[] = [];
  private hubContext?: BrowserContext;
  private hubPage?: Page;
  private robots?: Record<Who, Robot>;
  private soak?: Soak;
  private soakStatsKept: SoakStats | null = null;
  /** What the long-running watch looked at and found since the last full round. */
  private soakChecks = 0;
  private readonly soakBroken = new Set<string>();
  private roundStarted = 0;
  private abandon = false;
  readonly truth = new Truth();

  status(): 'unreachable' | 'broken' | 'suspected' | 'healthy' | 'checking' {
    if (!this.truth.reachable) return 'unreachable';
    const open = this.findings.open();
    if (open.some((f) => f.status === 'confirmed')) return 'broken';
    if (open.length) return 'suspected';
    return this.completed > 0 ? 'healthy' : 'checking';
  }

  checkDeeply(): void {
    this.deepOnce = true;
  }

  /** Stops the robots and closes their browsers, which frees the memory. */
  pause(): void {
    this.paused = true;
  }

  /** Drop the round in progress and start a fresh one. */
  restart(): void {
    this.abandon = true;
    this.soak?.restart();
  }

  soakStats(): SoakStats | null {
    return this.soak?.stats ?? this.soakStatsKept;
  }

  clear(): void {
    this.findings.all.length = 0;
    this.queue = [];
    this.evidence.clear();
    this.completed = 0;
    this.metrics.delivery.length = 0;
    this.metrics.join.length = 0;
  }

  async start(): Promise<void> {
    this.truth.start();
    void this.photograph();
    let lastWasExplore = false;
    for (;;) {
      try {
        if (this.paused) {
          await this.closeBrowsers();
          this.current = { ...this.current, doing: 'Paused: the robots’ browsers are closed' };
          await sleep(500);
          continue;
        }
        this.abandon = false;
        await this.truth.poll();
        if (!this.truth.reachable) {
          this.current = { n: this.rounds, kind: 'waiting', doing: 'The app is not answering' };
          await sleep(3000);
          continue;
        }
        await this.browsersReady();
        // Confirming takes turns with exploring, so neither starves the other.
        const job: Job | undefined = lastWasExplore ? this.queue.shift() : undefined;
        if (job) await this.replay(job);
        else await this.explore();
        lastWasExplore = !job;
      } catch (e) {
        if (e instanceof Stopped) continue;
        console.error('[qa]', e);
        this.note(`The tester itself hit a problem and is restarting its browsers: ${(e as Error).message.split('\n')[0]}`);
        await this.closeBrowsers();
        await sleep(3000);
      }
    }
  }

  private async gate(): Promise<void> {
    if (this.paused || this.abandon) throw new Stopped();
  }

  private note(text: string): void {
    this.log.unshift({ at: Date.now(), text });
    this.log.length = Math.min(this.log.length, 120);
  }

  private async browsersReady(): Promise<void> {
    if (this.robots && this.browsers.every((b) => b.isConnected())) return;
    await this.closeBrowsers();
    const launch = async () => {
      const browser = await chromium.launch({
        channel: config.channel,
        args: ['--allow-loopback-in-peer-connection', '--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
      });
      this.browsers.push(browser);
      return browser;
    };
    // Cutting one browser's network also stalls its other sessions, so whoever
    // gets cut off has a browser of their own.
    const [hub, commander, fire, police] = [await launch(), await launch(), await launch(), await launch()];
    // The late joiner is on the engine iPhones use, where this machine has it.
    const safari = await webkit.launch().then(
      (b) => (this.browsers.push(b), b),
      () => hub,
    );
    this.hubContext = await hub.newContext(DESK);
    await this.hubContext.addInitScript({ path: fileURLToPath(new URL('./inpage.js', import.meta.url)) });
    this.hubPage = await this.hubContext.newPage();
    this.robots = {
      owner: new Robot('owner', hub, DESK),
      commander: new Robot('commander', commander, PHONE),
      fire: new Robot('fire', fire, PHONE),
      police: new Robot('police', police, TABLET),
      medic: new Robot('medic', safari, IPHONE),
    };
    const soak = new Soak(
      hub,
      this.truth,
      () => {
        this.soakChecks += 1;
        this.tally('Long running', 1);
      },
      (v, shot, steps) => {
        this.soakBroken.add(v.rule);
        const { finding } = this.record(v, { steps, screenshot: shot, round: this.rounds }, 0);
        // Seen on consecutive looks already.
        this.findings.confirm(finding);
      },
    );
    this.soak = soak;
    void soak.run();
  }

  private async closeBrowsers(): Promise<void> {
    this.soakStatsKept = this.soak?.stats ?? this.soakStatsKept;
    await this.soak?.stop().catch(() => undefined);
    this.soak = undefined;
    await Promise.all(this.browsers.map((b) => b.close().catch(() => undefined)));
    this.browsers = [];
    this.robots = undefined;
    this.screens.clear();
  }

  /** Keep a recent picture of every robot's screen for the dashboard. */
  private async photograph(): Promise<void> {
    for (;;) {
      for (const who of WHOS) {
        const shot = await this.robots?.[who].screenshot(35);
        if (shot) this.screens.set(who, shot);
        else this.screens.delete(who);
      }
      await sleep(2000);
    }
  }

  private tally(area: Area, count: number): void {
    const a = this.areas.get(area)!;
    a.checks += count;
    a.lastAt = Date.now();
  }

  private async round(kind: string, opts: { seed: number; deep: boolean; plan?: Step[]; stopOn?: string }, onNew?: (f: Finding) => void): Promise<RoundResult> {
    const n = ++this.rounds;
    this.roundStarted = Date.now();
    this.current = { n, kind, doing: 'Setting up' };
    this.note(`— Round ${n}: ${kind}${opts.deep ? ' (deep check)' : ''} —`);
    await this.hubPage!.goto(`http://localhost:${config.port}/blank`);
    const round = new Round(
      this.robots!,
      () => this.hubPage!,
      this.truth,
      {
        gate: () => this.gate(),
        log: (text) => {
          this.current = { n, kind, doing: text };
          this.note(text);
        },
        metric: (name, ms) => {
          this.metrics[name].push(ms);
          if (this.metrics[name].length > 200) this.metrics[name].shift();
        },
        found: (v, e) => {
          const { finding, fresh } = this.record(v, e, Math.round((Date.now() - this.roundStarted) / 1000));
          if (fresh) onNew?.(finding);
        },
      },
      { n, tried: this.tried, ...opts },
    );
    const result = await round.run();
    for (const [area, count] of result.checked) this.tally(area, count);
    return result;
  }

  private record(v: Violation, e: Evidence, after: number): { finding: Finding; fresh: boolean } {
    let shot: string | undefined;
    if (e.screenshot) {
      shot = `${e.round}-${v.rule}`;
      this.evidence.set(shot, e.screenshot);
      if (this.evidence.size > 80) this.evidence.delete(this.evidence.keys().next().value!);
    }
    const added = this.findings.add(v, e, after, shot);
    this.note(`✗ ${added.finding.title} — ${v.detail}`);
    return added;
  }

  private async explore(): Promise<void> {
    const seed = Math.floor(Math.random() * 1e9);
    const deep = this.deepOnce || (this.deep && this.rounds % 2 === 0);
    this.deepOnce = false;
    const fresh: Finding[] = [];
    const result = await this.round('exploring', { seed, deep }, (f) => fresh.push(f));
    for (const finding of fresh) this.queue.push({ kind: 'confirm', finding, plan: result.steps, seed, deep });
    if (result.completed) {
      this.completed += 1;
      const checked = new Map(result.checked);
      if (this.soakChecks) checked.set('Long running', this.soakChecks);
      this.findings.roundClean(new Set([...result.broken, ...this.soakBroken]), checked);
      this.soakChecks = 0;
      this.soakBroken.clear();
    }
  }

  private async replay(job: Job): Promise<void> {
    const { finding } = job;
    if (finding.status === 'resolved') return;
    const plan = job.kind === 'shorten' ? job.shrink!.candidate() : job.plan;
    if (!plan) return;
    const kind = job.kind === 'confirm' ? `confirming “${finding.title}”` : `finding the fewest steps for “${finding.title}”`;
    const result = await this.round(kind, { seed: job.seed, deep: job.deep, plan, stopOn: finding.rule });
    const again = result.broken.has(finding.rule);

    if (job.kind === 'confirm') {
      if (again) {
        finding.status = 'confirmed';
        finding.minimal = finding.steps;
        this.queue.push({ ...job, kind: 'shorten', shrink: new Shrinker(result.steps, SHRINK_TRIES) });
      } else if (finding.status === 'suspected') {
        finding.status = 'intermittent';
        this.note(`The replay did not show “${finding.title}” again; marked intermittent`);
      }
      return;
    }
    job.shrink!.result(again, plan);
    if (again) finding.minimal = this.lastStory() ?? finding.minimal;
    if (job.shrink!.candidate()) this.queue.push(job);
  }

  /** The sentences of the replay that just failed. */
  private lastStory(): string[] | undefined {
    const lines = this.log.filter((l) => l.at >= this.roundStarted).reverse();
    const failed = lines.findIndex((l) => l.text.startsWith('✗'));
    if (failed < 0) return undefined;
    return lines.slice(0, failed).map((l) => l.text).filter((t) => !t.startsWith('—') && !t.startsWith('✗'));
  }

  async landDrone(): Promise<void> {
    await control('/api/control/command', 'POST', { deviceId: config.flyer, type: 'land' }).catch(() => undefined);
  }
}
