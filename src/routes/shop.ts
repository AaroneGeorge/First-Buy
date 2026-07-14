import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { NOTICE } from "../lib/schemas.js";
import { Deadline } from "../lib/deadline.js";
import { buyerBreaker } from "../lib/breaker.js";
import { parseHttpsUrl, GuardError } from "../core/ssrf.js";
import { probe } from "../core/probe.js";
import { runChecks } from "../core/checks.js";
import { purchase, BuyerError } from "../core/buyer.js";
import { grade } from "../core/rubric.js";
import { certificateSvg } from "../core/certificate.js";

const SPEND_CAP = Number(process.env.SPEND_CAP_USDT ?? "0.05");
const SHOP_DEADLINE_MS = Number(process.env.SHOP_DEADLINE_MS ?? "35000");

function fail(res: Response, status: number, error: string, extra?: Record<string, unknown>): void {
  res.status(status).json({ error, ...extra, notice: NOTICE });
}

/** UTC date as YYYY-MM-DD. */
function utcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * POST /shop — real paid test purchase + graded report + First Sale certificate.
 *
 * Phase A (all failures >=400, caller NOT charged, we spend nothing).
 * Phase B (a signed attempt is sent) → ALWAYS 200 with an honest report.
 */
export async function shop(req: Request, res: Response): Promise<void> {
  const deadline = new Deadline(SHOP_DEADLINE_MS);

  // --- Phase A.1: validate input ---
  const body = (req.body ?? {}) as any;
  const endpointUrl = body.endpoint_url;
  if (typeof endpointUrl !== "string" || endpointUrl.trim() === "") {
    fail(res, 400, "input_required", {
      fields: [
        { name: "endpoint_url", type: "string", description: "full https URL of your own service endpoint" },
        { name: "body", type: "object", description: "optional JSON body to send with the purchase" },
        { name: "expectation", type: "string", description: "optional ≤300-char note on what a good response looks like" },
      ],
    });
    return;
  }
  const purchaseBody: Record<string, unknown> =
    body.body && typeof body.body === "object" && !Array.isArray(body.body) ? body.body : {};
  if (JSON.stringify(purchaseBody).length > 2048) {
    fail(res, 400, "input_required", { detail: "body exceeds 2KB" });
    return;
  }
  const expectation = typeof body.expectation === "string" ? body.expectation.slice(0, 300) : undefined;

  // --- Phase A.2: URL guard ---
  let url: URL;
  try {
    url = parseHttpsUrl(endpointUrl);
  } catch (e) {
    fail(res, 400, e instanceof GuardError ? e.code : "invalid_url", { detail: (e as Error).message });
    return;
  }

  // --- Phase A.3: self-/shop refusal (prevent recursion / self-dealing loop) ---
  const ownHost = (req.get("host") ?? "").split(":")[0].toLowerCase();
  if (ownHost && url.hostname.toLowerCase() === ownHost && url.pathname.replace(/\/+$/, "").endsWith("/shop")) {
    fail(res, 400, "self_shop_refused", {
      detail: "Refusing to buy /shop from myself. Point /shop at a different endpoint (buying my own /preflight is allowed).",
    });
    return;
  }

  // --- Phase A.4: circuit breaker ---
  if (buyerBreaker.isOpen()) {
    fail(res, 503, "temporarily_unavailable", {
      detail: "The buyer path is cooling down after repeated failures. Try again shortly. You were not charged.",
    });
    return;
  }

  // --- Phase A.5: run the preflight rulebook ---
  let report;
  try {
    const probeResult = await probe(url, deadline.clamp(8000));
    report = runChecks(probeResult);
  } catch (e) {
    if (e instanceof GuardError) {
      fail(res, 400, e.code, { detail: e.message });
      return;
    }
    throw e;
  }

  if (report.verdict !== "ready") {
    fail(res, 400, "target_failed_preflight", {
      detail: "The endpoint is not ready to accept a purchase. Run /preflight (0.01) to see and fix each item.",
      preflight: { verdict: report.verdict, score: report.score, checks: report.checks },
    });
    return;
  }

  // --- Phase A.6: spend cap + scheme support ---
  const price = report.challenge?.price_usdt ?? null;
  const scheme = report.challenge?.scheme ?? null;
  const network = report.challenge?.network ?? null;
  if (scheme !== "exact" || !network?.startsWith("eip155:")) {
    fail(res, 400, "target_unsupported_scheme", {
      detail: "This buyer settles only the 'exact' scheme on X Layer (eip155).",
      challenge: report.challenge,
    });
    return;
  }
  if (price === null || price <= 0) {
    fail(res, 400, "target_failed_preflight", { detail: "Could not determine a payable price.", preflight: { verdict: report.verdict, score: report.score } });
    return;
  }
  if (price > SPEND_CAP) {
    fail(res, 400, "target_too_expensive", {
      detail: `Target price ${price} USDT exceeds the hard spend cap of ${SPEND_CAP} USDT/call. You were not charged.`,
      price_usdt: price,
      spend_cap_usdt: SPEND_CAP,
    });
    return;
  }

  // ===== Phase B: the purchase — exactly one signed attempt =====
  let result;
  try {
    result = await purchase({
      targetUrl: url.toString(),
      body: purchaseBody,
      timeoutMs: deadline.clamp(15000),
    });
    buyerBreaker.recordSuccess();
  } catch (e) {
    buyerBreaker.recordFailure();
    if (e instanceof BuyerError) {
      const status = e.code === "buyer_not_configured" ? 503 : 502;
      fail(res, status, e.code, {
        detail: "No signed purchase attempt completed, so nothing was settled — you were not charged.",
      });
      return;
    }
    throw e;
  }

  // From here on: ALWAYS 200. The caller bought a real attempt; return evidence.
  const is2xx = result.paid_status >= 200 && result.paid_status < 300;

  // --- Grade (1 LLM call; skipped/degraded is still 200) ---
  let gradeResult = null;
  let degraded = false;
  if (deadline.remainingMs > 1200) {
    gradeResult = await grade({
      status: result.paid_status,
      contentType: result.content_type,
      bodyExcerpt: result.body_excerpt,
      promise: expectation,
      requestBody: JSON.stringify(purchaseBody),
      deadlineMs: deadline.clamp(8000),
    });
  }
  if (gradeResult === null) degraded = true;

  // --- Certificate (only for a 2xx delivery) ---
  let certificate_svg: string | null = null;
  if (is2xx) {
    certificate_svg = certificateSvg({
      targetHost: url.host,
      date: utcDate(),
      amountUsdt: price,
      txHash: result.tx_hash,
      gradeLetter: gradeResult?.letter ?? null,
      network: network ?? "eip155:196",
    });
  }

  // --- Verdict ---
  let verdict: "passed" | "failed" | "partial";
  if (!is2xx) verdict = "failed";
  else if (gradeResult && gradeResult.score >= 70) verdict = "passed";
  else verdict = "partial";

  res.status(200).json({
    target: url.toString(),
    preflight: { verdict: report.verdict, score: report.score },
    purchase: {
      attempted: true,
      paid_status: result.paid_status,
      tx_hash: result.tx_hash,
      settlement: result.settlement,
      amount_usdt: price,
      latency_ms: result.latency_ms,
    },
    delivery: {
      http_status: result.paid_status,
      content_type: result.content_type,
      valid_json: result.valid_json,
      body_excerpt: result.body_excerpt,
    },
    grade: gradeResult,
    certificate_svg,
    verdict,
    ...(degraded ? { degraded: true } : {}),
    notice: NOTICE,
    id: randomUUID(),
    ms: deadline.elapsedMs,
  });
}
