#!/bin/sh
set -eu

# A previous launcher may have exported yesterday's Wi-Fi address.
unset TUNNEL_EDGE_BIND_ADDRESS
if [ -n "${HIKARI_TUNNEL_BIND_ADDRESS:-}" ]; then
    export TUNNEL_EDGE_BIND_ADDRESS="$HIKARI_TUNNEL_BIND_ADDRESS"
fi

# cloudflared owns reconnect/backoff. Use its process as the supervised child.
# A named local config may specify the tunnel itself, or pass its UUID as $1.
set -- run "$@"
if [ -n "${HIKARI_TUNNEL_CONFIG:-}" ]; then
    set -- --config "$HIKARI_TUNNEL_CONFIG" "$@"
fi
exec cloudflared tunnel --no-autoupdate --metrics "${HIKARI_TUNNEL_METRICS_ADDR:-127.0.0.1:3311}" "$@"
