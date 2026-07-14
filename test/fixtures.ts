import express, { type Request, type Response } from "express";
import type { Server } from "node:http";

/**
 * A local suite of deliberately misbehaving seller endpoints, one per known
 * failure mode. eval/run.ts points /preflight and /shop at these and asserts the
 * exact check vector. Fully deterministic — no network, no LLM, no chain.
 *
 * A fixture returns its CHALLENGE by default; when it sees the `x-mock-paid`
 * header (sent by the BUYER_MOCK buyer path) it returns its DELIVERY response,
 * simulating what a paying customer receives after settlement.
 */

const USDT0_MAINNET = "0x779ded0c9e1022225f8e0630b35a9b54be713736";
const PAYTO = "0x1111111111111111111111111111111111111111";

const OK_ACCEPT = {
  scheme: "exact",
  network: "eip155:196",
  asset: USDT0_MAINNET,
  payTo: PAYTO,
  maxAmountRequired: "10000", // 0.01 USDT (6 decimals)
  maxTimeoutSeconds: 300,
};

function b64(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64");
}
function challenge(accept: Record<string, unknown>) {
  return { x402Version: 2, accepts: [accept] };
}
function send402WithHeader(res: Response, accept: Record<string, unknown>): void {
  res.setHeader("PAYMENT-REQUIRED", b64(challenge(accept)));
  res.status(402).json({ error: "payment required", accepts: [accept] });
}

export const FIXTURE_NAMES = [
  "ok",
  "no-402",
  "no-header",
  "bad-base64",
  "v1-legacy",
  "wrong-network",
  "testnet-network",
  "wrong-asset",
  "bad-payto",
  "over-cap-price",
  "slow-10s",
  "non-json-delivery",
  "paid-500",
] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

function handleChallenge(name: FixtureName, res: Response): void {
  switch (name) {
    case "ok":
    case "non-json-delivery":
    case "paid-500":
      return send402WithHeader(res, OK_ACCEPT);
    case "no-402":
      res.status(200).json({ hello: "I forgot to charge you" });
      return;
    case "no-header":
      // 402 but no PAYMENT-REQUIRED header, and no challenge in the body.
      res.status(402).json({ error: "payment required" });
      return;
    case "bad-base64":
      res.setHeader("PAYMENT-REQUIRED", "!!!not-base64!!!@@@");
      res.status(402).json({ error: "payment required" });
      return;
    case "v1-legacy":
      // legacy v1: challenge in the body, no v2 header.
      res.status(402).json({ x402Version: 1, accepts: [OK_ACCEPT] });
      return;
    case "wrong-network":
      return send402WithHeader(res, { ...OK_ACCEPT, network: "eip155:1" });
    case "testnet-network":
      return send402WithHeader(res, {
        ...OK_ACCEPT,
        network: "eip155:1952",
        asset: "0x9e29b3aada05bf2d2c827af80bd28dc0b9b4fb0c",
      });
    case "wrong-asset":
      return send402WithHeader(res, {
        ...OK_ACCEPT,
        asset: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      });
    case "bad-payto":
      return send402WithHeader(res, { ...OK_ACCEPT, payTo: "not-an-address" });
    case "over-cap-price":
      // valid challenge but 0.06 USDT > 0.05 cap
      return send402WithHeader(res, { ...OK_ACCEPT, maxAmountRequired: "60000" });
    case "slow-10s": {
      // Respond after the probe's 8s timeout. Unref so a pending timer can't
      // keep the eval process alive.
      const t = setTimeout(() => {
        if (!res.writableEnded) send402WithHeader(res, OK_ACCEPT);
      }, 8500);
      t.unref?.();
      return;
    }
  }
}

function handleDelivery(name: FixtureName, res: Response): void {
  switch (name) {
    case "non-json-delivery":
      res.status(200).type("text/plain").send("hello, this is not json");
      return;
    case "paid-500":
      res.status(500).json({ error: "internal server error after payment" });
      return;
    default:
      // ok / over-cap etc. — a clean, self-describing JSON result.
      res.status(200).json({
        result: "success",
        service: name,
        data: { message: "Here is your paid result.", items: [1, 2, 3] },
      });
      return;
  }
}

export function fixturesApp() {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.all("/f/:name", (req: Request, res: Response) => {
    const name = req.params.name as FixtureName;
    if (!FIXTURE_NAMES.includes(name)) {
      res.status(404).json({ error: "unknown fixture" });
      return;
    }
    const paid = req.get("x-mock-paid") === "1" || !!req.get("payment-signature");
    if (paid) handleDelivery(name, res);
    else handleChallenge(name, res);
  });
  return app;
}

export function startFixtures(port: number): Promise<Server> {
  const app = fixturesApp();
  return new Promise((resolve) => {
    const server = app.listen(port, "127.0.0.1", () => resolve(server));
  });
}
