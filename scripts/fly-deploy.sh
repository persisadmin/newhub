#!/usr/bin/env bash
# Deploy PERSIS to Fly.io.
#
#   ./scripts/fly-deploy.sh                 # set secrets from var.json, then deploy
#   ./scripts/fly-deploy.sh --secrets-only  # just refresh secrets
#
# Secrets come from the Railway export (~/projects/persis/var.json).
# Nothing here is committed; var.json stays outside the repo.
set -euo pipefail

export PATH="$HOME/.fly/bin:$PATH"
APP="${APP:-persis}"
VARS_FILE="${VARS_FILE:-$HOME/projects/persis/var.json}"

[ -f "$VARS_FILE" ] || { echo "missing $VARS_FILE"; exit 1; }

# Non-interactive auth: use fly.token next to var.json if FLY_API_TOKEN is unset.
TOKEN_FILE="${TOKEN_FILE:-$HOME/projects/persis/fly.token}"
if [ -z "${FLY_API_TOKEN:-}" ] && [ -f "$TOKEN_FILE" ]; then
  FLY_API_TOKEN="$(tr -d '\n\r' < "$TOKEN_FILE")"
  export FLY_API_TOKEN
fi

flyctl auth whoami >/dev/null 2>&1 || { echo "not logged in: run 'flyctl auth login' or create $TOKEN_FILE"; exit 1; }

# Railway export -> KEY=VALUE lines for `flyctl secrets import`.
# Skips values that are empty and anything starting with RAILWAY_.
python3 - "$VARS_FILE" <<'PY' > /tmp/persis-fly-secrets.env
import json, sys
data = json.load(open(sys.argv[1]))
for k, v in data.items():
    if k.startswith("RAILWAY_"):
        continue
    s = str(v)
    if s == "":
        continue
    print(f"{k}={s}")
PY

count=$(wc -l < /tmp/persis-fly-secrets.env)
echo "importing $count secrets into app '$APP'"
flyctl secrets import --app "$APP" --stage < /tmp/persis-fly-secrets.env

if [ "${1:-}" = "--secrets-only" ]; then
  echo "secrets staged; run 'flyctl deploy --app $APP' to apply"
  exit 0
fi

flyctl deploy --app "$APP" --ha=false