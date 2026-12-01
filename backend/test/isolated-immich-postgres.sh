#!/bin/sh
set -eu

suffix=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
case "$suffix" in *[!0-9a-f]*|'') echo "Testkennung konnte nicht erzeugt werden" >&2; exit 1 ;; esac
[ "${#suffix}" -eq 32 ] || { echo "Testkennung hat falsche Länge" >&2; exit 1; }
network="mapper-probe-$suffix"
database="mapper-probe-db-$suffix"
redis="mapper-probe-redis-$suffix"
server="mapper-probe-server-$suffix"
network_created=0
database_created=0
redis_created=0
server_created=0

cleanup() {
  status=$?
  trap - EXIT
  for item in "$server_created:$server" "$redis_created:$redis" "$database_created:$database"; do
    created=${item%%:*}
    name=${item#*:}
    if [ "$created" -eq 1 ] && docker container inspect "$name" >/dev/null 2>&1; then
      label=$(docker container inspect "$name" --format '{{ index .Config.Labels "mapper.probe" }}') || label=
      if [ "$label" != "$suffix" ]; then
        echo "Testcontainer $name hat ein unerwartetes Label" >&2
        status=1
      elif ! docker rm -f "$name" >/dev/null; then
        echo "Testcontainer $name konnte nicht entfernt werden" >&2
        status=1
      fi
    fi
  done
  if [ "$network_created" -eq 1 ]; then
    label=$(docker network inspect "$network" --format '{{ index .Labels "mapper.probe" }}') || label=
    if [ "$label" != "$suffix" ]; then
      echo "Testnetz $network fehlt oder hat ein unerwartetes Label" >&2
      status=1
    elif ! docker network rm "$network" >/dev/null; then
      echo "Testnetz $network konnte nicht entfernt werden" >&2
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
echo "Isolierte Testkennung: $suffix"

database_image=sha256:769aa218933a2edaf3bb3b51faad92406a44ea1da53c8a6bb775f88d6563abdb
redis_image=sha256:992eb34c6118138585e0d651b256e0085d1b6aaecf39dc16df5ba50cfbe1609e
server_image=sha256:fb31598c03fbb3d68f6409548ab7b18148ee651bf7d6b40e1d907308edbf0dc2
for image in "$database_image" "$redis_image" "$server_image"; do
  docker image inspect "$image" >/dev/null
done
for name in "$database" "$redis" "$server"; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    echo "Testcontainername bereits vergeben: $name" >&2
    exit 1
  fi
done
if docker network inspect "$network" >/dev/null 2>&1; then
  echo "Testnetzname bereits vergeben: $network" >&2
  exit 1
fi

docker network create --internal --label mapper.probe="$suffix" "$network" >/dev/null
network_created=1
[ "$(docker network inspect "$network" --format '{{.Internal}}')" = "true" ]

docker run -d --rm --name "$database" --label mapper.probe="$suffix" \
  --network "$network" --network-alias db --cpus=1 --memory=768m \
  --tmpfs /var/lib/postgresql/data:rw,size=768m \
  --tmpfs /var/run/postgresql:rw,size=4m \
  --tmpfs /synthetic:rw,exec,size=256m \
  -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture-only-password \
  -e POSTGRES_DB=immich "$database_image" >/dev/null
database_created=1
docker run -d --rm --name "$redis" --label mapper.probe="$suffix" \
  --network "$network" --network-alias redis --cpus=0.5 --memory=128m \
  --tmpfs /data:rw,size=32m "$redis_image" \
  redis-server --save "" --appendonly no >/dev/null
redis_created=1

for n in $(seq 1 60); do
  if docker exec "$database" pg_isready -U fixture -d immich >/dev/null 2>&1; then break; fi
  if [ "$n" -eq 60 ]; then echo "Testdatenbank nicht bereit" >&2; exit 1; fi
  sleep 2
done
docker run -d --rm --name "$server" --label mapper.probe="$suffix" \
  --network "$network" --cpus=1 --memory=1536m \
  --tmpfs /data:rw,size=128m \
  --tmpfs /usr/src/app/upload:rw,size=128m \
  -e DB_HOSTNAME=db -e DB_PORT=5432 -e DB_USERNAME=fixture \
  -e DB_PASSWORD=fixture-only-password -e DB_DATABASE_NAME=immich \
  -e REDIS_HOSTNAME=redis -e IMMICH_MACHINE_LEARNING_ENABLED=false \
  "$server_image" >/dev/null
server_created=1

for n in $(seq 1 120); do
  migrations=$(docker exec "$database" psql -U fixture -d immich -Atc 'SELECT count(*) FROM kysely_migrations' 2>/dev/null || true)
  if [ "$migrations" = "101" ]; then break; fi
  if ! docker container inspect "$server" >/dev/null 2>&1; then echo "Testserver ist vorzeitig beendet" >&2; exit 1; fi
  if [ "$n" -eq 120 ]; then echo "Testmigrationen nicht vollständig" >&2; exit 1; fi
  sleep 2
done

if [ "${MAPPER_IMMICH_ALBUM_PROBE:-0}" = "1" ]; then
  backend_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
  docker exec "$server" mkdir /data/album-probe
  tar -C "$backend_dir" -cf - \
    dist/immich-client.js dist/organization-album-snapshot.js \
    dist/organization-album-assignments.js dist/organization-conflicts.js \
    dist/organization-asset-metadata.js dist/organization-album-assets.js \
    dist/organization-album-sources.js dist/organization-asset-sources.js \
    dist/organization-source-paths.js dist/organization-album-source-evidence.js \
    dist/organization-source-fingerprints.js dist/organization-referenced-fingerprints.js dist/organization-folders.js \
    dist/organization-capacity.js dist/organization-directory-identity.js \
    dist/organization-linux-filesystem.js dist/organization-target-observation.js \
    dist/organization-file-fingerprint.js dist/organization-file-snapshot.js \
    test/isolated-immich-album-snapshot.mjs |
    docker exec -i "$server" tar -C /data/album-probe -xf -
  docker exec "$server" node -e \
    'require("node:fs").writeFileSync("/data/album-probe/package.json", "{\"type\":\"module\"}")'
  timeout 180s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_ALBUM_PROBE_PHASE=setup \
    "$server" node /data/album-probe/test/isolated-immich-album-snapshot.mjs
  ids=$(docker exec "$server" node -e \
    'const s=JSON.parse(require("node:fs").readFileSync("/data/album-probe/synthetic-state.json")); console.log(s.userId, s.albumId)')
  set -- $ids
  [ "$#" -eq 2 ]
  for id in "$1" "$2"; do
    printf '%s\n' "$id" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  done
  docker exec -i "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich \
    -v "owner_id=$1" -v "album_id=$2" >/dev/null <<'SQL'
WITH inserted AS (
  INSERT INTO asset (id, "ownerId", type, "originalPath", "fileCreatedAt", "fileModifiedAt", checksum, "originalFileName", "localDateTime", "checksumAlgorithm")
  SELECT gen_random_uuid(), :'owner_id'::uuid, 'IMAGE', '/synthetic/multipage-' || n,
    now(), now(), decode(lpad(to_hex(n), 40, '0'), 'hex'), 'synthetic-' || n || '.jpg', now(), 'sha1'
  FROM generate_series(1, 1000) AS n
  RETURNING id
)
INSERT INTO album_asset ("albumId", "assetId")
SELECT :'album_id'::uuid, id FROM inserted;
SQL
  timeout 180s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_ALBUM_PROBE_PHASE=verify \
    "$server" node /data/album-probe/test/isolated-immich-album-snapshot.mjs
fi

docker stop "$server" >/dev/null

docker exec -i "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich >/dev/null <<'SQL'
INSERT INTO cluster_group (id, name) VALUES ('11111111-1111-4111-8111-111111111111', 'fixture');
INSERT INTO "user" (id, email, "clusterGroupId") VALUES ('22222222-2222-4222-8222-222222222222', 'fixture@example.invalid', '11111111-1111-4111-8111-111111111111');
INSERT INTO library (id, name, "ownerId", "importPaths", "exclusionPatterns") VALUES
('55555555-5555-4555-8555-555555555551', 'source', '22222222-2222-4222-8222-222222222222', ARRAY['/synthetic/source'], ARRAY[]::text[]),
('55555555-5555-4555-8555-555555555552', 'collision', '22222222-2222-4222-8222-222222222222', ARRAY['/synthetic/collision'], ARRAY[]::text[]),
('55555555-5555-4555-8555-555555555553', 'target', '22222222-2222-4222-8222-222222222222', ARRAY['/synthetic/target'], ARRAY[]::text[]);
INSERT INTO asset (id, "ownerId", type, "originalPath", "fileCreatedAt", "fileModifiedAt", checksum, "originalFileName", "localDateTime", "checksumAlgorithm", "libraryId") VALUES
('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'IMAGE', '/synthetic/photo.jpg', now(), now(), decode('00', 'hex'), 'photo.jpg', now(), 'sha1', '55555555-5555-4555-8555-555555555551'),
('33333333-3333-4333-8333-333333333334', '22222222-2222-4222-8222-222222222222', 'IMAGE', '/synthetic/collision.jpg', now(), now(), decode('00', 'hex'), 'collision.jpg', now(), 'sha1', '55555555-5555-4555-8555-555555555552');
INSERT INTO asset_file (id, "assetId", type, path)
VALUES ('44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'sidecar', '/synthetic/photo.jpg.xmp');
CREATE ROLE fixture_mover LOGIN NOINHERIT PASSWORD 'fixture-only-mover-password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE immich TO fixture_mover;
GRANT USAGE ON SCHEMA public TO fixture_mover;
GRANT SELECT (id, "originalPath", "libraryId") ON asset TO fixture_mover;
GRANT UPDATE ("originalPath", "libraryId") ON asset TO fixture_mover;
GRANT SELECT (id, "assetId", type, path) ON asset_file TO fixture_mover;
GRANT UPDATE (path) ON asset_file TO fixture_mover;
SQL

if [ "${MAPPER_IMMICH_SIDECAR_PROBE:-0}" = "1" ]; then
  docker exec -i "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich >/dev/null <<'SQL'
GRANT SELECT ("isEdited") ON asset_file TO fixture_mover;
GRANT SELECT ("ownerId", type, checksum, "checksumAlgorithm", "isExternal", "deletedAt",
  "isOffline", status, "livePhotoVideoId", "isEdited", "updatedAt") ON asset TO fixture_mover;
GRANT SELECT (id, "ownerId", "importPaths", "exclusionPatterns", "deletedAt") ON library TO fixture_mover;
CREATE ROLE fixture_reader LOGIN NOINHERIT PASSWORD 'fixture-only-reader-password';
GRANT CONNECT ON DATABASE immich TO fixture_reader;
GRANT USAGE ON SCHEMA public TO fixture_reader;
GRANT SELECT (id, "assetId", type, path, "isEdited") ON asset_file TO fixture_reader;
GRANT SELECT (id, "ownerId", type, "originalPath", checksum, "checksumAlgorithm", "libraryId",
  "isExternal", "deletedAt", "isOffline", status, "livePhotoVideoId", "isEdited", "updatedAt")
  ON asset TO fixture_reader;
GRANT SELECT (id, "ownerId", "importPaths", "exclusionPatterns", "deletedAt") ON library TO fixture_reader;
INSERT INTO asset_file (id, "assetId", type, path, "isEdited")
VALUES ('44444444-4444-4444-8444-444444444445', '33333333-3333-4333-8333-333333333333',
        'sidecar', '/synthetic/edited.jpg.xmp', true);
SQL
  backend_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
  docker run --rm --network none --entrypoint tar "$server_image" \
    -C /usr/local/bin -cf - node | docker exec -i "$database" tar -C /synthetic -xf -
  docker exec "$database" mkdir /synthetic/sidecar-probe
  tar -C "$backend_dir" -cf - \
    dist/immich-client.js dist/organization-album-snapshot.js \
    dist/organization-sidecar-references.js dist/organization-sidecar-candidates.js \
    dist/organization-postgres-sidecars.js dist/organization-postgres-assets.js \
    dist/organization-postgres-schema.js \
    dist/organization-postgres-query.js dist/organization-postgres-connection.js \
    dist/organization-postgres-sidecar-analysis.js dist/organization-sidecar-analysis.js \
    dist/organization-asset-eligibility.js \
    dist/organization-album-file-evidence.js dist/organization-album-source-evidence.js \
    dist/organization-sidecar-fingerprints.js \
    dist/organization-album-sources.js dist/organization-asset-sources.js \
    dist/organization-album-assignments.js dist/organization-album-assets.js \
    dist/organization-asset-metadata.js dist/organization-source-fingerprints.js dist/organization-referenced-fingerprints.js \
    dist/organization-source-paths.js dist/organization-conflicts.js \
    dist/organization-folders.js dist/organization-capacity.js \
    dist/organization-directory-identity.js dist/organization-linux-filesystem.js \
    dist/organization-target-observation.js dist/organization-file-fingerprint.js \
    dist/organization-file-snapshot.js test/isolated-immich-sidecars.mjs |
    docker exec -i "$database" tar -C /synthetic/sidecar-probe -xf -
  docker exec "$database" /synthetic/node -e \
    'require("node:fs").writeFileSync("/synthetic/sidecar-probe/package.json", "{\"type\":\"module\"}")'
  timeout 30s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 \
    "$database" /synthetic/node /synthetic/sidecar-probe/test/isolated-immich-sidecars.mjs
  timeout 20s docker exec -e PGAPPNAME=mapper-fixture-rls-ddl "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'BEGIN; ALTER TABLE asset_file ENABLE ROW LEVEL SECURITY; SELECT pg_sleep(3); COMMIT;' >/dev/null &
  ddl_pid=$!
  for n in $(seq 1 50); do
    lock_count=$(docker exec "$database" psql -U fixture -d immich -Atc \
      "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE a.application_name = 'mapper-fixture-rls-ddl' AND l.relation = 'public.asset_file'::regclass AND l.mode = 'AccessExclusiveLock' AND l.granted;")
    if [ "$lock_count" = "1" ]; then break; fi
    if [ "$n" -eq 50 ]; then echo "Synthetische Schemaänderung hat keine Sperre erhalten" >&2; exit 1; fi
    sleep 0.1
  done
  timeout 30s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_SIDECAR_RLS=1 \
    "$database" /synthetic/node /synthetic/sidecar-probe/test/isolated-immich-sidecars.mjs &
  reader_pid=$!
  for n in $(seq 1 50); do
    waiting=$(docker exec "$database" psql -U fixture -d immich -Atc \
      "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE a.application_name IN ('immich-gpx-mapper-schema-preflight', 'immich-gpx-mapper-sidecar-read') AND l.relation = 'public.asset_file'::regclass AND NOT l.granted;")
    if [ "$waiting" = "1" ]; then break; fi
    if [ "$n" -eq 50 ]; then echo "Synthetische Leseabfrage wartete nicht auf die Schemaänderung" >&2; exit 1; fi
    sleep 0.1
  done
  wait "$ddl_pid"
  wait "$reader_pid"
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'CREATE POLICY fixture_allow ON asset_file FOR SELECT USING (true); ALTER ROLE fixture_reader BYPASSRLS;' >/dev/null
  timeout 30s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_SIDECAR_RLS=1 \
    "$database" /synthetic/node /synthetic/sidecar-probe/test/isolated-immich-sidecars.mjs
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'ALTER ROLE fixture_reader NOBYPASSRLS; DROP POLICY fixture_allow ON asset_file;' >/dev/null
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'ALTER TABLE asset_file DISABLE ROW LEVEL SECURITY;' >/dev/null
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'ALTER TABLE asset_file RENAME TO fixture_asset_file; CREATE VIEW asset_file AS SELECT * FROM fixture_asset_file; GRANT SELECT (id) ON asset_file TO fixture_mover;' >/dev/null
  timeout 30s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_SIDECAR_VIEW=1 \
    "$database" /synthetic/node /synthetic/sidecar-probe/test/isolated-immich-sidecars.mjs
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'DROP VIEW asset_file; ALTER TABLE fixture_asset_file RENAME TO asset_file;' >/dev/null
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    'REVOKE SELECT ("isEdited") ON asset_file FROM fixture_reader;' >/dev/null
  timeout 30s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 -e MAPPER_SIDECAR_DENIED=1 \
    "$database" /synthetic/node /synthetic/sidecar-probe/test/isolated-immich-sidecars.mjs
  docker exec "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich -c \
    "DELETE FROM asset_file WHERE id = '44444444-4444-4444-8444-444444444445';" >/dev/null
fi

if [ "${MAPPER_IMMICH_ENCRYPTED_PROBE:-0}" = "1" ]; then
  docker exec -i "$database" psql -v ON_ERROR_STOP=1 -U fixture -d immich >/dev/null <<'SQL'
CREATE ROLE fixture_backup LOGIN NOINHERIT;
REVOKE CONNECT, TEMPORARY ON DATABASE immich FROM PUBLIC;
GRANT CONNECT ON DATABASE immich TO fixture_backup;
DO $$
DECLARE s record;
BEGIN
  FOR s IN SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\_%' ESCAPE '\' AND nspname <> 'information_schema'
  LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO fixture_backup', s.nspname);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO fixture_backup', s.nspname);
    EXECUTE format('GRANT SELECT ON ALL SEQUENCES IN SCHEMA %I TO fixture_backup', s.nspname);
  END LOOP;
END $$;
SQL
  backend_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
  docker run --rm --network none --entrypoint tar "$server_image" \
    -C /usr/local/bin -cf - node | docker exec -i "$database" tar -C /synthetic -xf -
  docker exec "$database" mkdir /synthetic/probe
  tar -C "$backend_dir" -cf - \
    dist/crypto.js dist/organization-backup-directory.js \
    dist/organization-linux-filesystem.js dist/organization-backup-storage.js \
    dist/organization-backup-authentication.js dist/organization-backup-encryption.js \
    dist/organization-backup-verification.js dist/organization-file-snapshot.js \
    dist/organization-operations.js dist/organization-database-evidence.js \
    dist/organization-postgres-connection.js dist/organization-postgres-dump.js dist/organization-postgres-backup.js \
    test/isolated-postgres-encrypted.mjs |
    docker exec -i "$database" tar -C /synthetic/probe -xf -
  docker exec "$database" /synthetic/node -e \
    'require("node:fs").writeFileSync("/synthetic/probe/package.json", "{\"type\":\"module\"}")'
  timeout 180s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 \
    "$database" /synthetic/node /synthetic/probe/test/isolated-postgres-encrypted.mjs
fi

if [ "${MAPPER_IMMICH_JOURNAL_PROBE:-0}" = "1" ]; then
  backend_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
  docker run --rm --network none --entrypoint tar "$server_image" \
    -C /usr/local/bin -cf - node | docker exec -i "$database" tar -C /synthetic -xf -
  docker exec "$database" mkdir /synthetic/journal-probe
  tar -C "$backend_dir" -cf - \
    dist/organization-operations.js dist/organization-database-evidence.js \
    dist/organization-file-evidence.js dist/organization-file-fingerprint.js \
    dist/organization-file-snapshot.js dist/organization-recovery-evidence.js \
    test/isolated-postgres-journal.mjs |
    docker exec -i "$database" tar -C /synthetic/journal-probe -xf -
  docker exec "$database" /synthetic/node -e \
    'require("node:fs").writeFileSync("/synthetic/journal-probe/package.json", "{\"type\":\"module\"}")'
  timeout 180s docker exec -e MAPPER_ISOLATED_PROBE=1 -e MAPPER_SYNTHETIC_IMMICH=1 \
    "$database" /synthetic/node /synthetic/journal-probe/test/isolated-postgres-journal.mjs
fi

docker exec "$database" pg_dump -U fixture -Fc --no-owner --no-acl -f /tmp/mapper-probe.dump immich
docker exec "$database" pg_restore --list /tmp/mapper-probe.dump >/dev/null

docker exec "$database" sh -ec '
  mkdir /synthetic/new /synthetic/checkpoint
  printf "%s" "synthetic photo" > /synthetic/photo.jpg
  printf "%s" "synthetic sidecar" > /synthetic/photo.jpg.xmp
  cp /synthetic/photo.jpg /synthetic/checkpoint/photo.jpg
  cp /synthetic/photo.jpg.xmp /synthetic/checkpoint/photo.jpg.xmp
  test ! -e /synthetic/new/photo.jpg
  test ! -e /synthetic/new/photo.jpg.xmp
  mv /synthetic/photo.jpg /synthetic/new/photo.jpg
  mv /synthetic/photo.jpg.xmp /synthetic/new/photo.jpg.xmp
'

run_mover() {
  docker exec -e PGPASSWORD=fixture-only-mover-password "$database" \
    psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U fixture_mover -d immich -Atc "$1"
}

docker exec -i -e PGPASSWORD=fixture-only-mover-password -e PGAPPNAME=mapper_synthetic_abort \
  "$database" sh -s <<'SH'
set -eu
pid=
cleanup_client() {
  if [ -n "$pid" ]; then
    kill -KILL "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
}
trap cleanup_client EXIT HUP INT TERM
psql -X -h 127.0.0.1 -v ON_ERROR_STOP=1 -U fixture_mover -d immich \
  >/synthetic/abort-client.log 2>&1 <<'SQL' &
BEGIN;
UPDATE asset SET "originalPath" = '/synthetic/interrupted.jpg', "libraryId" = '55555555-5555-4555-8555-555555555553'
  WHERE id = '33333333-3333-4333-8333-333333333333';
UPDATE asset_file SET path = '/synthetic/interrupted.jpg.xmp'
  WHERE id = '44444444-4444-4444-8444-444444444444';
SELECT pg_sleep(20);
COMMIT;
SQL
pid=$!
ready=0
for n in $(seq 1 60); do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Synthetischer PostgreSQL-Testclient vorzeitig beendet" >&2
    cat /synthetic/abort-client.log >&2
    exit 1
  fi
  count=$(PGPASSWORD= PGAPPNAME=mapper_probe_monitor psql -X -U fixture -d immich -Atc \
    "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'mapper_synthetic_abort' AND state = 'active' AND wait_event = 'PgSleep'")
  if [ "$count" = 1 ]; then ready=1; break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "Synthetische Transaktion erreichte den Abbruchpunkt nicht" >&2
  exit 1
fi
kill -KILL "$pid"
if wait "$pid" 2>/dev/null; then
  echo "Synthetischer Client wurde nicht abgebrochen" >&2
  exit 1
fi
pid=
closed=0
for n in $(seq 1 60); do
  count=$(PGPASSWORD= PGAPPNAME=mapper_probe_monitor psql -X -U fixture -d immich -Atc \
    "SELECT count(*) FROM pg_stat_activity WHERE application_name = 'mapper_synthetic_abort'")
  if [ "$count" = 0 ]; then closed=1; break; fi
  sleep 1
done
if [ "$closed" -ne 1 ]; then
  echo "Synthetische PostgreSQL-Sitzung wurde nicht beendet" >&2
  exit 1
fi
trap - EXIT HUP INT TERM
SH
paths=$(run_mover 'SELECT "originalPath" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'' UNION ALL SELECT path FROM asset_file WHERE id = '\''44444444-4444-4444-8444-444444444444'\'';')
[ "$paths" = "$(printf '/synthetic/photo.jpg\n/synthetic/photo.jpg.xmp')" ]
target_library=$(run_mover 'SELECT "libraryId" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'';')
[ "$target_library" = '55555555-5555-4555-8555-555555555551' ]

run_mover 'BEGIN; UPDATE asset SET "originalPath" = '\''/synthetic/new/photo.jpg'\'', "libraryId" = '\''55555555-5555-4555-8555-555555555553'\'' WHERE id = '\''33333333-3333-4333-8333-333333333333'\''; UPDATE asset_file SET path = '\''/synthetic/new/photo.jpg.xmp'\'' WHERE id = '\''44444444-4444-4444-8444-444444444444'\''; COMMIT;' >/dev/null
paths=$(run_mover 'SELECT "originalPath" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'' UNION ALL SELECT path FROM asset_file WHERE id = '\''44444444-4444-4444-8444-444444444444'\'';')
[ "$paths" = "$(printf '/synthetic/new/photo.jpg\n/synthetic/new/photo.jpg.xmp')" ]
target_library=$(run_mover 'SELECT "libraryId" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'';')
[ "$target_library" = '55555555-5555-4555-8555-555555555553' ]

expect_denied() {
  if output=$(run_mover "$1" 2>&1); then
    echo "Unerwartet erlaubte Aktion: $2" >&2
    exit 1
  fi
  if ! printf '%s\n' "$output" | grep -Eq 'permission denied|must be member of role'; then
    printf 'Unerwarteter Fehler fuer %s: %s\n' "$2" "$output" >&2
    exit 1
  fi
}
expect_denied 'INSERT INTO asset_file (id) VALUES (NULL)' 'INSERT'
expect_denied 'INSERT INTO asset (id) VALUES (NULL)' 'Asset-INSERT'
expect_denied 'DELETE FROM asset_file' 'DELETE'
expect_denied 'DELETE FROM asset' 'Asset-DELETE'
expect_denied 'CREATE TABLE public.mapper_forbidden (id integer)' 'DDL'
expect_denied 'CREATE ROLE mapper_forbidden' 'Rollenerstellung'
expect_denied 'UPDATE asset SET "originalFileName" = '\''forbidden'\''' 'fremde Spalte'
expect_denied 'UPDATE asset_file SET "isEdited" = true' 'fremde Sidecar-Spalte'
expect_denied 'SELECT thumbhash FROM asset' 'fremde Lesespalte'
expect_denied 'SET ROLE fixture' 'privilegierte Rolle'

if output=$(run_mover 'BEGIN; UPDATE asset_file SET path = '\''/synthetic/must-rollback.xmp'\'' WHERE id = '\''44444444-4444-4444-8444-444444444444'\''; UPDATE asset SET "libraryId" = '\''55555555-5555-4555-8555-555555555555'\'' WHERE id = '\''33333333-3333-4333-8333-333333333333'\''; COMMIT;' 2>&1); then
  echo "Ungueltige Library unerwartet akzeptiert" >&2
  exit 1
fi
printf '%s\n' "$output" | grep -q 'violates foreign key constraint'
if output=$(run_mover 'BEGIN; UPDATE asset_file SET path = '\''/synthetic/must-rollback.xmp'\'' WHERE id = '\''44444444-4444-4444-8444-444444444444'\''; UPDATE asset SET "libraryId" = '\''55555555-5555-4555-8555-555555555552'\'' WHERE id = '\''33333333-3333-4333-8333-333333333333'\''; COMMIT;' 2>&1); then
  echo "Checksum-Kollision unerwartet akzeptiert" >&2
  exit 1
fi
printf '%s\n' "$output" | grep -q 'duplicate key value violates unique constraint'
paths=$(run_mover 'SELECT "originalPath" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'' UNION ALL SELECT path FROM asset_file WHERE id = '\''44444444-4444-4444-8444-444444444444'\'';')
[ "$paths" = "$(printf '/synthetic/new/photo.jpg\n/synthetic/new/photo.jpg.xmp')" ]
target_library=$(run_mover 'SELECT "libraryId" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'';')
[ "$target_library" = '55555555-5555-4555-8555-555555555553' ]
docker exec "$database" sh -ec '
  test ! -e /synthetic/photo.jpg
  test ! -e /synthetic/photo.jpg.xmp
  cmp /synthetic/checkpoint/photo.jpg /synthetic/new/photo.jpg
  cmp /synthetic/checkpoint/photo.jpg.xmp /synthetic/new/photo.jpg.xmp
  mv /synthetic/new/photo.jpg /synthetic/photo.jpg
  mv /synthetic/new/photo.jpg.xmp /synthetic/photo.jpg.xmp
  cmp /synthetic/checkpoint/photo.jpg /synthetic/photo.jpg
  cmp /synthetic/checkpoint/photo.jpg.xmp /synthetic/photo.jpg.xmp
'

docker exec "$database" createdb -U fixture restored
docker exec "$database" pg_restore -U fixture -d restored --exit-on-error --no-owner --no-acl /tmp/mapper-probe.dump
restored_migrations=$(docker exec "$database" psql -U fixture -d restored -Atc 'SELECT count(*) FROM kysely_migrations')
restored_paths=$(docker exec "$database" psql -U fixture -d restored -Atc 'SELECT "originalPath" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'' UNION ALL SELECT path FROM asset_file WHERE id = '\''44444444-4444-4444-8444-444444444444'\'';')
restored_library=$(docker exec "$database" psql -U fixture -d restored -Atc 'SELECT "libraryId" FROM asset WHERE id = '\''33333333-3333-4333-8333-333333333333'\'';')
[ "$restored_migrations" = "101" ]
[ "$restored_paths" = "$(printf '/synthetic/photo.jpg\n/synthetic/photo.jpg.xmp')" ]
[ "$restored_library" = '55555555-5555-4555-8555-555555555551' ]
echo "OK: Testrolle, Transaktionsrollback einschliesslich Client-SIGKILL, synthetische Dateien und Datenbank-Restore."
