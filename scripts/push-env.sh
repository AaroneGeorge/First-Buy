#!/usr/bin/env bash
# Push the local .env to Vercel Production. Run after `vercel link`.
#   bash scripts/push-env.sh
#
# Parses .env with dotenv semantics (strips inline " #…" comments and surrounding
# quotes), skips empty values and dev-only flags, and pipes each value into
# `vercel env add <KEY> production` (value read from stdin, no trailing newline).
#
# Re-running: Vercel refuses to add a key that already exists. To overwrite,
# `vercel env rm <KEY> production -y` first (or run scripts/push-env.sh after a
# fresh link). Never prints secret values.
set -euo pipefail
cd "$(dirname "$0")/.."
ENVFILE="${1:-.env}"
[ -f "$ENVFILE" ] || { echo "no $ENVFILE"; exit 1; }

# Dev/eval-only vars that must NEVER go to prod.
SKIP=" PAYMENT_BYPASS BUYER_MOCK SSRF_ALLOW_PRIVATE DOTENV_DISABLE PORT EVAL_PORT EVM_PRIVATE_KEY "

pushed=0
while IFS= read -r raw || [ -n "$raw" ]; do
  line="$(printf '%s' "$raw" | sed -e 's/^[[:space:]]*//')"
  case "$line" in ''|'#'*) continue;; esac
  key="${line%%=*}"
  key="$(printf '%s' "$key" | tr -d '[:space:]')"
  [ "$key" = "$line" ] && continue                 # no '=' → skip
  val="${line#*=}"
  # strip surrounding quotes OR an inline " #..." comment on unquoted values
  case "$val" in
    \"*\") val="${val%\"}"; val="${val#\"}";;
    \'*\') val="${val%\'}"; val="${val#\'}";;
    *" #"*) val="${val%% #*}";;
  esac
  val="$(printf '%s' "$val" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  [ -z "$val" ] && continue                         # empty value → skip
  case "$SKIP" in *" $key "*) echo "  skip  $key (dev-only)"; continue;; esac

  echo "  add   $key"
  printf '%s' "$val" | vercel env add "$key" production >/dev/null 2>&1 \
    && pushed=$((pushed+1)) \
    || echo "        ! failed (already exists? rm it first: vercel env rm $key production -y)"
done < "$ENVFILE"

echo "pushed $pushed var(s) to Production."
echo "Verify:  vercel env ls production"
