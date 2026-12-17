// Checks that go beyond "is the screen right": how fast, whether it can be used
// by keyboard or a thumb, and whether voice and camera really carry anything.
import { compose, newMessage, person, tab, type Action } from './actions.js';
import { sleep } from './util.js';
import type { Who } from './types.js';

/** Requirement-level limits, not anything read from the product. */
export const LIMITS = { deliveryMs: 3000, joinMs: 8000, cameraGoneMs: 9000 };

/** A message timed from the tap on Send to the moment it shows on someone else's screen. */
export const speed: Action = {
  type: 'speed',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const from = person(stage.world, s.who);
    const to = person(stage.world, s.args.receiver as Who);
    if (!from?.online || !to?.online) return false;
    const text = s.args.text as string;
    const receiver = stage.robot(to.who);
    await stage.clearPopups(to.who);
    await tab(receiver, 'messages');
    let sentAt = 0;
    await compose(stage, s.who, { text, to: 'all', urgent: false, onSend: () => (sentAt = Date.now()) });
    stage.world.messages.push(newMessage(s.who, text, { sent: true }));
    const arrived = await receiver
      .testId('post-text')
      .getByText(text)
      .first()
      .waitFor({ timeout: 9000 })
      .then(() => true, () => false);
    const took = Date.now() - sentAt;
    stage.count('Performance');
    if (arrived) stage.metric('delivery', took);
    if (arrived && took > LIMITS.deliveryMs) {
      await stage.note({ rule: 'performance.delivery', area: 'Performance', title: 'Messages arrive too slowly', detail: `A message took ${(took / 1000).toFixed(1)} s to reach ${to.name}; the limit is ${LIMITS.deliveryMs / 1000} s.`, who: to.who });
    }
    return true;
  },
  describe: (world, s) => `${world.people.get(s.who)!.name} sends a message while the clock runs: “${s.args.text}”`,
};

/** Record a voice note, then listen to it on someone else's device. */
export const voice: Action = {
  type: 'voice',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const from = person(stage.world, s.who);
    const to = person(stage.world, s.args.receiver as Who);
    if (!from?.online || !to?.online) return false;
    const text = s.args.text as string;
    const robot = stage.robot(s.who);
    await tab(robot, 'messages');
    await robot.testId('compose-type').selectOption('');
    await robot.testId('compose-to').selectOption('all');
    await robot.testId('compose-urgent').setChecked(false);
    await robot.testId('compose-voice').click();
    await sleep(2500);
    await robot.testId('compose-voice').click();
    await robot.testId('compose-attachments').locator('audio').waitFor();
    await robot.testId('compose-text').fill(text);
    await robot.testId('compose-send').click();
    stage.world.messages.push(newMessage(s.who, text, { sent: true }));

    const listener = stage.robot(to.who);
    await stage.clearPopups(to.who);
    await tab(listener, 'messages');
    const audio = listener.testId('post').filter({ hasText: text }).locator('audio');
    stage.count('Voice and camera');
    const src = await audio.first().getAttribute('src', { timeout: 9000 }).catch(() => null);
    const heard = src ? await listener.qa<{ seconds: number; peak: number }>(`audio(${JSON.stringify(src)})`) : null;
    if (!heard || heard.seconds < 1 || heard.peak < 0.005) {
      await stage.note({ rule: 'voice.silent', area: 'Voice and camera', title: 'A voice note arrives with nothing to hear', detail: `${from.name} spoke for 2.5 s; ${to.name} ${heard ? `gets ${heard.seconds.toFixed(1)} s of sound` : 'gets no recording'}.`, who: to.who });
    }
    return true;
  },
  describe: (world, s) => `${world.people.get(s.who)!.name} records a voice note: “${s.args.text}”`,
};

