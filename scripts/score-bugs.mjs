// Scores the testing system: switches on one bug at a time, as a person would
// with the Bugs buttons, and notes whether the tester reports it and how soon.
// The tester is never told which bug is on. Writes docs/scorecard.md.
//
//   node scripts/score-bugs.mjs            every bug
//   node scripts/score-bugs.mjs hidden-ack just these
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP = 'http://localhost:4000';
const QA = 'http://localhost:4200';
const KEY = process.env.OPERATOR_KEY ?? 'flytbase-ops';
const LIMIT_MS = Number(process.env.LIMIT_MINUTES ?? 6) * 60_000;
const OUT = fileURLToPath(new URL('../docs/scorecard.md', import.meta.url));

/** What a report of each bug looks like, so a lucky unrelated finding does not count. */
const EXPECTED = {
  'double-join': ['people.duplicate'],
  'duplicate-resend': ['messages.duplicate'],
  'position-stuck': ['map.person-wrong'],
  'video-stuck': ['video.wrong-drone'],
  'frozen-live': ['video.frozen', 'longrun.video'],
  'ended-video': ['access.video-after-end'],
  'lost-area': ['map.area'],
  'record-author': ['record.wrong-person'],
  'hidden-ack': ['layout.ack'],
  'slow-delivery': ['performance.delivery'],
  'memory-leak': ['longrun.nodes', 'longrun.memory'],
  'faint-text': ['a11y.color-contrast'],
  'tiny-buttons': ['usability.targets'],
  'silent-voice': ['voice.silent'],
  'camera-stays-on': ['camera.stays-on'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(url, method = 'GET', body) {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-operator-key': KEY }, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${url} answered ${res.status}`);
  return res.json();
}
const tester = (action) => call(`${QA}/control`, 'POST', { action });
const state = () => call(`${QA}/state`);

async function fresh() {
  await call(`${APP}/api/bugs`, 'DELETE');
  await sleep(3000);
  await tester('restart');
  await sleep(2000);
  await tester('clear');
}

const { bugs } = await call(`${APP}/api/bugs`);
const wanted = process.argv.slice(2);
// Bugs with no expected rule were written without sight of the tester: they are judged by hand.
const chosen = bugs.filter((b) => EXPECTED[b.id] && (!wanted.length || wanted.includes(b.id)));
const results = [];

const rowOf = (r) => `| ${r.title} | ${r.category} (L${r.level}) | ${r.caught ? 'Caught' : '**Missed**'} | ${r.caught ? `${r.seconds} s` : '—'} | ${r.rules.join(', ') || 'nothing'} |`;

/** Rows already in the scorecard, so scoring a few bugs again keeps the others. */
const earlier = new Map(
  (existsSync(OUT) ? readFileSync(OUT, 'utf8') : '')
    .split(/\r?\n/)
    .filter((line) => /\| (Caught|\*\*Missed\*\*) \|/.test(line))
    .map((line) => [line.split(' | ')[0].slice(2), line]),
);

function save() {
  const merged = bugs
    .map((b) => (results.find((r) => r.id === b.id) ? rowOf(results.find((r) => r.id === b.id)) : earlier.get(b.title)))
    .filter(Boolean);
  const caught = merged.filter((line) => line.includes('| Caught |'));
  const rows = merged.join('\n');
  // The hand-written section about unseen bugs is kept as it is.
  const before = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  const unseen = before.includes('## Unseen bugs') ? `\n${before.slice(before.indexOf('## Unseen bugs'))}` : '';
  mkdirSync(fileURLToPath(new URL('../docs', import.meta.url)), { recursive: true });
  writeFileSync(
    OUT,
    `# Scorecard: what the testing system catches

One bug switched on at a time. Run on ${new Date().toLocaleString()} with \`node scripts/score-bugs.mjs\`. A bug counts as caught only if the matching rule fired within ${LIMIT_MS / 60_000} minutes.

**Caught ${caught.length} of ${merged.length}.**

| Bug | Category | Result | Time to report | What the tester reported |
|---|---|---|---|---|
${rows}

These bugs were written by the same author as the tester, so this shows the checks work, not that unknown bugs would be found.
${unseen}`,
  );
}

try {
  for (const b of chosen) {
    await fresh();
    await call(`${APP}/api/bugs/${b.id}`, 'POST', { on: true });
    await sleep(2500);
    // Whatever round is running began without the bug: start again with it on.
    await tester('restart');
    const since = Date.now();
    let rules = [];
    let hit;
    while (!hit && Date.now() - since < LIMIT_MS) {
      await sleep(4000);
      const { findings } = await state();
      rules = [...new Set(findings.map((f) => f.rule))];
      hit = findings.find((f) => EXPECTED[b.id]?.includes(f.rule));
    }
    const result = { ...b, caught: Boolean(hit), seconds: hit ? Math.round((hit.firstSeen - since) / 1000) : null, rules };
    results.push(result);
    save();
    console.log(`${result.caught ? 'CAUGHT' : 'MISSED'} ${b.id} ${result.seconds ?? ''} [${rules.join(', ')}]`);
  }
} finally {
  await fresh();
}
console.log(`caught ${results.filter((r) => r.caught).length} of ${results.length}`);
