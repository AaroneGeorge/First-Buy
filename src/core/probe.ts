import { guardedFetch, FetchError, GuardError } from "./ssrf.js";

/**
 * Unpaid 402 probe. One POST to the target with an empty JSON body, decoding
 * the x402 v2 `PAYMENT-REQUIRED` header (base64 JSON) and, as a fallback,
 * detecting a legacy v1 challenge carried in the response body.
 *
 * This is exactly the shape of the marketplace's own review probe
 * (`curl -i -X POST <endpoint>`) — harmless and honest.
 */

const PAYMENT_REQUIRED_HEADER = "payment-required";
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

export interface ProbeResult {
  reachable: boolean;
  http_status: number | null;
  latency_ms: number;
  timed_out: boolean;
  content_type: string | null;
  payment_required_header_present: boolean;
  payment_required_header_raw: string | null;
  header_decode_failed: boolean;
  challenge_from_header: any | null;
  body_json: any | null;
  body_text: string;
  error: string | null;
}

function decodeBase64Json(raw: string): any | null {
  try {
    const json = Buffer.from(raw.trim(), "base64").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Probe a target endpoint. GuardError (private_address / invalid_url) propagates
 * to the caller (→ 400). Everything else — DNS miss, timeout, refused — resolves
 * to a `reachable:false` result (a finding, not an error).
 */
export async function probe(url: URL, timeoutMs = 8000): Promise<ProbeResult> {
  const base: ProbeResult = {
    reachable: false,
    http_status: null,
    latency_ms: 0,
    timed_out: false,
    content_type: null,
    payment_required_header_present: false,
    payment_required_header_raw: null,
    header_decode_failed: false,
    challenge_from_header: null,
    body_json: null,
    body_text: "",
    error: null,
  };

  const started = Date.now();
  let result;
  try {
    result = await guardedFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": CHROME_UA,
      },
      body: "{}",
      timeoutMs,
      maxRedirects: 3,
    });
  } catch (e) {
    base.latency_ms = Date.now() - started;
    if (e instanceof GuardError) throw e; // private_address / invalid_url → handler 400
    if (e instanceof FetchError) {
      base.timed_out = e.code === "timeout";
      base.error = e.message;
      return base;
    }
    base.error = (e as Error)?.message ?? String(e);
    return base;
  }

  const res = result.response;
  base.reachable = true;
  base.http_status = res.status;
  base.content_type = res.headers.get("content-type");

  const hdr = res.headers.get(PAYMENT_REQUIRED_HEADER);
  if (hdr) {
    base.payment_required_header_present = true;
    base.payment_required_header_raw = hdr;
    const decoded = decodeBase64Json(hdr);
    if (decoded === null) base.header_decode_failed = true;
    else base.challenge_from_header = decoded;
  }

  // Read the body (bounded) for legacy v1 challenge detection.
  let text = "";
  try {
    text = await res.text();
  } catch {
    /* ignore body read errors */
  }
  base.body_text = text.slice(0, 8192);
  base.latency_ms = Date.now() - started;
  try {
    base.body_json = JSON.parse(text);
  } catch {
    base.body_json = null;
  }

  return base;
}
