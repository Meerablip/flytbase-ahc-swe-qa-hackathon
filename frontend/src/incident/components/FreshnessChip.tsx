import type { Freshness } from '@cockpit/protocol';
import { ago } from '../format';

const NAMES: Record<Freshness, string> = {
  live: 'Live',
  delayed: 'Delayed',
  stale: 'Stale',
  disconnected: 'Disconnected',
  unavailable: 'Unavailable',
};

/** `age` is how old the shown value is; said out loud whenever it is not live. */
export function FreshnessChip({ state, age, testid }: { state: Freshness; age?: number; testid?: string }) {
  return (
    <span className={`chip fresh-${state}`} data-freshness={state} data-testid={testid}>
      {NAMES[state]}
      {state !== 'live' && state !== 'unavailable' && age !== undefined ? ` · ${ago(age)}` : ''}
    </span>
  );
}
