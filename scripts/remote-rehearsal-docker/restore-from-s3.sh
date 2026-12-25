#!/bin/bash
# BREDITOR_REHEARSAL_RESTORE_COMMAND for the Docker stand-in (scripts/remote-rehearsal-docker/run.mjs):
# restores the wiped rooms directory from the object written by backup-to-s3.sh.
#
# The driver runs it with the relay stopped and the rooms directory empty. It downloads the object
# named in the cut's pointer file to a spool outside the rooms filesystem, refuses it unless its
# size and SHA-256 match the pointer, and extracts it as root with numeric owners and modes. The
# driver then requires the restored tree to match the backup-time inventory before starting the relay.
set -euo pipefail
: "${BREDITOR_REHEARSAL_ROOMS_DIR:?}" "${BREDITOR_REHEARSAL_BACKUP_TARGET:?}"
: "${BREDITOR_REHEARSAL_S3_ENDPOINT:?}"
s3() { aws --endpoint-url "$BREDITOR_REHEARSAL_S3_ENDPOINT" --only-show-errors "$@"; }
pointer="$BREDITOR_REHEARSAL_BACKUP_TARGET/object.json"
field() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]))' "$pointer" "$1"; }
bucket=$(field bucket); key=$(field key); size=$(field bytes); sha=$(field sha256)
if [ -n "$(ls -A "$BREDITOR_REHEARSAL_ROOMS_DIR")" ]; then
  echo "restore-from-s3: $BREDITOR_REHEARSAL_ROOMS_DIR is not empty" >&2
  exit 1
fi
spool=$(mktemp -d "$BREDITOR_REHEARSAL_BACKUP_TARGET/.spool.XXXXXX")
trap 'rm -rf "$spool"' EXIT
s3 s3 cp "s3://$bucket/$key" "$spool/rooms.tar"
got_size=$(stat -c %s "$spool/rooms.tar")
got_sha=$(sha256sum "$spool/rooms.tar" | cut -d' ' -f1)
if [ "$got_size" != "$size" ] || [ "$got_sha" != "$sha" ]; then
  echo "restore-from-s3: object $key is $got_size bytes, sha256 $got_sha; the backup was $size bytes, sha256 $sha" >&2
  exit 1
fi
tar --extract --numeric-owner --same-permissions --same-owner --file "$spool/rooms.tar" --directory "$BREDITOR_REHEARSAL_ROOMS_DIR"
sync -f "$BREDITOR_REHEARSAL_ROOMS_DIR"
find "$BREDITOR_REHEARSAL_ROOMS_DIR" -exec sync {} +
echo "restore-from-s3: restored s3://$bucket/$key ($size bytes, sha256 $sha)" >&2
