# syntax=docker/dockerfile:1
# Reference container image for the Breditor document relay (`serve-documents`).
# An example to adapt, not a published image: see docs/PRIVATE_RELAY_DEPLOYMENT.md
# ("Host confinement"). Checked by scripts/relay-deploy-examples.test.mjs.
#
# Build from the repository root (Dockerfile.dockerignore keeps build output out of the context):
#   docker build -f experiments/relay/deploy/Dockerfile -t breditor-relay:local .
# Run with compose.yaml, or with the equivalent flags:
#   docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges:true \
#     --user 65532:65532 --pids-limit 512 --memory 4g --tmpfs /tmp:rw,noexec,nosuid,size=16m \
#     -v /srv/breditor/config:/etc/breditor:ro -v breditor-rooms:/var/lib/breditor \
#     -v breditor-logs:/var/log/breditor -p 8443:8443 breditor-relay:local
#
# The base images below are only referenced here; they are not part of this repository and
# carry their own licences. Pin both by digest (`image@sha256:...`) in a real build.
ARG RUST_IMAGE=docker.io/library/rust:1.98.0-slim-bookworm
ARG RUNTIME_IMAGE=gcr.io/distroless/cc-debian12:nonroot

FROM ${RUST_IMAGE} AS build
# Use the image's toolchain rather than installing the repository's (wasm and lint components).
ENV RUSTUP_TOOLCHAIN=1.98.0 CARGO_INCREMENTAL=0
WORKDIR /src
COPY . .
RUN cargo build --locked --release --features server \
      --manifest-path experiments/relay/Cargo.toml --bin breditor-collab-relay \
 && install -D -m 0755 experiments/relay/target/release/breditor-collab-relay /out/usr/local/bin/breditor-collab-relay \
 && install -d -m 0700 /out/var/lib/breditor/rooms /out/var/log/breditor

FROM ${RUNTIME_IMAGE}
# The binary is root-owned and read-only to the relay user; only the state directories are its own.
COPY --from=build /out/usr/local/bin/breditor-collab-relay /usr/local/bin/breditor-collab-relay
COPY --from=build --chown=65532:65532 /out/var/lib/breditor /var/lib/breditor
COPY --from=build --chown=65532:65532 /out/var/log/breditor /var/log/breditor
USER 65532:65532
VOLUME ["/var/lib/breditor", "/var/log/breditor"]
EXPOSE 8443
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/local/bin/breditor-collab-relay"]
# A wildcard address is non-loopback, so the relay requires TLS and --public for it.
CMD ["serve-documents", "/var/lib/breditor/rooms", "/etc/breditor/auth.json", "/etc/breditor/api.json", "[::]:8443", "--identity", "/etc/breditor/identity.json", "--tls-cert", "/etc/breditor/tls/chain.pem", "--tls-key", "/etc/breditor/tls/key.pem", "--public", "--operations", "/etc/breditor/operations.json"]
