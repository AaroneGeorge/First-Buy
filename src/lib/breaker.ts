/**
 * A minimal consecutive-failure circuit breaker.
 *
 * Used by /shop to stop attempting purchases when the facilitator or buyer path
 * is repeatedly failing (3 consecutive failures -> open for 120s). While open,
 * /shop returns 503 UNPAID (>=400 -> middleware never settles the caller).
 *
 * Note: on serverless each cold start gets a fresh breaker. That is acceptable —
 * the breaker is a best-effort backpressure guard, not a durable state machine.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly threshold = 3,
    private readonly cooldownMs = 120_000,
  ) {}

  /** True if the breaker is open (calls should be refused). Auto half-opens after cooldown. */
  isOpen(): boolean {
    if (this.failures < this.threshold) return false;
    if (Date.now() - this.openedAt >= this.cooldownMs) {
      // Half-open: allow one trial through; a failure re-opens, a success resets.
      this.failures = this.threshold - 1;
      return false;
    }
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = 0;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = Date.now();
  }
}

/** Shared breaker for the buyer/facilitator path. */
export const buyerBreaker = new CircuitBreaker();
