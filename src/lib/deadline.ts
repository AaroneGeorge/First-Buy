/**
 * A monotonic-ish wall-clock deadline helper. Used to keep the /shop pipeline
 * inside SHOP_DEADLINE_MS and to hand each downstream call (probe, purchase,
 * grade) only the time that remains.
 */
export class Deadline {
  readonly startedAt: number;
  constructor(private readonly budgetMs: number) {
    this.startedAt = Date.now();
  }
  get elapsedMs(): number {
    return Date.now() - this.startedAt;
  }
  get remainingMs(): number {
    return Math.max(0, this.budgetMs - this.elapsedMs);
  }
  get expired(): boolean {
    return this.remainingMs <= 0;
  }
  /** Clamp a requested timeout to whatever budget is left (min 1ms). */
  clamp(requestedMs: number): number {
    return Math.max(1, Math.min(requestedMs, this.remainingMs));
  }
}
