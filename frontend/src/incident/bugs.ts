// Which of the switchable bugs this screen should act out. See backend/src/bugs.ts.
import { config } from '../config';

let on = new Set<string>();

export const bug = (id: string): boolean => on.has(id);

async function load(): Promise<void> {
  try {
    const res = await fetch(`${config.apiUrl}/api/bugs/flags`);
    const body = (await res.json()) as { on: string[] };
    on = new Set(body.on);
    // Lets the bugs that are purely styling live in the stylesheet.
    document.documentElement.dataset.bugs = body.on.join(' ');
  } catch {
    // No connection: keep what was last heard.
  }
}

export function watchBugs(): void {
  void load();
  setInterval(() => void load(), 2000);
}
