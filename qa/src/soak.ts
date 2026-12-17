// Long running: one incident left open beside the rounds, watched for things that
// only go wrong with time.
import type { Browser } from 'playwright-core';
import { config } from './config.js';
import { DESK, Robot } from './robot.js';
import type { Truth } from './truth.js';
import { sleep } from './util.js';
import type { Violation } from './types.js';

const EVERY_MS = 8000;
const WARM_UP_MS = 15_000;
const RESTART_AFTER_MS = 30 * 60_000;
const GROWN_NODES = 400;
const GROWN_HEAP = 60 * 1024 * 1024;

export interface SoakStats {
  minutes: number;
  nodes: number;
  heapMB: number;
  grownNodes: number;
}

interface Sample {
  nodes: number;
  heap: number;
  clock: string;
  frames: number;
  videoLive: boolean;
  connected: boolean;
}

export class Soak {
  stats: SoakStats | null = null;
  private robot?: Robot;
  private stopped = false;
  private reload = false;

  constructor(
    private readonly browser: Browser,
    private readonly truth: Truth,
    private readonly checked: () => void,
    private readonly found: (v: Violation, screenshot: Buffer | null, steps: string[]) => void,
  ) {}

  /** Look again from a fresh page, for example after the app has changed. */
  restart(): void {
    this.reload = true;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.end();
  }

  private async end(): Promise<void> {
    const robot = this.robot;
    this.robot = undefined;
    if (!robot) return;
    await robot.testId('tab-incident').click({ timeout: 2000 }).catch(() => undefined);
    await robot.page.getByRole('button', { name: 'End incident' }).click({ timeout: 2000 }).catch(() => undefined);
    await sleep(500);
    await robot.close();
  }

  private async open(): Promise<Robot> {
    const robot = new Robot('owner', this.browser, DESK);
    await robot.open();
    this.robot = robot;
    await robot.page.goto(config.app);
    const key = robot.page.locator('input[type=password]');
    await key.or(robot.testId('start-incident')).first().waitFor({ timeout: 25_000 });
    if (await key.count()) {
      await key.fill(config.operatorKey);
      await robot.page.locator('form button').click();
    }
    robot.answers = ['QA long-running watch', 'Watcher'];
    await robot.testId('start-incident').click();
    await robot.testId('incident-map').waitFor({ timeout: 25_000 });
    await robot.testId('tab-incident').click();
    const box = robot.testId('include-drone-1');
    await box.waitFor();
    if (!(await box.isChecked())) await box.click();
    await robot.testId('tab-drones').click();
    return robot;
  }

  private async sample(robot: Robot): Promise<Sample> {
    const session = await robot.page.context().newCDPSession(robot.page);
    // Measure what is really held on to, not what is waiting to be swept up.
    await session.send('HeapProfiler.collectGarbage');
    await session.send('Performance.enable');
    const { metrics } = await session.send('Performance.getMetrics');
    await session.detach();
    const seen = await robot.page.evaluate(() => {
      const video = document.querySelector<HTMLVideoElement>('[data-testid=video-player]');
      return {
        nodes: document.getElementsByTagName('*').length,
        clock: document.querySelector('[data-testid=incident-timer]')?.textContent ?? '',
        frames: video?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
        videoLive: document.querySelector('[data-testid=video-freshness]')?.getAttribute('data-freshness') === 'live',
        connected: document.querySelector('[data-testid=incident-link]')?.textContent === 'connected',
      };
    });
    return { ...seen, heap: metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0 };
  }

  async run(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.watch();
      } catch (e) {
        if (this.stopped) return;
        console.warn('[qa] long-running watch restarting:', (e as Error).message.split('\n')[0]);
        await this.end();
        await sleep(5000);
      }
    }
  }

  private async watch(): Promise<void> {
    const robot = this.robot ?? (await this.open());
    const started = Date.now();
    let base: Sample | undefined;
    let last: Sample | undefined;
    const streak = new Map<string, number>();

    while (!this.stopped && Date.now() - started < RESTART_AFTER_MS) {
      await sleep(EVERY_MS);
      if (this.stopped) return;
      if (this.reload) {
        this.reload = false;
        await robot.page.reload();
        await robot.testId('incident-map').waitFor({ timeout: 25_000 });
        base = last = undefined;
        streak.clear();
        continue;
      }
      const now = await this.sample(robot);
      const age = Date.now() - started;
      if (age < WARM_UP_MS) continue;
      base ??= now;
      this.stats = { minutes: Math.floor(age / 60_000), nodes: now.nodes, heapMB: Math.round(now.heap / 1024 / 1024), grownNodes: now.nodes - base.nodes };
      this.checked();
      const calm = this.truth.faults.size === 0;
      const problems: Array<[string, boolean, string, string]> = [
        ['longrun.nodes', now.nodes - base.nodes > GROWN_NODES, 'A screen left open keeps growing', `An untouched incident screen grew from ${base.nodes} to ${now.nodes} elements.`],
        ['longrun.memory', now.heap - base.heap > GROWN_HEAP, 'A screen left open uses more and more memory', `Memory grew from ${Math.round(base.heap / 1024 / 1024)} MB to ${Math.round(now.heap / 1024 / 1024)} MB with nothing happening.`],
        ['longrun.clock', !!last && now.clock === last.clock, 'The screen stops updating', `The incident clock has stood at ${now.clock}.`],
        ['longrun.video', calm && !!last && now.videoLive && last.videoLive && now.frames === last.frames, 'A frozen picture is labelled live', 'No new frame for several seconds, and the video still says live.'],
        ['longrun.link', calm && !now.connected, 'A screen left open loses its connection', 'The top bar does not say connected.'],
      ];
      for (const [rule, wrong, title, detail] of problems) {
        const times = wrong ? (streak.get(rule) ?? 0) + 1 : 0;
        streak.set(rule, times);
        // Twice running, so a passing hiccup is not reported.
        if (times !== 2) continue;
        this.found({ rule, area: 'Long running', title, detail }, await robot.screenshot(60), ['An incident is opened and left alone', `It is watched for ${Math.round(age / 1000)} s`]);
        this.reload = true;
      }
      last = now;
    }
    await this.end();
  }
}
