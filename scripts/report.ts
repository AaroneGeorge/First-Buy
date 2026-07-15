/**
 * Reply-challenge helper. Runs a REAL paid /preflight (0.01 USDT from the hot
 * wallet) against a given endpoint via our own live service, then prints a
 * tweet-ready readiness report. Dogfoods the product — every run is a real
 * paid order — and makes the X reply-challenge a one-liner.
 *
 *   npm run report -- https://someones-endpoint.example/api
 *
 * Env: BUYER_PRIVATE_KEY (from .env via loadenv). Optional PREFLIGHT_URL to
 * override the default https://firstbuyer.vercel.app/preflight.
 */
import "../src/lib/loadenv.js";
import { wrapFetchWithPaymentFromConfig } from "@okxweb3/app-x402-fetch";
import { ExactEvmScheme, toClientEvmSigner } from "@okxweb3/app-x402-evm";
import { privateKeyToAccount } from "viem/accounts";

const target = process.argv[2];
if (!target || !/^https?:\/\//.test(target)) {
  console.error("usage: npm run report -- <endpoint-url>");
  process.exit(1);
}
const PREFLIGHT = process.env.PREFLIGHT_URL ?? "https://firstbuyer.vercel.app/preflight";
const pk = process.env.BUYER_PRIVATE_KEY;
if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
  console.error("BUYER_PRIVATE_KEY (0x + 64 hex) required in .env");
  process.exit(1);
}

const USDT0 = "0x779ded0c9e1022225f8e0630b35a9b54be713736";
const scheme = new ExactEvmScheme(toClientEvmSigner(privateKeyToAccount(pk as `0x${string}`)));
const paidFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:*", client: scheme as any }],
} as any);

const res = await paidFetch(PREFLIGHT, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ endpoint_url: target }),
});
if (res.status !== 200) {
  console.error(`paid /preflight returned ${res.status} — not charged. Body:`, (await res.text()).slice(0, 300));
  process.exit(1);
}
const r: any = await res.json();
const host = (() => { try { return new URL(target).host; } catch { return target; } })();

function line(s: string) { console.log(s); }
console.log("\n───────── paste-ready report ─────────");
if (!r.reachable) {
  line(`⚠️ FirstBuyer preflight — endpoint didn't respond`);
  line(`Your URL didn't answer an unpaid POST within 8s. Check it's deployed, public, and https. Reply when it's up and I'll rerun. #OKXAI`);
} else if (r.verdict === "ready") {
  const c = r.challenge ?? {};
  const asset = String(c.asset ?? "").toLowerCase() === USDT0 ? "USDT0" : (c.asset ?? "?");
  const price = c.price_usdt != null ? `$${c.price_usdt}` : "?";
  line(`✅ FirstBuyer preflight — READY (${r.score})`);
  line(`network ${c.network ?? "?"} · asset ${asset} · price ${price}`);
  line(`402 + PAYMENT-REQUIRED header ✓ · payTo ✓ · maxTimeoutSeconds ✓ · exact scheme ✓`);
  line(`You're set for buyers. Ship it. #OKXAI`);
} else {
  const fails = (r.checks ?? []).filter((c: any) => !c.pass && !c.informational);
  line(`⚠️ FirstBuyer preflight — NOT READY (${r.score})`);
  for (const c of fails.slice(0, 4)) {
    line(`✗ ${c.name}${c.fix ? ` → ${c.fix}` : ""}`);
  }
  if (fails.length > 4) line(`…and ${fails.length - 4} more (full report on request)`);
  line(`Fix those and you'll pass review. Rerun anytime. #OKXAI`);
}
console.log("──────────────────────────────────────");
console.log(`(host: ${host} · reachable: ${r.reachable} · verdict: ${r.verdict} · ${r.latency_ms}ms)`);
