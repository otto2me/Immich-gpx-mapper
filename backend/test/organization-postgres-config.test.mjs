import assert from "node:assert/strict";
import { test } from "node:test";
import { organizationPostgresConfigFromEnvironment } from "../dist/organization-postgres-connection.js";

test("leaves the optional PostgreSQL connection disabled when no settings are provided", () => {
  assert.equal(organizationPostgresConfigFromEnvironment({}), null);
});

test("loads a private-network TCP connection without moving the password into process configuration", () => {
  const config = organizationPostgresConfigFromEnvironment({
    IMMICH_POSTGRES_HOST: "immich-db",
    IMMICH_POSTGRES_PORT: "5432",
    IMMICH_POSTGRES_DATABASE: "immich",
    IMMICH_POSTGRES_USER: "fixture_reader",
    IMMICH_POSTGRES_PGPASS_FILE: "/run/secrets/immich_pgpass"
  });
  assert.deepEqual(config, {
    connection: { kind: "tcp", hostname: "immich-db" },
    port: 5432,
    database: "immich",
    user: "fixture_reader",
    passwordFile: "/run/secrets/immich_pgpass"
  });
});

test("requires complete connection settings and rejects malformed values", () => {
  assert.throws(() => organizationPostgresConfigFromEnvironment({
    IMMICH_POSTGRES_HOST: "immich-db"
  }), /benötigt Host, Port, Datenbank, Benutzer und PGPASS-Datei/);
  for (const patch of [
    { IMMICH_POSTGRES_HOST: "bad host" },
    { IMMICH_POSTGRES_HOST: "immich-db", IMMICH_POSTGRES_PORT: "5432x" },
    { IMMICH_POSTGRES_HOST: "immich-db", IMMICH_POSTGRES_PORT: "65536" },
    { IMMICH_POSTGRES_HOST: "immich-db", IMMICH_POSTGRES_USER: "../reader" },
    { IMMICH_POSTGRES_HOST: "immich-db", IMMICH_POSTGRES_PGPASS_FILE: "relative" }
  ]) {
    assert.throws(() => organizationPostgresConfigFromEnvironment({
      IMMICH_POSTGRES_PORT: "5432",
      IMMICH_POSTGRES_DATABASE: "immich",
      IMMICH_POSTGRES_USER: "fixture_reader",
      IMMICH_POSTGRES_PGPASS_FILE: "/run/secrets/immich_pgpass",
      ...patch
    }), /Ungültige PostgreSQL/);
  }
});

test("enables certificate-verified TLS only when a root certificate is configured", () => {
  const config = organizationPostgresConfigFromEnvironment({
    IMMICH_POSTGRES_HOST: "db.fixture.invalid",
    IMMICH_POSTGRES_PORT: "5432",
    IMMICH_POSTGRES_DATABASE: "fixture",
    IMMICH_POSTGRES_USER: "fixture_reader",
    IMMICH_POSTGRES_PGPASS_FILE: "/run/secrets/immich_pgpass",
    IMMICH_POSTGRES_TLS_ROOT_CERT_FILE: "/run/secrets/postgres_ca.pem"
  });
  assert.deepEqual(config?.connection, {
    kind: "tls", hostname: "db.fixture.invalid", rootCertificateFile: "/run/secrets/postgres_ca.pem"
  });
});
