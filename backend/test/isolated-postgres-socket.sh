#!/bin/sh
set -eu

image=sha256:769aa218933a2edaf3bb3b51faad92406a44ea1da53c8a6bb775f88d6563abdb
docker image inspect "$image" >/dev/null
uid=${SYNTHETIC_UID:-999}
gid=${SYNTHETIC_GID:-999}
case "$uid" in *[!0-9]*|''|0) echo "Test-UID ungültig" >&2; exit 1 ;; esac
case "$gid" in *[!0-9]*|'') echo "Test-GID ungültig" >&2; exit 1 ;; esac
suffix=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
case "$suffix" in *[!0-9a-f]*|'') echo "Testkennung ungültig" >&2; exit 1 ;; esac
[ "${#suffix}" -eq 32 ] || { echo "Testkennung ungültig" >&2; exit 1; }
volume="mapper-socket-fixture-$suffix"
secret="mapper-socket-secret-fixture-$suffix"
database="mapper-socket-db-$suffix"
label="fixture-$suffix"
volume_created=0
secret_created=0
database_created=0

cleanup() {
  status=$?
  trap - EXIT
  if [ "$database_created" -eq 1 ] && docker container inspect "$database" >/dev/null 2>&1; then
    actual=$(docker inspect -f '{{ index .Config.Labels "mapper.synthetic" }}' "$database") || actual=
    if [ "$actual" = "$label" ]; then
      docker stop -t 5 "$database" >/dev/null || status=1
    else
      echo "Testcontainer hat ein unerwartetes Label" >&2
      status=1
    fi
  fi
  if [ "$volume_created" -eq 1 ] && docker volume inspect "$volume" >/dev/null 2>&1; then
    actual=$(docker volume inspect -f '{{ index .Labels "mapper.synthetic" }}' "$volume") || actual=
    if [ "$actual" = "$label" ]; then
      docker volume rm "$volume" >/dev/null || status=1
    else
      echo "Testvolume hat ein unerwartetes Label" >&2
      status=1
    fi
  fi
  if [ "$secret_created" -eq 1 ] && docker volume inspect "$secret" >/dev/null 2>&1; then
    actual=$(docker volume inspect -f '{{ index .Labels "mapper.synthetic" }}' "$secret") || actual=
    if [ "$actual" = "$label" ]; then
      docker volume rm "$secret" >/dev/null || status=1
    else
      echo "Secret-Testvolume hat ein unerwartetes Label" >&2
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
if docker volume inspect "$volume" >/dev/null 2>&1 ||
  docker volume inspect "$secret" >/dev/null 2>&1 ||
  docker container inspect "$database" >/dev/null 2>&1; then
  echo "Testkennung bereits vergeben" >&2
  exit 1
fi

docker volume create --label "mapper.synthetic=$label" "$volume" >/dev/null
volume_created=1
docker volume create --label "mapper.synthetic=$label" "$secret" >/dev/null
secret_created=1
docker run --rm --network none --user 0:0 \
  --mount "type=volume,source=$volume,target=/socket" \
  --entrypoint chown "$image" "$uid:$gid" /socket
docker run --rm --network none --user 0:0 \
  --mount "type=volume,source=$secret,target=/secret" \
  --entrypoint sh "$image" -c \
  'umask 077; printf "%s\n" "/socket:5432:fixture:fixture:fixture-only-password" > /secret/pgpass; printf "%s\n" "/socket:5432:fixture:fixture:wrong-fixture-password" > /secret/wrong; chown "$1:$2" /secret/pgpass /secret/wrong' \
  sh "$uid" "$gid"
docker run -d --rm --name "$database" --label "mapper.synthetic=$label" \
  --network none --memory 512m --cpus 1 --user "$uid:$gid" \
  --tmpfs "/var/lib/postgresql/data:rw,size=128m,uid=$uid,gid=$gid" \
  --mount "type=volume,source=$volume,target=/var/run/postgresql" \
  -e POSTGRES_USER=fixture -e POSTGRES_DB=fixture \
  -e POSTGRES_PASSWORD=fixture-only-password -e POSTGRES_INITDB_ARGS=--auth-local=scram-sha-256 \
  "$image" >/dev/null
database_created=1

ready=false
for n in $(seq 1 60); do
  if docker logs "$database" 2>&1 | grep -q 'PostgreSQL init process complete' &&
    docker exec "$database" pg_isready -U fixture -d fixture >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then echo "Testdatenbank nicht bereit" >&2; exit 1; fi

if docker run --rm --network none --user "$uid:$gid" \
  --mount "type=volume,source=$volume,target=/socket,readonly" \
  --entrypoint pg_dump "$image" --host=/socket --username=fixture \
  --dbname=fixture --format=custom --no-owner --no-acl --no-password >/dev/null 2>&1; then
  echo "Testdatenbank akzeptiert unerwartet einen Dump ohne Passwort" >&2
  exit 1
fi
if docker run --rm --network none --user "$uid:$gid" \
  --mount "type=volume,source=$volume,target=/socket,readonly" \
  --mount "type=volume,source=$secret,target=/secret,readonly" \
  -e PGPASSFILE=/secret/wrong --entrypoint pg_dump "$image" \
  --host=/socket --username=fixture --dbname=fixture \
  --format=custom --no-owner --no-acl --no-password >/dev/null 2>&1; then
  echo "Testdatenbank akzeptiert unerwartet ein falsches Passwort" >&2
  exit 1
fi
docker run --rm --network none --user 0:0 \
  --mount "type=volume,source=$secret,target=/secret" \
  --entrypoint chmod "$image" 0644 /secret/pgpass
if docker run --rm --network none --user "$uid:$gid" \
  --mount "type=volume,source=$volume,target=/socket,readonly" \
  --mount "type=volume,source=$secret,target=/secret,readonly" \
  -e PGPASSFILE=/secret/pgpass --entrypoint pg_dump "$image" \
  --host=/socket --username=fixture --dbname=fixture \
  --format=custom --no-owner --no-acl --no-password >/dev/null 2>&1; then
  echo "Client akzeptiert unerwartet eine zu weit freigegebene Passwortdatei" >&2
  exit 1
fi
docker run --rm --network none --user 0:0 \
  --mount "type=volume,source=$secret,target=/secret" \
  --entrypoint chmod "$image" 0600 /secret/pgpass
docker run --rm --network none --user "$uid:$gid" \
  --mount "type=volume,source=$volume,target=/socket,readonly" \
  --mount "type=volume,source=$secret,target=/secret,readonly" \
  -e PGPASSFILE=/secret/pgpass --entrypoint pg_dump "$image" \
  --host=/socket --username=fixture --dbname=fixture \
  --format=custom --no-owner --no-acl --no-password >/dev/null
echo "Synthetischer PostgreSQL-Dump über lesenden Unix-Socket und Passwortdatei erfolgreich."
