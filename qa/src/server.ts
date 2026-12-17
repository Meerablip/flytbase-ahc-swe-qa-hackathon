// The dashboard: what the tester is doing and what it has found, live.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { COVERS, measured, report } from './report.js';
import type { Runner } from './runner.js';
import { CAST } from './round.js';

const UI = new URL('./ui.html', import.meta.url);

function state(runner: Runner) {
  return {
    status: runner.status(),
    paused: runner.paused,
    deep: runner.deep,
    current: runner.current,
    rounds: runner.rounds,
    completed: runner.completed,
    startedAt: runner.startedAt,
    areas: [...runner.areas].map(([name, a]) => ({ name, ...a, covers: COVERS[name], problems: runner.findings.open().filter((f) => f.area === name).length })),
    findings: [...runner.findings.all].reverse(),
    robots: [...runner.screens.keys()].map((who) => ({ who, name: CAST[who].name, role: CAST[who].role })),
    log: runner.log.slice(0, 40),
    faults: [...runner.truth.faults.keys()],
    tried: runner.tried.size,
    measured: measured(runner),
  };
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, more: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...more });
  res.end(body);
}

export function startServer(runner: Runner, port: number): void {
  createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://qa');
    const path = url.pathname;
    if (req.method === 'GET') {
      if (path === '/') return send(res, 200, 'text/html; charset=utf-8', readFileSync(UI));
      // An empty page on this computer for the tester's own video players to live in.
      if (path === '/blank') return send(res, 200, 'text/html; charset=utf-8', '<!doctype html><title>qa</title>');
      if (path === '/state') return send(res, 200, 'application/json', JSON.stringify(state(runner)));
      if (path === '/report') {
        return send(res, 200, 'text/html; charset=utf-8', report(runner), url.searchParams.has('download') ? { 'content-disposition': 'attachment; filename="test-report.html"' } : {});
      }
      if (path === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        const push = () => res.write(`data: ${JSON.stringify(state(runner))}\n\n`);
        push();
        const timer = setInterval(push, 1000);
        req.on('close', () => clearInterval(timer));
        return;
      }
      const screen = /^\/screen\/(\w+)$/.exec(path);
      const shot = screen ? runner.screens.get(screen[1] as keyof typeof CAST) : path.startsWith('/evidence/') ? runner.evidence.get(decodeURIComponent(path.slice(10))) : undefined;
      return shot ? send(res, 200, 'image/jpeg', shot) : send(res, 404, 'text/plain', 'not found');
    }
    // Requiring JSON stops another website from pressing these buttons for you.
    if (req.method === 'POST' && path === '/control' && req.headers['content-type'] === 'application/json') {
      let body = '';
      req.on('data', (chunk) => (body = (body + chunk).slice(0, 1000)));
      req.on('end', () => {
        const action = /"action":"([\w-]+)"/.exec(body)?.[1];
        if (action === 'pause') runner.pause();
        else if (action === 'resume') runner.paused = false;
        else if (action === 'deep-on') runner.deep = true;
        else if (action === 'deep-off') runner.deep = false;
        else if (action === 'deep-now') runner.checkDeeply();
        else if (action === 'clear') runner.clear();
        else if (action === 'restart') runner.restart();
        else return send(res, 400, 'text/plain', 'unknown action');
        send(res, 200, 'application/json', '{"ok":true}');
      });
      return;
    }
    send(res, 404, 'text/plain', 'not found');
  }).listen(port, () => console.log(`[qa] dashboard on http://localhost:${port}`));
}
