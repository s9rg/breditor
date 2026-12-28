# The approved MinIO release built from source, for machines that cannot pull minio/minio: Docker
# Hub no longer serves it (2026-12-28). The pseudo-version is release RELEASE.2025-09-07T16-13-09Z,
# commit 07c3a429bfed, as in the pinned image; Go verifies it against the public checksum database.
# A test fixture: nothing from it is shipped.
FROM docker.io/library/golang:1.24-bookworm@sha256:1a6d4452c65dea36aac2e2d606b01b4a029ec90cc1ae53890540ce6173ea77ac AS build
RUN CGO_ENABLED=0 go install -trimpath github.com/minio/minio@v0.0.0-20250907161309-07c3a429bfed

FROM docker.io/library/debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c
COPY --from=build /go/bin/minio /usr/local/bin/minio
ENTRYPOINT ["/usr/local/bin/minio"]
