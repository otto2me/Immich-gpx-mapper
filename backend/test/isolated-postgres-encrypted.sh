#!/bin/sh
set -eu

backend_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
postgres_image=${POSTGRES_TEST_IMAGE:-sha256:769aa218933a2edaf3bb3b51faad92406a44ea1da53c8a6bb775f88d6563abdb}
node_image=${NODE_TEST_IMAGE:-sha256:fb31598c03fbb3d68f6409548ab7b18148ee651bf7d6b40e1d907308edbf0dc2}
name="mapper-encrypted-probe-$(date +%s)-$$"
label="synthetic-$name"
created=0

docker image inspect "$postgres_image" >/dev/null
docker image inspect "$node_image" >/dev/null
test -f "$backend_dir/dist/organization-postgres-dump.js" || {
  echo "Backend vor dem Test bauen." >&2
  exit 1
}

cleanup() {
  if [ "$created" -eq 1 ] && docker container inspect "$name" >/dev/null 2>&1; then
    current=$(docker inspect -f '{{ index .Config.Labels "mapper.synthetic" }}' "$name")
    if [ "$current" != "$label" ]; then
      echo "Testcontainer hat ein unerwartetes Label: $name" >&2
      return 1
    fi
    docker stop -t 5 "$name" >/dev/null
  fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM

docker run -d --rm --name "$name" --label "mapper.synthetic=$label" \
  --network none --memory 1g --cpus 2 \
  --tmpfs /var/lib/postgresql/data:rw,size=256m \
  --tmpfs /var/run/postgresql:rw,size=4m \
  --tmpfs /synthetic:rw,exec,size=256m,mode=1777 \
  -e POSTGRES_USER=mapper_fixture -e POSTGRES_DB=mapper_fixture \
  -e POSTGRES_PASSWORD=fixture-only-password -e POSTGRES_INITDB_ARGS=--auth-local=scram-sha-256 \
  "$postgres_image" >/dev/null
created=1

ready=false
for n in $(seq 1 60); do
  if docker logs "$name" 2>&1 | grep -q 'PostgreSQL init process complete' &&
    docker exec -e PGPASSWORD=fixture-only-password "$name" psql -U mapper_fixture -d mapper_fixture -Atc 'SELECT 1' >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo "Synthetisches PostgreSQL wurde nicht rechtzeitig bereit." >&2
  docker logs "$name" >&2
  exit 1
fi

docker run --rm --network none --entrypoint tar "$node_image" \
  -C /usr/local/bin -cf - node | docker exec -i "$name" tar -C /synthetic -xf -
docker exec "$name" mkdir /synthetic/probe
tar -C "$backend_dir" -cf - \
  dist/crypto.js dist/organization-backup-directory.js \
  dist/organization-linux-filesystem.js dist/organization-backup-storage.js \
  dist/organization-backup-authentication.js dist/organization-backup-encryption.js \
  dist/organization-backup-verification.js dist/organization-file-snapshot.js \
  dist/organization-operations.js dist/organization-database-evidence.js \
  dist/organization-postgres-connection.js dist/organization-postgres-dump.js dist/organization-postgres-backup.js \
  test/isolated-postgres-encrypted.mjs |
  docker exec -i "$name" tar -C /synthetic/probe -xf -
docker exec "$name" /synthetic/node -e \
  'require("node:fs").writeFileSync("/synthetic/probe/package.json", "{\"type\":\"module\"}")'
timeout 120s docker exec --user 1000:1000 -e MAPPER_ISOLATED_PROBE=1 \
  "$name" /synthetic/node /synthetic/probe/test/isolated-postgres-encrypted.mjs
