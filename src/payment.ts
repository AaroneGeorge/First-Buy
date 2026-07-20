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

// Canonical public origin for the challenge's resource.url. Without an explicit
// resource the SDK derives it from req.protocol, which is "http" behind
// Vercel's proxy — the OKX validator expects the registered https endpoint.
const BASE_URL = (process.env.PUBLIC_BASE_URL ?? "https://firstbuyer.vercel.app").replace(/\/+$/, "");

// X Layer USDT0, 6 decimals. Testnet asset when X402_NETWORK is testnet.
const USDT0_DECIMALS = 6;
const ASSET =
  process.env.X402_ASSET ??
  (NETWORK === "eip155:1952"
    ? "0x9e29b3aada05bf2d2c827af80bd28dc0b9b4fb0c"
    : "0x779ded0c9e1022225f8e0630b35a9b54be713736");
// EIP-3009 domain name for USDT0 (U+20AE ₮). MUST match the on-chain token's
// EIP-712 domain name exactly or signatures fail verification.
const ASSET_NAME = "USD₮0";
const ASSET_VERSION = "1";

/** "$0.01" | "0.01" -> base-unit string ("10000"). */
function toBaseUnits(price: string): string {
  const n = Number(String(price).replace(/[$\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) throw new Error(`bad price: ${price}`);
  return BigInt(Math.round(n * 10 ** USDT0_DECIMALS)).toString();
}

const pay = (price: string, path: string, description: string) => ({
  resource: `${BASE_URL}${path}`,
  description,
  accepts: {
    scheme: "exact",
    network: NETWORK,
    payTo: PAY_TO,
    // AssetAmount (object) form — NOT a "$0.01" string. The string path lets the
    // SDK build `extra` as {name, version} only, with NO `decimals`. OKX's
    // task-system x402 validator (agent x402-validate / x402-check) then can't
    // price the offer — USDT0 is not in its supported-token list (only USDT,
    // USDG) — and fails with `tokenResolveError: ... does not provide a
    // `decimals` field`, which surfaces to the marketplace as "not passed x402
    // standard validation". The object form passes `extra` through verbatim, so
    // we ship `decimals` explicitly. The EIP-712 domain uses only name/version,
    // so the extra `decimals` field cannot affect payment signing/settlement.
    price: {
      amount: toBaseUnits(price),
      asset: ASSET,
      extra: { name: ASSET_NAME, version: ASSET_VERSION, decimals: USDT0_DECIMALS },
    },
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

const DESC_PREFLIGHT =
  "Endpoint Preflight Check — pass/fail x402 readiness report for your own endpoint's payment challenge.";
const DESC_SHOP =
  "Test Purchase Report — a real paid test order against your own endpoint, graded, with a First Sale certificate.";

const hs = new x402HTTPResourceServer(rs, {
  "POST /preflight": pay(process.env.PRICE_PREFLIGHT ?? "$0.01", "/preflight", DESC_PREFLIGHT),
  "GET /preflight": pay(process.env.PRICE_PREFLIGHT ?? "$0.01", "/preflight", DESC_PREFLIGHT), // review-probe insurance
  "POST /shop": pay(process.env.PRICE_SHOP ?? "$0.1", "/shop", DESC_SHOP),
  "GET /shop": pay(process.env.PRICE_SHOP ?? "$0.1", "/shop", DESC_SHOP),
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
