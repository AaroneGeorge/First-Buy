/**
 * Buyer-side E2E + usage seeding. Uses app-x402-fetch + a viem local account to
 * really pay one of our endpoints on X Layer. The buyer pays no gas (EIP-3009
 * signature only; the facilitator broadcasts).
 *
 * Usage:
 *   EVM_PRIVATE_KEY=0x… npx tsx scripts/buy.ts https://firstbuyer.vercel.app/preflight '{"endpoint_url":"https://firstbuyer.vercel.app/preflight"}'
 *   EVM_PRIVATE_KEY=0x… npx tsx scripts/buy.ts https://firstbuyer.vercel.app/shop     '{"endpoint_url":"https://example.com/api"}'
 */
import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@okxweb3/app-x402-fetch";
import { ExactEvmScheme, toClientEvmSigner } from "@okxweb3/app-x402-evm";
import { privateKeyToAccount } from "viem/accounts";

const url = process.argv[2];
if (!url) {
  console.error("usage: EVM_PRIVATE_KEY=0x… tsx scripts/buy.ts <url> [jsonBody]");
  process.exit(1);
}
const pk = process.env.EVM_PRIVATE_KEY;
if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
  console.error("EVM_PRIVATE_KEY (0x + 64 hex) required");
  process.exit(1);
}
const bodyArg = process.argv[3] ?? "{}";

const account = privateKeyToAccount(pk as `0x${string}`);
const scheme = new ExactEvmScheme(toClientEvmSigner(account));
const paidFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: "eip155:*", client: scheme as any }],
} as any);

console.log(`Buyer ${account.address} paying ${url} …`);
const res = await paidFetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: bodyArg,
});
console.log("HTTP", res.status);
const text = await res.text();
try {
  console.log(JSON.stringify(JSON.parse(text), null, 2));
} catch {
  console.log(text.slice(0, 2000));
}
const pr = res.headers.get("payment-response");
if (pr) {
  try {
    console.log("PAYMENT-RESPONSE:", decodePaymentResponseHeader(pr));
  } catch {
    console.log("PAYMENT-RESPONSE (raw):", pr);
  }
}
