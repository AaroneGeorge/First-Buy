#!/usr/bin/env bash
# The REAL OKX.AI agent buyer path: fetch the 402, sign with the onchainos CLI
# (`payment pay-local`, exact / EIP-3009), and replay with the returned header.
# This is what marketplace buyers do — rehearse it and check pay-local's exact
# stdout format on first run (it may print more than the bare header value).
#
#   EVM_PRIVATE_KEY=0x… bash scripts/buy-cli.sh https://firstbuyer.vercel.app/preflight '{"endpoint_url":"https://firstbuyer.vercel.app/preflight"}'
set -euo pipefail
URL="${1:?usage: buy-cli.sh <url> [jsonBody]}"
BODY="${2:-{}}"

echo "1) fetching 402 challenge from $URL"
PAYLOAD=$(curl -si -X POST "$URL" -H 'Content-Type: application/json' -d "$BODY" \
          | grep -i '^payment-required:' | sed 's/^[^:]*: *//' | tr -d '\r')
[ -n "$PAYLOAD" ] || { echo "no PAYMENT-REQUIRED header returned"; exit 1; }
echo "   challenge: $(echo "$PAYLOAD" | base64 -d | jq -c '.accepts[0] | {network,payTo,maxAmountRequired,asset}')"

echo "2) signing with onchainos payment pay-local"
# NOTE: verify the exact output on first run; adjust the extraction if pay-local
# decorates the header value.
SIG=$(EVM_PRIVATE_KEY="${EVM_PRIVATE_KEY:?set EVM_PRIVATE_KEY}" \
      onchainos payment pay-local --payload "$PAYLOAD")

echo "3) replaying with PAYMENT-SIGNATURE"
curl -si -X POST "$URL" -H 'Content-Type: application/json' \
     -H "PAYMENT-SIGNATURE: $SIG" -d "$BODY" | sed 's/^/   /'
