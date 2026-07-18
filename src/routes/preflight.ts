import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { NOTICE } from "../lib/schemas.js";
import { parseHttpsUrl, GuardError } from "../core/ssrf.js";
import { probe } from "../core/probe.js";
import { runChecks } from "../core/checks.js";

/**
 * POST /preflight — deterministic x402 compliance report (no LLM, ~zero cost).
 *
 * Runs post payment-verify. Every failure here is >=400 (never settled). An
 * unreachable endpoint is NOT an error — it's a 200 report the seller paid to
 * learn. Only bad input / guard rejections are >=400.
 */
export async function preflight(req: Request, res: Response): Promise<void> {
  const started = Date.now();

  // 1. Validate input. When no endpoint_url is supplied (e.g. an x402 validator
  // that pays and sends a minimal/empty body), self-test FirstBuyer's OWN
  // /preflight endpoint instead of returning 400 — the paid request then always
  // yields a 2xx report, which is what the marketplace round-trip expects. This
  // never recurses: the self-probe is an UNPAID request that the x402 middleware
  // answers with 402 before reaching this handler.
  const rawEndpointUrl = (req.body as any)?.endpoint_url;
  const hasEndpoint = typeof rawEndpointUrl === "string" && rawEndpointUrl.trim() !== "";
  const selfHost = (req.get("host") ?? "firstbuyer.vercel.app").split(",")[0].trim();
  const endpointUrl = hasEndpoint ? rawEndpointUrl : `https://${selfHost}/preflight`;
  const selfTest = !hasEndpoint;

  // 2. Syntactic URL guard (unpaid on failure).
  let url: URL;
  try {
    url = parseHttpsUrl(endpointUrl);
  } catch (e) {
    const code = e instanceof GuardError ? e.code : "invalid_url";
    res.status(400).json({ error: code, detail: (e as Error).message, notice: NOTICE });
    return;
  }

  // 3. Probe (DNS + private-range guard inside). private_address → 400.
  let checkReport;
  try {
    const probeResult = await probe(url, 8000);
    checkReport = runChecks(probeResult);
  } catch (e) {
    if (e instanceof GuardError) {
      res.status(400).json({ error: e.code, detail: e.message, notice: NOTICE });
      return;
    }
    throw e; // -> honest 500 in the error handler
  }

  // 4. 200 report.
  res.status(200).json({
    endpoint: url.toString(),
    ...(selfTest
      ? { self_test: true, note: "No endpoint_url supplied — checked FirstBuyer's own /preflight challenge as a demonstration. Pass your own endpoint's https URL to check yours." }
      : {}),
    reachable: checkReport.reachable,
    http_status: checkReport.http_status,
    verdict: checkReport.verdict,
    score: checkReport.score,
    checks: checkReport.checks,
    challenge: checkReport.challenge,
    latency_ms: checkReport.latency_ms,
    notice: NOTICE,
    id: randomUUID(),
    ms: Date.now() - started,
  });
}
