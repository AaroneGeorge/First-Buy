#!/usr/bin/env bash
# Mirror of the marketplace review probe: free 200 GET / contrast + paid 402
# challenge with a decodable base64 PAYMENT-REQUIRED header on both paid routes.
# Run against every deploy.  Usage: selfcheck.sh https://firstbuyer.vercel.app
set -euo pipefail
BASE="${1:?usage: selfcheck.sh https://host}"

code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] || { echo "FAIL: GET / -> $code (want 200)"; exit 1; }
echo "OK   GET /            -> 200"

hcode=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/healthz")
[ "$hcode" = 200 ] || { echo "FAIL: GET /healthz -> $hcode (want 200)"; exit 1; }
echo "OK   GET /healthz     -> 200"

for p in preflight shop; do
  hdrs=$(curl -si -X POST "$BASE/$p" -H 'Content-Type: application/json' -d '{}')
  echo "$hdrs" | head -1 | grep -q ' 402' \
    || { echo "FAIL: POST /$p not 402"; echo "$hdrs" | head -1; exit 1; }
  req=$(echo "$hdrs" | grep -i '^payment-required:' | sed 's/^[^:]*: *//' | tr -d '\r')
  [ -n "$req" ] || { echo "FAIL: no PAYMENT-REQUIRED header on /$p"; exit 1; }
  echo "$req" | base64 -d | jq -e '.accepts[0] | .network and .payTo and .asset and .maxTimeoutSeconds' >/dev/null \
    || { echo "FAIL: /$p challenge missing required accepts fields"; exit 1; }
  summary=$(echo "$req" | base64 -d | jq -c '.accepts[0] | {network, amount: (.maxAmountRequired // .amount), payTo, asset, maxTimeoutSeconds}')
  echo "OK   POST /$p -> 402  $summary"
done

echo "SELF-CHECK PASSED"
