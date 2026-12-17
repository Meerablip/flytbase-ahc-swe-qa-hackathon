// Runs rounds for as long as it is left on: explore, confirm what was found,
// cut it down to the steps that matter, and explore again.
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { Findings, type Finding } from './findings.js';
import { DESK, PHONE, Robot, TABLET } from './robot.js';
import { CAST, Round, sleep, type Evidence, type RoundResult } from './round.js';
import { Shrinker } from './shrink.js';
import { control, Truth } from './truth.js';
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
const SHRINK_TRIES = 4;

export class Runner {
  readonly findings = new Findings();
  readonly screens = new Map<Who, Buffer>();
  readonly evidence = new Map<string, Buffer>();
  readonly log: Array<{ at: number; text: string }> = [];
  readonly areas = new Map<Area, { checks: number; lastAt: number }>(AREAS.map((a) => [a, { checks: 0, lastAt: 0 }]));
  readonly tried = new Map<string, number>();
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
  private roundStarted = 0;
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

  clear(): void {
    this.findings.all.length = 0;
    this.queue = [];
    this.evidence.clear();
    this.completed = 0;
  }

  async start(): Promise<void> {
    this.truth.start();
    void this.photograph();
    let lastWasExplore = false;
    for (;;) {
      try {
        await this.gate();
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
        console.error('[qa]', e);
        this.note(`The tester itself hit a problem and is restarting its browsers: ${(e as Error).message.split('\n')[0]}`);
        await this.closeBrowsers();
        await sleep(3000);
      }
    }
  }

  private async gate(): Promise<void> {
    while (this.paused) {
      this.current = { ...this.current, doing: 'Paused' };
      await sleep(500);
    }
  }

  private note(text: string): void {
    this.log.unshift({ at: Date.now(), text });
    this.log.length = Math.min(this.log.length, 80);
  }

  private async browsersReady(): Promise<void> {
    if (this.robots && this.browsers.every((b) => b.isConnected())) return;
    await this.closeBrowsers();
    const launch = async () => {
      const browser = await chromium.launch({
        channel: config.channel,
        args: ['--allow-loopback-in-peer-connection', '--autoplay-policy=no-user-gesture-required'],
      });
      this.browsers.push(browser);
      return browser;
    };
    // Cutting one browser's network also stalls its other sessions, so whoever
    // gets cut off has a browser of their own.
    const [hub, commander, fire, police] = [await launch(), await launch(), await launch(), await launch()];
    this.hubContext = await hub.newContext({ viewport: DESK });
    await this.hubContext.addInitScript({ path: fileURLToPath(new URL('./inpage.js', import.meta.url)) });
    this.hubPage = await this.hubContext.newPage();
    this.robots = {
      owner: new Robot('owner', hub, DESK),
      commander: new Robot('commander', commander, PHONE),
      fire: new Robot('fire', fire, PHONE),
      police: new Robot('police', police, TABLET),
      medic: new Robot('medic', hub, PHONE),
    };
  }

  private async closeBrowsers(): Promise<void> {
    await Promise.all(this.browsers.map((b) => b.close().catch(() => undefined)));
    this.browsers = [];
    this.robots = undefined;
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
        found: (v, e) => this.found(v, e, onNew),
      },
      { n, tried: this.tried, ...opts },
    );
    const result = await round.run();
    for (const [area, count] of result.checked) {
      const a = this.areas.get(area)!;
      a.checks += count;
      a.lastAt = Date.now();
    }
    return result;
  }

  private found(v: Violation, e: Evidence, onNew?: (f: Finding) => void): void {
    let shot: string | undefined;
    if (e.screenshot) {
      shot = `${e.round}-${v.rule}`;
      this.evidence.set(shot, e.screenshot);
      if (this.evidence.size > 80) this.evidence.delete(this.evidence.keys().next().value!);
    }
    const { finding, fresh } = this.findings.add(v, e, Math.round((Date.now() - this.roundStarted) / 1000), shot);
    this.note(`✗ ${finding.title} — ${v.detail}`);
    if (fresh) onNew?.(finding);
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
      this.findings.roundClean(result.broken, result.checked);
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
    if (again) finding.minimal = this.lastStory(finding.rule) ?? finding.minimal;
    if (job.shrink!.candidate()) this.queue.push(job);
  }

  /** The sentences of the replay that just failed. */
  private lastStory(rule: string): string[] | undefined {
    const since = this.roundStarted;
    const lines = this.log.filter((l) => l.at >= since).reverse();
    const failed = lines.findIndex((l) => l.text.startsWith('✗'));
    if (failed < 0 || !rule) return undefined;
    return lines.slice(0, failed).map((l) => l.text).filter((t) => !t.startsWith('—') && !t.startsWith('✗'));
  }

  async landDrone(): Promise<void> {
    await control('/api/control/command', 'POST', { deviceId: config.flyer, type: 'land' }).catch(() => undefined);
  }
}
