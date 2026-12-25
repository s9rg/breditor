# Disposable systemd host for booting experiments/relay/deploy/breditor-relay.service in a
# container (scripts/relay-deploy-dry-run.mjs). A test fixture, not a deployment image: it runs
# privileged, so Docker's own seccomp profile and capability drop do not apply inside it.
# The only download is systemd and procps (kill, ps: a standard server install has both) from the
# Debian archive.
# systemd-binfmt is masked: in a privileged container /proc/sys/fs/binfmt_misc is the Docker VM's
# table, and systemd-binfmt.service flushes it at boot, removing Docker Desktop's Rosetta and QEMU
# handlers (every later foreign-architecture exec in any container fails with "exec format error").
ARG BASE_IMAGE=docker.io/library/debian:bookworm-slim
FROM ${BASE_IMAGE}
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends systemd systemd-sysv procps \
 && rm -rf /var/lib/apt/lists/* \
 && systemctl mask systemd-firstboot.service systemd-udevd.service systemd-modules-load.service \
      sys-kernel-debug.mount sys-kernel-tracing.mount getty.target console-getty.service \
      systemd-binfmt.service proc-sys-fs-binfmt_misc.automount proc-sys-fs-binfmt_misc.mount
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
