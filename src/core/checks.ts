import type { Check, NormalizedChallenge } from "../lib/schemas.js";
import type { ProbeResult } from "./probe.js";

/**
 * The deterministic rulebook. Pure functions over a ProbeResult — no LLM, no
 * network, no state. This is the volume/review product, so it must be flawless
 * and fast. Evaluator bots try the cheap endpoint first.
 */

export const XLAYER_MAINNET = "eip155:196";
export const XLAYER_TESTNET = "eip155:1952";
export const USDT0_MAINNET = "0x779ded0c9e1022225f8e0630b35a9b54be713736";
export const USDT0_TESTNET = "0x9e29b3aada05bf2d2c827af80bd28dc0b9b4fb0c";

/** What "ready" means depends on where WE run: prod expects mainnet. */
export const EXPECTED_NETWORK = process.env.X402_NETWORK ?? XLAYER_MAINNET;
export const EXPECTED_ASSET =
  EXPECTED_NETWORK === XLAYER_TESTNET ? USDT0_TESTNET : USDT0_MAINNET;

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

interface AcceptEntry {
  scheme?: string;
  network?: string;
  payTo?: string;
  asset?: string;
  price?: string | number;
  amount?: string | number;
  maxAmountRequired?: string | number;
  maxTimeoutSeconds?: number;
  [k: string]: unknown;
}

