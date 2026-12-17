import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { DroneView, Observation, Who } from './types.js';
import type { LatLon } from './geo.js';

const INPAGE = fileURLToPath(new URL('./inpage.js', import.meta.url));
export const CLICK_MS = 7000;

/** The useful part of a browser error: what was tried and what was in the way. */
export function reason(error: unknown): string {
  const lines = (error as Error).message.split('\n').map((l) => l.replace(/\u001b\[\d+m/g, '').trim());
  const clues = lines.filter((l) => /waiting for (get|loc)|intercepts pointer|not enabled|not visible|not stable|detached/.test(l));
  return [lines[0], ...new Set(clues)].slice(0, 4).join(' ');
}

export const PHONE = { width: 390, height: 844 };
export const TABLET = { width: 820, height: 1180 };
export const DESK = { width: 1366, height: 860 };

/** One robot user: its own browser session, location, and screen. */
export class Robot {
  page!: Page;
  private context!: BrowserContext;
  errors: string[] = [];
  /** Answers for the next pop-up questions. */
  answers: string[] = [];
  /** Kept after leaving or ending, to check the access is really gone. */
  sessionToken = '';

  constructor(
    readonly who: Who,
    private readonly browser: Browser,
    private readonly viewport: { width: number; height: number },
  ) {}

  async open(geo?: LatLon): Promise<void> {
    this.context = await this.browser.newContext({
      viewport: this.viewport,
      permissions: ['geolocation'],
      geolocation: geo,
    });
    this.context.setDefaultTimeout(CLICK_MS);
    await this.context.addInitScript({ path: INPAGE });
    this.page = await this.context.newPage();
    this.page.on('pageerror', (e) => this.errors.push(e.message));
    this.page.on('dialog', (d) => void (d.type() === 'prompt' ? d.accept(this.answers.shift() ?? '') : d.accept()).catch(() => undefined));
  }

  async close(): Promise<void> {
    await this.context?.close().catch(() => undefined);
    this.errors = [];
  }

  offline(value: boolean): Promise<void> {
    return this.context.setOffline(value);
  }

  moveTo(geo: LatLon): Promise<void> {
    return this.context.setGeolocation(geo);
  }

  testId(id: string) {
    return this.page.getByTestId(id);
  }

  observe(): Promise<Observation> {
    return this.page.evaluate('window.__qa.observe()');
  }

  qa<T>(call: string): Promise<T> {
    return this.page.evaluate(`window.__qa.${call}`);
  }

  droneView(): Promise<DroneView | null> {
    return this.qa('drone()');
  }

  async screenshot(quality = 45): Promise<Buffer | null> {
    if (!this.page || this.page.isClosed()) return null;
    return this.page.screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 4000 }).catch(() => null);
  }
}
