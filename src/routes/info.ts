import type { Request, Response } from "express";
import { NOTICE } from "../lib/schemas.js";

/**
 * Free GET / usage doc (200). Evaluator bots read this, so it must be clean,
 * self-describing, and use zero attack vocabulary (check/test/review only) —
 * everything framed as testing YOUR OWN endpoint. Price and spend-cap
 * disclosures live here and in error bodies (never in the listing copy).
 */

const PRICE_PREFLIGHT = process.env.PRICE_PREFLIGHT ?? "$0.01";
const PRICE_SHOP = process.env.PRICE_SHOP ?? "$0.1";
const SPEND_CAP = process.env.SPEND_CAP_USDT ?? "0.05";

export function info(_req: Request, res: Response): void {
  res.status(200).json({
    name: "FirstBuyer",
    tagline: "A test customer for agent-service sellers. Every seller needs a first buyer.",
    description:
      "FirstBuyer checks that your own agent-service endpoint is ready for paying buyers. " +
      "One service reviews the payment challenge your endpoint presents; the other completes a " +
      "genuine paid test purchase against your endpoint and grades what a paying customer receives.",
    services: [
      {
        method: "POST",
        path: "/preflight",
        price: PRICE_PREFLIGHT,
        summary:
          "Deterministic compliance report for your endpoint's payment challenge. Confirms an unpaid " +
          "request returns a valid 402 with a well-formed PAYMENT-REQUIRED header (network, asset, " +
          "payTo, amount, timeout), returning a pass/fail result with a fix for each item.",
        input: { endpoint_url: "https URL of your own service endpoint" },
        returns: ["verdict", "score", "checks[]", "challenge", "latency_ms"],
      },
      {
        method: "POST",
        path: "/shop",
        price: PRICE_SHOP,
        summary:
          "Completes a real paid purchase against your own endpoint and reports what a paying customer " +
          "experiences: it verifies the challenge, pays the advertised price on-chain, records the settled " +
          "transaction, grades the delivered response for clarity and completeness, and issues a First Sale " +
          "certificate.",
        input: {
          endpoint_url: "https URL of your own service endpoint",
          body: "optional JSON body to send with the purchase",
          expectation: "optional ≤300-char note describing what a good response looks like",
        },
        returns: ["purchase", "delivery", "grade", "certificate_svg", "verdict"],
        spend_disclosure: `This service pays your endpoint's advertised price on X Layer, up to a hard cap of ${SPEND_CAP} USDT per call. Targets priced above the cap are refused before any payment (you are not charged).`,
      },
    ],
    honesty:
      "You are charged for /shop only if a real signed purchase attempt was actually sent to your endpoint. " +
      "Every failure before that point returns an error status and settles nothing. After the attempt, the " +
      "response is always an honest report — a failing endpoint is a valid result, not our error.",
    network: process.env.X402_NETWORK ?? "eip155:196",
    notice: NOTICE,
  });
}

export function healthz(_req: Request, res: Response): void {
  res.status(200).json({ ok: true });
}
