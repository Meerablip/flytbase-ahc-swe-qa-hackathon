import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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

/** An accessibility checker, loaded into a page only when that page is audited. */
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

const UA_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const UA_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/** Not just a narrow window: touch, screen density and what the device says it is. */
export interface Device {
  viewport: { width: number; height: number };
  isMobile?: boolean;
  hasTouch?: boolean;
  deviceScaleFactor?: number;
  userAgent?: string;
}

export const PHONE: Device = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_PHONE };
export const IPHONE: Device = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IPHONE };
export const TABLET: Device = { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1.5, userAgent: UA_TABLET };
export const DESK: Device = { viewport: { width: 1366, height: 860 } };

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
    private readonly device: Device,
  ) {}

  get touch(): boolean {
    return this.device.hasTouch === true;
  }

  async axe(): Promise<Array<{ id: string; help: string; count: number; example: string }>> {
    if (!(await this.page.evaluate('!!window.axe'))) await this.page.addScriptTag({ content: AXE });
    return this.page.evaluate(`window.axe
      .run({ exclude: [['.leaflet-control-container'], ['.leaflet-tile-pane']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })
      .then((r) => r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, help: v.help, count: v.nodes.length, example: v.nodes[0].target.join(' ') })))`);
  }

  async open(geo?: LatLon): Promise<void> {
    this.context = await this.browser.newContext({
      ...this.device,
      // WebKit has no switches for these two, and the robots on it use neither.
      permissions: this.browser.browserType().name() === 'chromium' ? ['geolocation', 'camera', 'microphone'] : ['geolocation'],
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
