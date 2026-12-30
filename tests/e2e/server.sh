#!/usr/bin/env bash
# Starts or stops a throwaway Jellyfin for the tests.
#   DATA=<empty dir> IMAGE=jellyfin/jellyfin:12.4 server.sh start|stop     (Docker)
#   DATA=<empty dir> ROOTFS=<unpacked image>      server.sh start|stop     (no Docker)
set -euo pipefail
: "${DATA:?}"
mkdir -p "$DATA/config" "$DATA/cache"
case "$1" in
  start)
    if [ -n "${ROOTFS:-}" ]; then
      J="$ROOTFS/jellyfin"
      SSL_CERT_FILE="$DATA/certs/bundle.pem" \
        nohup "$J/jellyfin" --datadir "$DATA/config" --cachedir "$DATA/cache" --configdir "$DATA/config/config" \
        --logdir "$DATA/config/log" --webdir "$J/jellyfin-web" --ffmpeg "$(command -v ffmpeg)" \
        >> "$DATA/server.log" 2>&1 &
      echo $! > "$DATA/pid"
    else
      docker run -d --name suggestion-box-test --network host --user "$(id -u):$(id -g)" \
        -v "$DATA/config:/config" -v "$DATA/cache:/cache" -v "$DATA/certs:/certs:ro" \
        -e SSL_CERT_FILE=/certs/bundle.pem "${IMAGE:?}" > /dev/null
    fi ;;
  stop)
    if [ -n "${ROOTFS:-}" ]; then
      P="$(cat "$DATA/pid")"; kill "$P" 2>/dev/null || true
      for _ in $(seq 60); do kill -0 "$P" 2>/dev/null || exit 0; sleep .5; done
      echo "Jellyfin did not stop" >&2; exit 1
    else
      docker logs suggestion-box-test >> "$DATA/server.log" 2>&1
      docker stop -t 30 suggestion-box-test > /dev/null && docker rm suggestion-box-test > /dev/null
    fi ;;
esac
