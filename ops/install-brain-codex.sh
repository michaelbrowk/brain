#!/usr/bin/env bash
# Adds the Codex service to a systemd install of Brain, or brings its two
# units up to date. Run as root from the release that is live:
#
#   sudo bash /opt/brain/current/ops/bin/install-brain-codex.sh
#
# Nothing is downloaded and nobody is signed in here: that is the Connect
# button in Settings. The Docker install has this service already.
set -Eeuo pipefail
umask 022

die() { echo "install-brain-codex: $*" >&2; exit 1; }

[[ $# == 0 ]] || die "takes no arguments"
[[ "$EUID" == 0 ]] || die "run it as root"
for command in curl getent install systemctl; do
  command -v "$command" >/dev/null || die "$command is required"
done
getent group brain >/dev/null || die "there is no brain group: install Brain first (docs/operations.md)"

release="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
[[ "$(dirname "$release")" == /opt/brain/releases ]] || die "run the copy inside /opt/brain/current"
[[ -f /opt/brain/current/codex-service/main.mjs ]] || die "the live release has no Codex service: update Brain first"

units=(brain-codex.service brain-codex.socket)
for unit in "${units[@]}"; do
  [[ -f "$release/ops/systemd/$unit" ]] || die "$unit is missing from $release"
done
for unit in "${units[@]}"; do
  install -o root -g root -m 0644 "$release/ops/systemd/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl stop brain-codex.service
systemctl enable brain-codex.socket
systemctl restart brain-codex.socket

curl --silent --show-error --fail --max-time 20 \
  --unix-socket /run/brain-codex/brain-codex.sock http://brain-codex/v1/status >/dev/null ||
  die "the service did not answer: journalctl -u brain-codex.service"
echo "Codex is ready. Open Brain, Settings, Connections, and press Connect."
