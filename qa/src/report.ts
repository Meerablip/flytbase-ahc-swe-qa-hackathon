// The report: one self-contained page that can be saved, printed or sent on.
import type { Runner } from './runner.js';

/** Which requirements each area of checking stands for. */
export const COVERS: Record<string, string> = {
  People: 'FR-1.4 roster and connection status',
  Messages: 'FR-4.1, FR-4.2 delivery, once, to the right people; §6.5 requests; §8.4 private stays private',
  Map: 'FR-2.2, 2.3, 2.4, 4.3 the right things in the right places',
  'Drone data': 'FR-3.2 readings match the drone',
  Video: 'FR-2.3 the right drone, moving picture; §8.1',
  Freshness: '§8.1 old information never looks live',
  Alerts: '§6.4 urgent messages cannot be missed',
  Access: 'FR-1.5, 1.6, §8.4 ended, left and outsider access is cut',
  Record: 'FR-5.2, 5.3, §8.5 complete, ordered, correctly attributed',
  'Catch-up': 'FR-5.1 late joiners',
  Layout: '§8.2 phone, tablet and desktop screens',
  Workflow: '§6 journeys can be finished; §8.3 recovery',
  Stability: 'No page errors',
  'Voice and camera': 'FR-4.1 voice notes and live phone video',
  Performance: 'Messages within 3 s, joining within 8 s',
  'Long running': 'A screen left open neither grows nor stops',
  Accessibility: 'WCAG A and AA faults, and use by keyboard alone',
  Usability: 'Buttons big enough for a thumb (24 px)',
};

export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/** The numbers behind performance and long running, in words. */
export function measured(runner: Runner): string {
  const parts: string[] = [];
  const { delivery, join } = runner.metrics;
  if (delivery.length) parts.push(`Messages arrive in ${(median(delivery) / 1000).toFixed(1)} s (middle of ${delivery.length})`);
  if (join.length) parts.push(`joining takes ${(median(join) / 1000).toFixed(1)} s`);
  const soak = runner.soakStats();
  if (soak) parts.push(`a screen left open ${soak.minutes} min has ${soak.nodes} elements (${soak.grownNodes >= 0 ? '+' : ''}${soak.grownNodes}) and uses ${soak.heapMB} MB`);
  return parts.join(' · ') || 'Not measured yet';
}

export function report(runner: Runner): string {
  const open = runner.findings.open();
  const verdict = { unreachable: 'The app could not be reached', broken: 'Broken', suspected: 'Possible problem', healthy: 'Healthy', checking: 'Not yet checked' }[runner.status()];
  const rows = [...runner.areas]
    .map(([area, a]) => {
      const bad = open.filter((f) => f.area === area).length;
      const result = bad ? `${bad} problem${bad > 1 ? 's' : ''}` : a.checks ? 'Passed' : 'Not tested';
      return `<tr><td>${area}</td><td>${escape(COVERS[area])}</td><td>${a.checks}</td><td class="${bad ? 'bad' : a.checks ? 'good' : 'none'}">${result}</td></tr>`;
    })
    .join('');
  const findings = runner.findings.all
    .map((f) => {
      const picture = f.evidence && runner.evidence.get(f.evidence);
      const steps = (f.minimal ?? f.steps).map((s) => `<li>${escape(s)}</li>`).join('');
      return `<section><h3>${f.id}. ${escape(f.title)} <small>${f.status}</small></h3>
<p>${escape(f.detail)}</p>
<p class="muted">${f.area} · first seen ${new Date(f.firstSeen).toLocaleString()}, ${f.after} s into round ${f.round} · seen ${f.seen} time(s)</p>
<p><b>Steps to reproduce${f.minimal ? '' : ' (not yet shortened)'}</b></p><ol>${steps}</ol>
${picture ? `<img src="data:image/jpeg;base64,${picture.toString('base64')}" alt="Screen when it was found">` : ''}</section>`;
    })
    .join('');
  const tried = [...runner.tried].sort().map(([k, n]) => `<li>${escape(k.replace('|', ', '))}: ${n}</li>`).join('');

  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Test report</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#111}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}
.bad{color:#b00020;font-weight:700}.good{color:#0a7d32}.none{color:#777}.muted{color:#666}img{max-width:100%;max-height:520px;border:1px solid #ccc}
section{border-top:2px solid #eee;padding-top:8px}</style>
<h1>Live Incident Response: test report</h1>
<p><b>Verdict: ${verdict}.</b> ${open.length} open problem(s). ${runner.completed} full round(s) of ${runner.rounds}, since ${new Date(runner.startedAt).toLocaleString()}. Report made ${new Date().toLocaleString()}.</p>
<h2>Speed and endurance</h2><p>${escape(measured(runner))}</p>
<h2>Checks</h2><table><tr><th>Area</th><th>Stands for</th><th>Checks made</th><th>Result</th></tr>${rows}</table>
<h2>Problems</h2>${findings || '<p>None found.</p>'}
<h2>What the robots have tried</h2><ul>${tried}</ul>
<h2>Limits</h2><ul><li>Phones and a tablet are imitated (touch, density, device name), one of them on the Safari engine. No real devices.</li>
<li>Usability is only measured where it can be: button size and keyboard use, not whether something is confusing.</li>
<li>Cutting a robot’s network does not stop its video, so video faults are only tested in a deep check.</li>
<li>No AI is used: a problem that breaks none of the rules above is not noticed.</li></ul></html>`;
}
