#!/bin/sh
set -eu

case "${1:-}" in
    ''|--worker|--compose) ;;
    *) echo "Usage: $0 [--worker | --compose]" >&2; exit 2 ;;
esac
[ "$#" -le 1 ] || exit 2
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"

http_status() {
    code=$(curl -q -s --noproxy '*' --connect-timeout 2 --max-time 5 -o /dev/null -w '%{http_code}' "$1") || code=000
    printf '%s' "$code"
}
origin=$(http_status "${HIKARI_HEALTH_ORIGIN_URL:-http://127.0.0.1:3310/api/health}")
tunnel=$(http_status "${HIKARI_HEALTH_TUNNEL_URL:-http://127.0.0.1:3311/ready}")
ok=true
[ "$origin" = 200 ] && [ "$tunnel" = 200 ] || ok=false
worker=null
if [ "$#" -gt 0 ]; then
    mode=$1
    set -- node --conditions=react-server --import tsx scripts/journal-worker-status.ts
    if [ "$mode" = --compose ]; then
        set -- docker compose --env-file "${HIKARI_DEMO_ENV_FILE:-/etc/hikari/public-demo.env}" \
            -f deploy/public-demo/docker-compose.yml exec -T -u node hikari-app "$@"
    else
        # The native supervisor sets demo mode for its children; cron has its own environment.
        export HIKARI_PUBLIC_DEMO=1
        set -- node --env-file-if-exists=.env --env-file-if-exists=.env.local --conditions=react-server --import tsx scripts/journal-worker-status.ts
    fi
    # Emit only validated counts and public city IDs, including when the child fails.
    worker=$(python3 - "$@" <<'PY'
import json
import re
import subprocess
import sys

try:
    result = subprocess.run(sys.argv[1:], capture_output=True, timeout=45, check=True)
    status = json.loads(result.stdout)
    stale = status["storage"]["staleRunningV3Runs"]
    missing = status["missingEligibleEditions"]
    if type(stale) is not int or stale < 0 or not isinstance(missing, list) or not all(
        isinstance(place, str) and re.fullmatch(r"geonames:[0-9]{1,16}", place) for place in missing
    ):
        raise ValueError
    print(json.dumps({"staleRunningV3Runs": stale, "missingEligibleEditions": missing}))
    sys.exit(int(bool(stale or missing)))
except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
    print('{"error":"worker-status-unavailable"}')
    sys.exit(1)
PY
    ) || { ok=false; worker=${worker:-'{"error":"worker-status-unavailable"}'}; }
fi
printf '{"at":"%s","ok":%s,"originHttp":"%s","tunnelReadyHttp":"%s","worker":%s}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$ok" "$origin" "$tunnel" "$worker"
[ "$ok" = true ]
