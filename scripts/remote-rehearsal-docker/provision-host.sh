#!/bin/sh
# Provisions the disposable linux/amd64 systemd host for the Docker stand-in of the V1
# `--remote` storage restore rehearsal (scripts/remote-rehearsal-docker/run.mjs). It runs once in
# a `debian:bookworm-slim` container, which the runner then commits as a labelled local image
# (no `docker build`, so no BuildKit cache is left behind). A test fixture, not a deployment image.
#
# Downloads, all from the Debian archive: systemd and procps (the reference unit's host, as in
# experiments/relay/deploy/test/systemd.Dockerfile), ca-certificates, openssl (the run's private
# CA), git (the driver binds the source commit), awscli (the S3 client of the backup and restore
# hooks) and libstdc++6 (Node.js). Node.js itself is copied from the official `node` image by the
# runner into /opt/stage/node before this script runs.
set -eu
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  systemd systemd-sysv procps ca-certificates openssl git awscli libstdc++6
rm -rf /var/lib/apt/lists/*
install -m 0755 /opt/stage/node /usr/local/bin/node
systemctl mask systemd-firstboot.service systemd-udevd.service systemd-modules-load.service \
  sys-kernel-debug.mount sys-kernel-tracing.mount getty.target console-getty.service
# The host runs --privileged, so /proc/sys/fs/binfmt_misc is the Docker VM's own table. At boot
# systemd-binfmt.service flushes every registration there ("-1" to binfmt_misc/status), which
# removes Docker Desktop's Rosetta and QEMU handlers for the whole VM: every later x86-64 exec in
# any container fails with "exec format error" until Docker Desktop restarts. Never let it run.
systemctl mask systemd-binfmt.service proc-sys-fs-binfmt_misc.automount proc-sys-fs-binfmt_misc.mount
# The source checkout is a read-only volume owned by root; the driver runs git in it as root.
git config --system safe.directory '*'
# The packages the image holds, for the run's environment record.
dpkg-query -W -f '${Package}=${Version}\n' > /opt/packages.txt
node --version > /opt/node-version.txt
