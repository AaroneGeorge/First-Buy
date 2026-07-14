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

  // 1. Validate input.
  const endpointUrl = (req.body as any)?.endpoint_url;
  if (typeof endpointUrl !== "string" || endpointUrl.trim() === "") {
    res.status(400).json({
      error: "input_required",
      fields: [
        {
          name: "endpoint_url",
          type: "string",
          description: "full https URL of your own service endpoint",
        },
      ],
      notice: NOTICE,
    });
    return;
  }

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
