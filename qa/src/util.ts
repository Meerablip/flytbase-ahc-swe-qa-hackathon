export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Thrown to abandon the current round, for a pause or a restart. */
export class Stopped extends Error {
  constructor() {
    super('stopped');
  }
}
