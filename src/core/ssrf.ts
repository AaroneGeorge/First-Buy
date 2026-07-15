import { lookup as dnsLookup } from "node:dns/promises";
import net from "node:net";
import { fetch as undiciFetch, Agent } from "undici";

/**
 * SSRF & loop guard.
 *
 * Invariant (CLAUDE.md #3/#4): the hot wallet — and any outbound fetch — must
 * never touch a private/reserved address, and must never fetch a caller URL
 * before payment verification (the handlers call this only post-payment).
 *
 * Defenses, in order:
 *   1. https-only, hostname present, no embedded credentials.
 *   2. DNS-resolve the hostname; EVERY resolved address must be public.
 *   3. Pin the resolved IP for the socket (custom lookup) so a DNS rebind
 *      between check and connect cannot redirect us to a private host. TLS SNI
 *      and the Host header still use the real hostname.
 *   4. Manual redirect handling — every hop is re-guarded (max 3).
 */

/**
 * DEV/EVAL ONLY escape hatch (never set in prod): allows http:// and
 * private/reserved addresses so the fixture matrix can run against localhost.
 * IP pinning and redirect re-guarding still apply.
 */
const ALLOW_PRIVATE = process.env.SSRF_ALLOW_PRIVATE === "1";

export type GuardCode = "invalid_url" | "private_address" | "too_many_redirects";

export class GuardError extends Error {
  constructor(public code: GuardCode, message: string) {
    super(message);
    this.name = "GuardError";
  }
}

/** Thrown for network-level failures (DNS miss, refused, timeout). The caller
 * treats these as "unreachable" — a finding, not a guard rejection. */
export class FetchError extends Error {
  constructor(public code: "unreachable" | "timeout", message: string) {
    super(message);
    this.name = "FetchError";
  }
}

/** Syntactic URL validation: https only, real hostname, no userinfo. */
export function parseHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new GuardError("invalid_url", "endpoint_url is not a valid URL");
  }
  if (url.protocol !== "https:" && !(ALLOW_PRIVATE && url.protocol === "http:")) {
    throw new GuardError("invalid_url", "endpoint_url must use https");
  }
  if (!url.hostname) {
    throw new GuardError("invalid_url", "endpoint_url has no host");
  }
  if (url.username || url.password) {
    throw new GuardError("invalid_url", "endpoint_url must not embed credentials");
  }
  return url;
}

// ---------- IP classification ----------

function ipv4ToInt(ip: string): number {
  const p = ip.split(".").map(Number);
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

function inRange(ipInt: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (cloud metadata 169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved (incl. 255.255.255.255)
];

function isPublicIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return !BLOCKED_V4.some(([base, bits]) => inRange(n, base, bits));
}

function isPublicIpv6(ip: string): boolean {
  const norm = ip.toLowerCase().split("%")[0]; // strip zone id
  // IPv4-mapped (::ffff:a.b.c.d) — classify by the embedded v4.
  const mapped = norm.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mapped) return isPublicIpv4(mapped[1]);
  if (norm === "::" || norm === "::1") return false; // unspecified / loopback
  const firstHextet = norm.startsWith("::") ? 0 : parseInt(norm.split(":")[0] || "0", 16);
  if (Number.isNaN(firstHextet)) return false;
  // Fail closed: only currently-allocated global unicast 2000::/3 is public.
  // This rejects ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8),
  // and anything else non-global.
  return (firstHextet & 0xe000) === 0x2000;
}

export function isPublicIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return isPublicIpv4(ip);
  if (v === 6) return isPublicIpv6(ip);
  return false;
}

interface ResolvedAddr {
  address: string;
  family: number;
}

/** Resolve a hostname and assert every returned address is public. */
async function resolvePublic(hostname: string): Promise<ResolvedAddr> {
  // A literal IP hostname: check it directly (no DNS).
  if (net.isIP(hostname)) {
    if (!ALLOW_PRIVATE && !isPublicIp(hostname)) {
      throw new GuardError("private_address", `${hostname} is a private/reserved address`);
    }
    return { address: hostname, family: net.isIP(hostname) };
  }
  let addrs: ResolvedAddr[];
  try {
    addrs = await dnsLookup(hostname, { all: true });
  } catch {
    throw new FetchError("unreachable", `DNS resolution failed for ${hostname}`);
  }
  if (addrs.length === 0) {
    throw new FetchError("unreachable", `no addresses for ${hostname}`);
  }
  if (!ALLOW_PRIVATE) {
    for (const a of addrs) {
      if (!isPublicIp(a.address)) {
        throw new GuardError(
          "private_address",
          `${hostname} resolves to a private/reserved address (${a.address})`,
        );
      }
    }
  }
  return addrs[0];
}

