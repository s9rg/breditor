#!/bin/bash
# Installs the relay in the disposable systemd host exactly as the reference unit's header
# describes (experiments/relay/deploy/breditor-relay.service), starts it with systemctl and creates
# the backup bucket. Run by scripts/remote-rehearsal-docker/run.mjs as root inside the host:
#
#   setup-target.sh ADDRESS
#
# Inputs (read-only mounts): /opt/breditor/bin (the relay built for the run's architecture from
# the commit under test), /opt/breditor/src (that commit's checkout, for the unit file) and
# /opt/harness (these scripts). The only change to the unit is the documented one: replace
# 10.0.0.5:8443 with the address to serve.
set -euo pipefail
address=${1:?usage: setup-target.sh ADDRESS}
: "${BREDITOR_REHEARSAL_S3_ENDPOINT:?}" "${BREDITOR_REHEARSAL_S3_BUCKET:?}"
for _ in $(seq 1 120); do
  state=$(systemctl is-system-running 2>/dev/null || true)
  case "$state" in running|degraded) break ;; esac
  sleep 0.5
done
echo "systemd: $state" >&2
useradd --system --no-create-home --shell /usr/sbin/nologin breditor
install -o root -g root -m 0755 /opt/breditor/bin/breditor-collab-relay /usr/local/bin/breditor-collab-relay
install -d -o root -g breditor -m 0750 /etc/breditor /etc/breditor/tls
node /opt/harness/make-config.mjs "$address" /etc/breditor /root/rehearsal
sed "s/10\\.0\\.0\\.5:8443/${address}:8443/" /opt/breditor/src/experiments/relay/deploy/breditor-relay.service \
  > /etc/systemd/system/breditor-relay.service
# amd64 only (BREDITOR_REHEARSAL_ROSETTA_DROPIN=1): Docker Desktop's Rosetta reads
# /proc/sys/vm/mmap_min_addr and translates x86-64 code at run time, which ProcSubset=pid,
# ProtectKernelTunables=yes and MemoryDenyWriteExecute=yes forbid. This stand-in-only drop-in lifts
# exactly those three; a real x86-64 host has no Rosetta and keeps the unit as it is.
if [ "${BREDITOR_REHEARSAL_ROSETTA_DROPIN:-}" = 1 ]; then
  install -d -m 0755 /etc/systemd/system/breditor-relay.service.d
  printf '[Service]\nProcSubset=all\nProtectKernelTunables=no\nMemoryDenyWriteExecute=no\n' \
    > /etc/systemd/system/breditor-relay.service.d/rosetta-standin.conf
fi
systemctl daemon-reload
systemd-analyze verify /etc/systemd/system/breditor-relay.service
systemctl enable --now breditor-relay
for _ in $(seq 1 120); do
  if NODE_EXTRA_CA_CERTS=/root/rehearsal/ca.pem node -e 'fetch(process.argv[1]).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "https://${address}:8443/health"; then
    break
  fi
  sleep 1
done
systemctl is-active breditor-relay
aws --endpoint-url "$BREDITOR_REHEARSAL_S3_ENDPOINT" s3 mb "s3://$BREDITOR_REHEARSAL_S3_BUCKET"
