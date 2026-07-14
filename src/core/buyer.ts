import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@okxweb3/app-x402-fetch";
import { ExactEvmScheme, toClientEvmSigner } from "@okxweb3/app-x402-evm";
import { privateKeyToAccount } from "viem/accounts";
import { createGuardedFetch, guardedFetch } from "./ssrf.js";

/**
 * Buy side — THE product. Runs the caller's purchase against the target using
 * the hot wallet, exactly once, with hard guards.
 *
 * Guards (CLAUDE.md #3): SSRF-pinned fetch (via createGuardedFetch), one signed
 * attempt, no retries, and a spend cap the caller enforces BEFORE calling here.
 * EIP-3009 signing needs no RPC/chain — the facilitator broadcasts — so the
 * signer is just the local account.
 *
 * BUYER_MOCK=1 (dev/eval ONLY) simulates the paid replay by fetching the target
 * without paying, so the fixture matrix can exercise Phase B deterministically.
 */

export class BuyerError extends Error {
  constructor(
    public code: "buyer_not_configured" | "buyer_failed",
    message: string,
  ) {
    super(message);
    this.name = "BuyerError";
  }
}

export interface PurchaseInput {
  targetUrl: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}

export interface PurchaseResult {
  attempted: true;
  paid_status: number;
  tx_hash: string | null;
  settlement: "settled" | "none_or_async";
  content_type: string | null;
  valid_json: boolean;
  body_excerpt: string;
  latency_ms: number;
  payment_response_present: boolean;
}

function summarizeResponse(
  status: number,
  headers: Headers,
  text: string,
  latency: number,
  pr: string | null,
): PurchaseResult {
  let valid_json = false;
  try {
    JSON.parse(text);
    valid_json = true;
  } catch {
    /* not json */
  }
  let tx_hash: string | null = null;
  let settlement: "settled" | "none_or_async" = "none_or_async";
  if (pr) {
    try {
      const decoded = decodePaymentResponseHeader(pr) as any;
      tx_hash = decoded?.transaction ?? null;
      settlement = tx_hash ? "settled" : "none_or_async";
    } catch {
      /* undecodable — leave as none_or_async */
    }
  }
  return {
    attempted: true,
    paid_status: status,
    tx_hash,
    settlement,
    content_type: headers.get("content-type"),
    valid_json,
    body_excerpt: text.slice(0, 2048),
    latency_ms: latency,
    payment_response_present: !!pr,
  };
}

/**
 * Execute exactly one paid purchase attempt. Resolves with a PurchaseResult if a
 * response was obtained from the (paid) replay — from here the caller always
 * returns 200. Rejects with BuyerError only if NO signed attempt could complete
 * (caller then returns >=400, never charging the buyer).
 */
export async function purchase(input: PurchaseInput): Promise<PurchaseResult> {
  const host = new URL(input.targetUrl).host;
  const started = Date.now();

  // Dev/eval path: no wallet, no payment — simulate the delivered response.
  if (process.env.BUYER_MOCK === "1") {
    const { response } = await guardedFetch(input.targetUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-mock-paid": "1", // fixtures return their delivery branch
      },
      body: JSON.stringify(input.body ?? {}),
      timeoutMs: input.timeoutMs,
    });
    const text = await response.text().catch(() => "");
    const r = summarizeResponse(response.status, response.headers, text, Date.now() - started, null);
    r.tx_hash = "0xMOCK000000000000000000000000000000000000000000000000000000000000";
    r.settlement = "settled";
    return r;
  }

  const pk = process.env.BUYER_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    throw new BuyerError("buyer_not_configured", "BUYER_PRIVATE_KEY is missing or malformed");
  }

  const account = privateKeyToAccount(pk as `0x${string}`);
  const scheme = new ExactEvmScheme(toClientEvmSigner(account));
  const guardedFetchFn = createGuardedFetch({ timeoutMs: input.timeoutMs, expectedHost: host });

  // Cross-version bridge: app-x402-fetch carries a nested core 0.1.2 while the
  // scheme is built against core 0.2.0. They share no object instances; the
  // config surface is structurally compatible, so we cast at the boundary.
  const paidFetch = wrapFetchWithPaymentFromConfig(guardedFetchFn, {
    schemes: [{ network: "eip155:*", client: scheme as any }],
  } as any);

  let res: Response;
  try {
    res = await paidFetch(input.targetUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(input.body ?? {}),
    });
  } catch (e) {
    throw new BuyerError("buyer_failed", `purchase attempt did not complete: ${(e as Error)?.message ?? e}`);
  }

  const text = await res.text().catch(() => "");
  const pr = res.headers.get("payment-response");
  return summarizeResponse(res.status, res.headers, text, Date.now() - started, pr);
}
