#!/bin/bash
# BREDITOR_REHEARSAL_BACKUP_COMMAND for the Docker stand-in (scripts/remote-rehearsal-docker/run.mjs):
# a cold backup of the fenced rooms directory to S3-compatible object storage.
#
# The driver runs it while the relay is stopped and fenced, with BREDITOR_REHEARSAL_ROOMS_DIR and
# BREDITOR_REHEARSAL_BACKUP_TARGET (a fresh local directory for this cut, outside the rooms
# filesystem). It streams one tar archive of the rooms directory (numeric owners, modes, symlinks)
# to s3://$BREDITOR_REHEARSAL_S3_BUCKET/<run>/rooms.tar with the AWS CLI, then reads the object
# back and requires its size and SHA-256 to match what was sent. The local target keeps only a
# small pointer file (object key, size, SHA-256); the backup bytes live in the object store.
set -euo pipefail
: "${BREDITOR_REHEARSAL_ROOMS_DIR:?}" "${BREDITOR_REHEARSAL_BACKUP_TARGET:?}"
: "${BREDITOR_REHEARSAL_S3_ENDPOINT:?}" "${BREDITOR_REHEARSAL_S3_BUCKET:?}"
s3() { aws --endpoint-url "$BREDITOR_REHEARSAL_S3_ENDPOINT" "$@"; }
key="$(basename "$BREDITOR_REHEARSAL_BACKUP_TARGET")/rooms.tar"
pointer="$BREDITOR_REHEARSAL_BACKUP_TARGET/object.json"
mkdir -p "$BREDITOR_REHEARSAL_BACKUP_TARGET"
spool=$(mktemp -d "$BREDITOR_REHEARSAL_BACKUP_TARGET/.spool.XXXXXX")
trap 'rm -rf "$spool"' EXIT

# Archive once to the spool (off the rooms filesystem) so the digest and the upload see the same bytes.
tar --create --numeric-owner --format=posix --file "$spool/rooms.tar" --directory "$BREDITOR_REHEARSAL_ROOMS_DIR" .
sync -f "$spool/rooms.tar"
sha=$(sha256sum "$spool/rooms.tar" | cut -d' ' -f1)
size=$(stat -c %s "$spool/rooms.tar")
s3 s3 cp --only-show-errors "$spool/rooms.tar" "s3://$BREDITOR_REHEARSAL_S3_BUCKET/$key" --metadata "sha256=$sha"

# Read back from the object store and check before declaring the backup taken.
remote_size=$(s3 s3api head-object --bucket "$BREDITOR_REHEARSAL_S3_BUCKET" --key "$key" --query ContentLength --output text)
remote_sha=$(s3 s3 cp --only-show-errors "s3://$BREDITOR_REHEARSAL_S3_BUCKET/$key" - | sha256sum | cut -d' ' -f1)
if [ "$remote_size" != "$size" ] || [ "$remote_sha" != "$sha" ]; then
  echo "backup-to-s3: object $key read back as $remote_size bytes, sha256 $remote_sha; sent $size bytes, sha256 $sha" >&2
  exit 1
fi
printf '{"bucket":"%s","key":"%s","bytes":%s,"sha256":"%s"}\n' "$BREDITOR_REHEARSAL_S3_BUCKET" "$key" "$size" "$sha" > "$pointer.next"
sync -f "$pointer.next"
mv "$pointer.next" "$pointer"
sync -f "$BREDITOR_REHEARSAL_BACKUP_TARGET"
echo "backup-to-s3: s3://$BREDITOR_REHEARSAL_S3_BUCKET/$key ($size bytes, sha256 $sha)" >&2