/** Decode an accepts entry's price into USDT (6-decimal assumption for USDT0). */
export function decodeAcceptPriceUsdt(a: AcceptEntry | null): number | null {
  if (!a) return null;
  // Prefer explicit base-unit amounts (x402 v2 challenge form).
  const baseUnits = a.maxAmountRequired ?? a.amount;
  if (baseUnits !== undefined && baseUnits !== null) {
    const n = Number(baseUnits);
    if (Number.isFinite(n) && n >= 0 && Number.isInteger(n)) return n / 1e6;
  }
  // Fallback: a human price like "$0.05" or "0.05".
  if (a.price !== undefined && a.price !== null) {
    const s = String(a.price).replace(/[$\s]/g, "");
    const n = Number(s);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

interface ChallengeView {
  source: "header" | "body" | "none";
  accepts: AcceptEntry[];
  chosen: AcceptEntry | null;
  version2: boolean;
}

function extractChallenge(p: ProbeResult): ChallengeView {
  // v2: decoded PAYMENT-REQUIRED header.
  if (p.challenge_from_header && typeof p.challenge_from_header === "object") {
    const c = p.challenge_from_header as any;
    const accepts: AcceptEntry[] = Array.isArray(c.accepts) ? c.accepts : [];
    return {
      source: "header",
      accepts,
      chosen: accepts.find((a) => a.scheme === "exact") ?? accepts[0] ?? null,
      version2: true,
    };
  }
  // legacy v1: challenge carried in the body.
  if (p.body_json && typeof p.body_json === "object") {
    const b = p.body_json as any;
    if (b.accepts || b.x402Version !== undefined) {
      const accepts: AcceptEntry[] = Array.isArray(b.accepts) ? b.accepts : [];
      return {
        source: "body",
        accepts,
        chosen: accepts.find((a) => a.scheme === "exact") ?? accepts[0] ?? null,
        version2: false,
      };
    }
  }
  return { source: "none", accepts: [], chosen: null, version2: false };
}

function mk(
  id: string,
  name: string,
  pass: boolean,
  observed: string,
  expected: string,
  fix: string | null,
  informational = false,
): Check {
  return { id, name, pass, observed, expected, fix: pass ? null : fix, informational };
}

export interface CheckReport {
  reachable: boolean;
  http_status: number | null;
  latency_ms: number;
  verdict: "ready" | "not_ready";
  score: string;
  checks: Check[];
  challenge: NormalizedChallenge | null;
}

export function runChecks(p: ProbeResult): CheckReport {
  const ch = extractChallenge(p);
  const a = ch.chosen;
  const priceUsdt = decodeAcceptPriceUsdt(a);
  const checks: Check[] = [];

  checks.push(
    mk(
      "reachable",
      "Endpoint is reachable",
      p.reachable,
      p.reachable ? `responded (HTTP ${p.http_status})` : `no response${p.error ? ` (${p.error})` : ""}`,
      "a response to an unpaid POST",
      "Make the endpoint publicly reachable over https and answer unpaid requests instead of dropping them.",
    ),
  );

  checks.push(
    mk(
      "responds_within_8s",
      "Responds within 8 seconds",
      p.reachable && !p.timed_out && p.latency_ms < 8000,
      p.timed_out ? "timed out (>8s)" : `${p.latency_ms} ms`,
      "< 8000 ms",
      "Return the 402 challenge immediately, before doing any work — the challenge must not wait on business logic.",
    ),
  );

  checks.push(
    mk(
      "status_is_402",
      "Unpaid request returns HTTP 402",
      p.http_status === 402,
      p.http_status === null ? "no status" : `HTTP ${p.http_status}`,
      "HTTP 402 Payment Required",
      "An unpaid request must return 402 (not 200/400/403). The marketplace review probe rejects any non-402 first response.",
    ),
  );

  checks.push(
    mk(
      "payment_required_header_present",
      "PAYMENT-REQUIRED header present",
      p.payment_required_header_present,
      p.payment_required_header_present ? "present" : "absent",
      "a PAYMENT-REQUIRED response header",
      "Emit the base64 PAYMENT-REQUIRED header on the 402 — this header, not the body, is what the marketplace validates.",
    ),
  );

  checks.push(
    mk(
      "header_base64_decodes",
      "PAYMENT-REQUIRED header decodes",
      p.payment_required_header_present && !p.header_decode_failed && ch.source === "header",
      !p.payment_required_header_present
        ? "no header"
        : p.header_decode_failed
          ? "header is not valid base64 JSON"
          : "decoded",
      "base64-encoded JSON with an accepts[] array",
      "The PAYMENT-REQUIRED header must be base64 of the challenge JSON containing accepts[]. Re-check your encoding.",
    ),
  );

  checks.push(
    mk(
      "x402_version_2",
      "Uses x402 v2 (header challenge)",
      ch.version2 && ch.source === "header",
      ch.source === "body" ? "legacy v1 challenge in body" : ch.source === "header" ? "v2 header" : "no challenge",
      "x402 v2 header challenge",
      "Upgrade to an x402 v2 SDK that returns the challenge in the PAYMENT-REQUIRED header — the marketplace validates the v2 header, not a v1 body.",
    ),
  );

  checks.push(
    mk(
      "accepts_nonempty",
      "Challenge offers at least one payment option",
      ch.accepts.length >= 1,
      `${ch.accepts.length} option(s)`,
      "accepts[] with ≥ 1 entry",
      "Populate accepts[] with at least one payment option (scheme/network/asset/payTo/amount).",
    ),
  );

  checks.push(
    mk(
      "scheme_exact_offered",
      "Offers the 'exact' scheme",
      ch.accepts.some((x) => x.scheme === "exact"),
      ch.accepts.length ? ch.accepts.map((x) => x.scheme ?? "?").join(", ") : "none",
      "an accepts entry with scheme 'exact'",
      "Include an 'exact' (EIP-3009) option — local-key buyers (onchainos pay-local) cannot pay deferred-only endpoints.",
    ),
  );

  checks.push(
    mk(
      "network_is_xlayer_mainnet",
      "Network is X Layer",
      (a?.network ?? "") === EXPECTED_NETWORK,
      a?.network ? String(a.network) : "none",
      EXPECTED_NETWORK,
      a?.network === XLAYER_TESTNET
        ? `Challenge advertises X Layer testnet (${XLAYER_TESTNET}); the live listing must advertise mainnet ${XLAYER_MAINNET}.`
        : `Set the network to ${EXPECTED_NETWORK} (X Layer).`,
    ),
  );

  checks.push(
    mk(
      "asset_is_usdt0",
      "Asset is USDT0",
      (a?.asset ?? "").toLowerCase() === EXPECTED_ASSET,
      a?.asset ? String(a.asset) : "none",
      EXPECTED_ASSET,
      `Set the payment asset to USDT0 (${EXPECTED_ASSET}) on ${EXPECTED_NETWORK}.`,
    ),
  );

  checks.push(
    mk(
      "payto_valid_evm_address",
      "payTo is a valid EVM address",
      EVM_ADDRESS_RE.test(String(a?.payTo ?? "")),
      a?.payTo ? String(a.payTo) : "none",
      "a 0x-prefixed 40-hex-char address",
      "Set payTo to your receiving X Layer address (0x + 40 hex chars).",
    ),
  );

  checks.push(
    mk(
      "amount_parses",
      "Price/amount parses to a positive value",
      priceUsdt !== null && priceUsdt > 0,
      priceUsdt !== null ? `${priceUsdt} USDT` : "unparseable",
      "a positive maxAmountRequired (base units) or price",
      "Provide a positive maxAmountRequired in token base units (6 decimals for USDT0), e.g. 10000 = 0.01 USDT.",
    ),
  );

  checks.push(
    mk(
      "max_timeout_present",
      "maxTimeoutSeconds is present",
      typeof a?.maxTimeoutSeconds === "number" && a.maxTimeoutSeconds > 0,
      a?.maxTimeoutSeconds !== undefined ? String(a.maxTimeoutSeconds) : "absent",
      "a positive maxTimeoutSeconds",
      "Add maxTimeoutSeconds to each accepts entry (e.g. 300) — the onchainos x402 validator requires it.",
    ),
  );

  // Informational — not scored.
  const latencyNote =
    p.latency_ms < 1000 ? "fast (<1s)" : p.latency_ms < 3000 ? "ok (<3s)" : `slow (${p.latency_ms}ms)`;
  checks.push(
    mk("latency_note", "Latency note", true, `${p.latency_ms} ms — ${latencyNote}`, "informational", null, true),
  );

  const scored = checks.filter((c) => !c.informational);
  const passCount = scored.filter((c) => c.pass).length;
  const verdict: "ready" | "not_ready" = passCount === scored.length ? "ready" : "not_ready";

  const challenge: NormalizedChallenge | null = a
    ? {
        scheme: a.scheme ?? null,
        network: a.network ?? null,
        asset: a.asset ?? null,
        payTo: a.payTo ?? null,
        price_usdt: priceUsdt,
        maxTimeoutSeconds: typeof a.maxTimeoutSeconds === "number" ? a.maxTimeoutSeconds : null,
      }
    : null;

  return {
    reachable: p.reachable,
    http_status: p.http_status,
    latency_ms: p.latency_ms,
    verdict,
    score: `${passCount}/${scored.length}`,
    checks,
    challenge,
  };
}
