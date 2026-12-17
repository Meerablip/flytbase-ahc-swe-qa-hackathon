// Cutting a failing run down to the steps that matter: try it without a piece,
// keep the cut if it still fails. Each try is a whole replay, so tries are few.

export class Shrinker<T> {
  private size: number;
  private from = 0;

  constructor(
    public best: T[],
    private budget: number,
  ) {
    this.size = Math.ceil(best.length / 2);
  }

  /** The next shorter run to try, or null when there is nothing left worth trying. */
  candidate(): T[] | null {
    while (this.budget > 0 && this.size >= 1 && this.best.length > 0) {
      if (this.from >= this.best.length) {
        if (this.size === 1) break;
        this.size = Math.ceil(this.size / 2);
        this.from = 0;
        continue;
      }
      return [...this.best.slice(0, this.from), ...this.best.slice(this.from + this.size)];
    }
    return null;
  }

  /** Say whether the last candidate still failed. */
  result(stillFails: boolean, candidate: T[]): void {
    this.budget -= 1;
    if (stillFails) this.best = candidate;
    else this.from += this.size;
  }
}
