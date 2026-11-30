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
  --tmpfs /synthetic:rw,size=32m \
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
expect_denied 'SELECT checksum FROM asset' 'fremde Lesespalte'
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
echo "OK: Testrolle, Transaktionsrollback, synthetische Dateien und Datenbank-Restore."
