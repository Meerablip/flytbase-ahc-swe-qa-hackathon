// What has been found, how sure we are, and whether it is still happening.
import type { Area, Step, Violation } from './types.js';
import type { Evidence } from './round.js';

export type Status = 'suspected' | 'confirmed' | 'intermittent' | 'resolved';

export interface Finding {
  id: string;
  rule: string;
  area: Area;
  title: string;
  detail: string;
  status: Status;
  firstSeen: number;
  lastSeen: number;
  seen: number;
  round: number;
  /** Seconds into the round when it first showed. */
  after: number;
  steps: string[];
  /** The shortest run of actions known to reproduce it. */
  minimal?: string[];
  evidence?: string;
  cleanRounds: number;
}

/** Clean rounds needed before a problem is considered gone. */
const CLEAR_AFTER = { suspected: 2, intermittent: 2, confirmed: 3, resolved: 0 };

export class Findings {
  readonly all: Finding[] = [];
  private next = 1;

  open(): Finding[] {
    return this.all.filter((f) => f.status !== 'resolved');
  }

  /** Returns the finding, and whether this is the first time it has been seen. */
  add(v: Violation, e: Evidence, after: number, evidence?: string): { finding: Finding; fresh: boolean } {
    const known = this.open().find((f) => f.rule === v.rule);
    const now = Date.now();
    if (known) {
      known.lastSeen = now;
      known.seen += 1;
      known.cleanRounds = 0;
      // Twice in separate runs is no accident.
      known.status = 'confirmed';
      return { finding: known, fresh: false };
    }
    const finding: Finding = {
      id: `F${this.next++}`,
      rule: v.rule,
      area: v.area,
      title: v.title,
      detail: v.detail,
      status: 'suspected',
      firstSeen: now,
      lastSeen: now,
      seen: 1,
      round: e.round,
      after,
      steps: e.steps,
      evidence,
      cleanRounds: 0,
    };
    this.all.push(finding);
    return { finding, fresh: true };
  }

  /** For things already seen more than once when first reported. */
  confirm(finding: Finding): void {
    finding.status = 'confirmed';
  }

  /** After a full exploring round: what did not come back is on its way to resolved. */
  roundClean(broken: Set<string>, checked: Map<Area, number>): void {
    for (const f of this.open()) {
      if (broken.has(f.rule) || !checked.has(f.area)) continue;
      f.cleanRounds += 1;
      if (f.cleanRounds >= CLEAR_AFTER[f.status]) f.status = 'resolved';
    }
  }
}
