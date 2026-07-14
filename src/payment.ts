import { OKXFacilitatorClient } from "@okxweb3/app-x402-core";
import { ExactEvmScheme } from "@okxweb3/app-x402-evm/exact/server";
import {
  x402ResourceServer,
  x402HTTPResourceServer,
  paymentMiddlewareFromHTTPServer,
} from "@okxweb3/app-x402-express";
import type { RequestHandler } from "express";

/**
 * Sell-side x402 wiring (source-verified v1 pattern, research/integration.json (b)).
 *
 * Invariants:
 *  - Unpaid POST /preflight and POST /shop MUST return 402 with a base64
 *    PAYMENT-REQUIRED header (marketplace review probe).
 *  - The middleware settles ONLY after a 2xx handler response; any >=400 the
 *    handler returns is never settled (buyer not charged).
 *  - Pin @okxweb3/app-x402-{core,evm,express}@0.2.0 exactly (core 0.2.1 creates a
 *    second core copy and breaks instanceof in the middleware).
 */

const NETWORK = (process.env.X402_NETWORK ?? "eip155:196") as `${string}:${string}`;
const PAY_TO = process.env.PAY_TO ?? "0x0000000000000000000000000000000000000000";

const pay = (price: string) => ({
  accepts: {
    scheme: "exact",
    network: NETWORK,
    payTo: PAY_TO,
    price,
    maxTimeoutSeconds: 300, // REQUIRED — the onchainos x402 validator checks it.
  },
  mimeType: "application/json",
});

const fc = new OKXFacilitatorClient({
  apiKey: process.env.OKX_API_KEY!,
  secretKey: process.env.OKX_SECRET_KEY!,
  passphrase: process.env.OKX_PASSPHRASE!,
  syncSettle: true, // guarantees a final tx hash in PAYMENT-RESPONSE for the demo.
});

const rs = new x402ResourceServer(fc).register(NETWORK, new ExactEvmScheme());

const hs = new x402HTTPResourceServer(rs, {
  "POST /preflight": pay(process.env.PRICE_PREFLIGHT ?? "$0.01"),
  "GET /preflight": pay(process.env.PRICE_PREFLIGHT ?? "$0.01"), // review-probe insurance
  "POST /shop": pay(process.env.PRICE_SHOP ?? "$0.1"),
  "GET /shop": pay(process.env.PRICE_SHOP ?? "$0.1"),
});

// Deterministic lazy init: avoids a module-load unhandledRejection if the
// facilitator hiccups; only paid paths depend on it, so free GET / stays up.
let initP: Promise<void> | null = null;
export const ensureInit: RequestHandler = async (_req, _res, next) => {
  try {
    await (initP ??= hs.initialize().catch((e: unknown) => {
      initP = null;
      throw e;
    }));
    next();
  } catch (e) {
    next(e);
  }
};

export const payment = paymentMiddlewareFromHTTPServer(
  hs,
  undefined,
  undefined,
  /* syncFacilitatorOnStart */ false,
);
