# FirstBuyer

A test customer for agent-service sellers on the OKX.AI agent marketplace.
Two paid A2MCP services + free docs, one Express 5 function on Vercel.

- **`POST /preflight`** (0.01 USDT) — deterministic x402 compliance report for
  your own endpoint's payment challenge. No LLM, ~zero cost, fast. Returns a
  pass/fail check per rule with a fix.
- **`POST /shop`** (0.1 USDT) — really pays your endpoint on X Layer from a hot
  wallet (hard cap 0.05 USDT/call), grades the delivered response with an LLM
  rubric, and issues a rendered **First Sale certificate** carrying the outbound
  tx hash.
- **`GET /`** / **`GET /healthz`** — free (200).

> Every seller needs a first buyer. This is one. It can buy from itself.

## Layout

```
src/index.ts            Express app (default export = Vercel entrypoint)
src/payment.ts          sell-side x402 wiring (lazy init, syncSettle)
src/routes/{info,preflight,shop}.ts
src/core/ssrf.ts        https-only, DNS-resolve, private-range block, IP-pinned fetch, manual redirects
src/core/probe.ts       unpaid 402 probe + PAYMENT-REQUIRED base64 decode
src/core/checks.ts      the deterministic rulebook (13 scored checks)
src/core/buyer.ts       app-x402-fetch + viem, single signed attempt, spend cap
src/core/rubric.ts      one LLM grade call (NIM Kimi K2.5 → Gemini)
src/core/certificate.ts First Sale SVG (+ optional PNG)
src/lib/{deadline,breaker,schemas,llm}.ts
scripts/{selfcheck.sh,buy.ts,buy-cli.sh,make-avatar.ts}
test/fixtures.ts        13 deliberately misbehaving endpoints
eval/run.ts             fixture matrix assertions
assets/avatar.png       512×512 listing avatar (generated; replaceable)
```

## Invariants (never violate)

1. Unpaid `POST /preflight` and `POST /shop` return **402 with a base64
   `PAYMENT-REQUIRED` header** (the marketplace review probe). No pre-payment
   400/503 middleware.
2. The caller pays for `/shop` **only if a signed purchase attempt was actually
   sent to the target**. Every failure before that point is ≥400 (the x402
   middleware settles only on 2xx). After the attempt: always 200 with an honest
   report.
3. The hot wallet never spends without all guards: SSRF clearance, price ≤
   `SPEND_CAP_USDT`, target is not our own `/shop`, exactly one attempt, no
   retries. `BUYER_PRIVATE_KEY` is a production secret — never log/commit.
4. Never fetch a caller URL before payment verification.
5. The certificate carries the **outbound** tx hash (FirstBuyer→target). The
   caller's own payment hash is unknowable in the handler — never in the body.

## Local development

```bash
npm install
cp .env.example .env      # fill in keys (or use bypasses below)

# Fixture matrix (no keys needed — uses dev-only bypasses):
npm run eval              # expect 13/13 + "FIXTURE MATRIX PASSED"

# Boot handlers without payments (dev/eval bypass):
PAYMENT_BYPASS=1 npm run dev
curl -s -X POST localhost:4000/preflight -d '{"endpoint_url":"https://example.com/"}' -H content-type:application/json

# Type check:
npm run typecheck
```

Dev/eval-only env flags (**never set in prod**): `PAYMENT_BYPASS=1` (skip x402
middleware), `BUYER_MOCK=1` (simulate a paid replay without spending),
`SSRF_ALLOW_PRIVATE=1` (allow http/localhost so fixtures are reachable).

## Deploy (X Layer mainnet from the first prod deploy)

1. Set env in Vercel (see `.env.example`): OKX facilitator keys, `PAY_TO`,
   `X402_NETWORK=eip155:196`, prices, `BUYER_PRIVATE_KEY`, `SPEND_CAP_USDT=0.05`,
   NIM/Gemini keys.
2. `vercel deploy --prod` (project name `firstbuyer` → `https://firstbuyer.vercel.app`).
   Settings → Deployment Protection: **Production must be public**.
3. `bash scripts/selfcheck.sh https://firstbuyer.vercel.app` (needs `curl`, `jq`,
   `base64`) — asserts free 200 + paid 402 with a decodable `PAYMENT-REQUIRED`
   header on both routes.
4. One real mainnet self-shop (the ouroboros demo shot):
   `EVM_PRIVATE_KEY=0x… npx tsx scripts/buy.ts https://firstbuyer.vercel.app/shop '{"endpoint_url":"https://firstbuyer.vercel.app/preflight","body":{"endpoint_url":"https://firstbuyer.vercel.app/shop"}}'`
   — FirstBuyer's hot wallet buys a preflight of itself, from itself. The nested
   `body` is forwarded to the target: `/preflight` needs its own `endpoint_url`,
   so omitting it yields a 400 delivery and no certificate. Confirm the tx on OKLink.

> With absent/invalid OKX keys the paid routes return 500 (facilitator init
> fails) instead of 402 — valid keys are required for the 402 contract. This is
> verified against the live deploy in the selfcheck (GATE B), not locally.

## Package pins (do not bump)

`@okxweb3/app-x402-{core,evm,express}@0.2.0` exactly (core 0.2.1 creates a second
core copy and breaks `instanceof` in the middleware). `app-x402-fetch@0.1.2`
carries a nested core 0.1.2 for the buyer side; the two cores share no object
instances (verified: `node_modules/@okxweb3/app-x402-core` = 0.2.0, nested under
`app-x402-fetch` = 0.1.2). The buyer bridges the version boundary with a cast.