/** Share the phone camera, watch it from another screen, stop, and make sure it really stops. */
export const camera: Action = {
  type: 'camera',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const from = person(stage.world, s.who);
    const to = person(stage.world, s.args.receiver as Who);
    if (!from?.online || !to?.online) return false;
    const robot = stage.robot(s.who);
    const viewer = stage.robot(to.who);
    await tab(robot, 'messages');
    await robot.testId('go-live').click();
    await robot.testId('go-live').filter({ hasText: 'Stop my live video' }).waitFor({ timeout: 12_000 });
    await stage.clearPopups(to.who);
    await tab(viewer, 'messages');
    const feed = viewer.testId('camera-feed').filter({ hasText: from.name });
    stage.count('Voice and camera');
    const seen = await feed
      .locator('[data-testid="video-freshness"][data-freshness="live"]')
      .waitFor({ timeout: 14_000 })
      .then(() => true, () => false);
    if (!seen) {
      await stage.note({ rule: 'camera.not-seen', area: 'Voice and camera', title: 'A shared camera cannot be watched', detail: `${from.name} is sharing; ${to.name} does not get a live picture.`, who: to.who });
    }
    await robot.testId('go-live').click();
    stage.count('Access');
    const gone = await feed.waitFor({ state: 'detached', timeout: LIMITS.cameraGoneMs }).then(() => true, () => false);
    if (!gone) {
      await stage.note({ rule: 'camera.stays-on', area: 'Access', title: 'A stopped camera is still being watched', detail: `${from.name} pressed Stop ${LIMITS.cameraGoneMs / 1000} s ago and ${to.name} can still see them.`, who: to.who });
    }
    return true;
  },
  describe: (world, s) => `${world.people.get(s.who)!.name} shares their camera, then stops`,
};

/** Write and send a message without ever touching the mouse. */
export const keyboard: Action = {
  type: 'keyboard',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const me = person(stage.world, s.who);
    if (!me?.online) return false;
    const robot = stage.robot(s.who);
    const { page } = robot;
    await tab(robot, 'messages');
    await robot.testId('compose-type').selectOption('');
    await robot.testId('compose-to').selectOption('all');
    await robot.testId('compose-urgent').setChecked(false);
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');
    const reach = async (target: string) => {
      for (let i = 0; i < 150; i++) {
        if ((await focused()) === target) return true;
        await page.keyboard.press('Tab');
      }
      return false;
    };
    const text = s.args.text as string;
    stage.count('Accessibility');
    const fail = (what: string) =>
      stage.note({ rule: 'a11y.keyboard', area: 'Accessibility', title: 'It cannot be done by keyboard', detail: `${me.name} could not ${what} using only the keyboard.`, who: me.who });
    if (!(await reach('compose-text'))) {
      await fail('get to the message box');
      return true;
    }
    await page.keyboard.type(text);
    if (!(await reach('compose-send'))) {
      await fail('get to the Send button');
      return true;
    }
    await page.keyboard.press('Enter');
    stage.world.messages.push(newMessage(s.who, text, { sent: true }));
    const shown = await robot.testId('post-text').getByText(text).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
    if (!shown) await fail('send the message');
    return true;
  },
  describe: (world, s) => `${world.people.get(s.who)!.name} writes a message using only the keyboard: “${s.args.text}”`,
};

/** Every tab, checked for accessibility faults and for buttons too small for a thumb. */
export const audit: Action = {
  type: 'audit',
  weight: 0,
  propose: () => null,
  async run(stage, s) {
    const me = person(stage.world, s.who);
    if (!me?.online) return false;
    const robot = stage.robot(s.who);
    const violations = new Map<string, { help: string; count: number; example: string; tab: string }>();
    const small = new Set<string>();
    const faint = new Set<string>();
    for (const name of ['drones', 'messages', 'places', 'people', 'incident']) {
      await stage.clearPopups(s.who);
      await tab(robot, name);
      await sleep(250);
      for (const v of await robot.axe()) if (!violations.has(v.id)) violations.set(v.id, { ...v, tab: name });
      for (const t of await robot.qa<string[]>('smallTargets()')) small.add(t);
      for (const t of await robot.qa<string[]>('faintButtons()')) faint.add(t);
      stage.count('Accessibility');
      if (robot.touch) stage.count('Usability');
    }
    for (const [id, v] of violations) {
      await stage.note({ rule: `a11y.${id}`, area: 'Accessibility', title: v.help, detail: `${v.count} element(s) on ${me.name}'s ${v.tab} tab, for example ${v.example}.`, who: me.who });
    }
    // The library's own report of the same thing wins, if it made one.
    if (faint.size && !violations.has('color-contrast')) {
      await stage.note({ rule: 'a11y.color-contrast', area: 'Accessibility', title: 'Button text is too faint to read', detail: `Low contrast on ${me.name}'s screen: ${[...faint].slice(0, 6).join(', ')}.`, who: me.who });
    }
    if (robot.touch && small.size) {
      await stage.note({ rule: 'usability.targets', area: 'Usability', title: 'Buttons are too small to tap', detail: `Under 24 px on ${me.name}'s screen: ${[...small].slice(0, 6).join(', ')}.`, who: me.who });
    }
    return true;
  },
  describe: (world, s) => `${world.people.get(s.who)!.name}'s screens are checked for accessibility and button size`,
};

export const CHECK_ACTIONS = [speed, voice, camera, keyboard, audit];
