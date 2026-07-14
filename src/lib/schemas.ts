import { z } from "zod";

/**
 * Request body schemas. Validation happens INSIDE the handlers (post payment
 * verify), so a bad body returns 400 input_required and is never settled.
 */

export const PreflightRequest = z.object({
  endpoint_url: z.string(),
});
export type PreflightRequest = z.infer<typeof PreflightRequest>;

export const ShopRequest = z.object({
  endpoint_url: z.string(),
  body: z.record(z.string(), z.unknown()).optional(),
  expectation: z.string().max(300).optional(),
});
export type ShopRequest = z.infer<typeof ShopRequest>;

/** The fixed legal notice attached to every response (EU AI Act Art. 50). */
export const NOTICE =
  "Automated technical checks and AI-assisted grading of machine-readable service responses. " +
  "Reports reflect what the endpoint returned during this test; informational diagnostics only, " +
  "not a certification, audit, or professional advice.";

/** A single deterministic rulebook check result. */
export interface Check {
  id: string;
  name: string;
  pass: boolean;
  observed: string;
  expected: string;
  fix: string | null;
  informational?: boolean;
}

/** Normalized payment challenge extracted from a target's 402. */
export interface NormalizedChallenge {
  scheme: string | null;
  network: string | null;
  asset: string | null;
  payTo: string | null;
  price_usdt: number | null;
  maxTimeoutSeconds: number | null;
}