/** Build an undici dispatcher that always connects to the pre-resolved IP. */
function pinnedDispatcher(ip: string, family: number): Agent {
  return new Agent({
    connect: {
      // Match node dns.lookup contract for both all:true and all:false callers.
      lookup: (_hostname: string, options: any, cb: any) => {
        if (options && options.all) cb(null, [{ address: ip, family }]);
        else cb(null, ip, family);
      },
    },
  });
}

export interface GuardedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxRedirects?: number;
}

export interface GuardedFetchResult {
  response: Response;
  finalUrl: string;
  ip: string;
  redirects: number;
}

/**
 * Perform a single IP-pinned, redirect-guarded fetch. Throws GuardError for
 * guard violations and FetchError for network/timeout failures. On success the
 * returned Response body is still readable.
 */
export async function guardedFetch(
  rawUrl: string | URL,
  opts: GuardedFetchOptions,
): Promise<GuardedFetchResult> {
  const maxRedirects = opts.maxRedirects ?? 3;
  let current = typeof rawUrl === "string" ? parseHttpsUrl(rawUrl) : parseHttpsUrl(rawUrl.toString());
  let redirects = 0;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs);

  try {
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const resolved = await resolvePublic(current.hostname);
      const dispatcher = pinnedDispatcher(resolved.address, resolved.family);
      let res: Response;
      try {
        res = (await undiciFetch(current.toString(), {
          method: opts.method ?? "GET",
          headers: opts.headers,
          body: opts.body,
          redirect: "manual",
          signal: ac.signal,
          dispatcher,
        })) as unknown as Response;
      } catch (e: any) {
        if (e?.name === "AbortError" || ac.signal.aborted) {
          throw new FetchError("timeout", `request to ${current.host} timed out`);
        }
        throw new FetchError("unreachable", `request to ${current.host} failed: ${e?.message ?? e}`);
      } finally {
        dispatcher.close().catch(() => {});
      }

      const status = res.status;
      const location = res.headers.get("location");
      if (status >= 300 && status < 400 && location) {
        if (redirects >= maxRedirects) {
          throw new GuardError("too_many_redirects", `exceeded ${maxRedirects} redirects`);
        }
        redirects += 1;
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new GuardError("invalid_url", `bad redirect location: ${location}`);
        }
        current = parseHttpsUrl(next.toString()); // re-guard each hop
        // drain the redirect body so the socket can be reused/closed cleanly
        await res.arrayBuffer().catch(() => {});
        continue;
      }

      return { response: res, finalUrl: current.toString(), ip: resolved.address, redirects };
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Returns a `fetch`-compatible function locked to a single host, for handing to
 * the x402 buyer wrapper. Every call (challenge probe + paid replay) is
 * independently IP-pinned and guarded. A host mismatch (e.g. an unexpected
 * redirect to another domain injected by the wrapper) is rejected.
 */
export function createGuardedFetch(config: {
  timeoutMs: number;
  expectedHost: string;
  maxRedirects?: number;
}): typeof globalThis.fetch {
  const guarded = async (input: any, init?: any): Promise<Response> => {
    // The x402 payment wrapper calls the underlying fetch as `fetch(request)` —
    // a single Request object, no `init` — on BOTH the challenge probe and the
    // paid retry (the retry Request carries the PAYMENT-SIGNATURE header and the
    // body). Reading only `init` would drop that header and the body, so the
    // paid replay would arrive unpaid and the target would answer 402 forever.
    // Normalize both calling conventions into one Request we fully own. When a
    // Request is passed in, clone it first so consuming the body here never
    // disturbs the wrapper's own copy (it clones the same Request for the retry).
    const isReqLike =
      input && typeof input === "object" && typeof input.clone === "function" && "headers" in input;
    const req: Request = isReqLike ? new Request(input.clone(), init) : new Request(input, init);

    const url = parseHttpsUrl(req.url);
    if (url.host !== config.expectedHost) {
      throw new GuardError("invalid_url", `host ${url.host} not allowed (expected ${config.expectedHost})`);
    }
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => (headers[k] = v));
    let body: string | undefined;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const t = await req.text();
      body = t.length ? t : undefined;
    }
    const { response } = await guardedFetch(url, {
      method: req.method,
      headers,
      body,
      timeoutMs: config.timeoutMs,
      maxRedirects: config.maxRedirects ?? 3,
    });
    return response;
  };
  return guarded as unknown as typeof globalThis.fetch;
}
