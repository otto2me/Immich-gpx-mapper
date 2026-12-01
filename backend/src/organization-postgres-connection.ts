import { posix } from "node:path";

type SocketConnection = { kind: "socket"; directory: string };
type TcpConnection = { kind: "tcp"; hostname: string };
type TlsConnection = { kind: "tls"; hostname: string; rootCertificateFile: string };
export type OrganizationPostgresConfig = {
  connection: SocketConnection | TcpConnection | TlsConnection;
  port: number;
  database: string;
  user: string;
  passwordFile: string;
};

function absoluteFile(value: unknown): value is string {
  return typeof value === "string" && posix.isAbsolute(value) && value !== "/" &&
    !value.endsWith("/") && !value.includes("\0") && posix.normalize(value) === value;
}

function databaseIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_.-]{1,63}$/.test(value);
}

function databaseHostname(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9.-]{1,253}$/.test(value) &&
    !value.startsWith(".") && !value.endsWith(".") && !value.includes("..");
}

function tlsHostname(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9.:-]{1,253}$/.test(value);
}

export function organizationPostgresConfigFromEnvironment(
  env: NodeJS.ProcessEnv = process.env
): OrganizationPostgresConfig | null {
  const names = [
    "IMMICH_POSTGRES_HOST", "IMMICH_POSTGRES_PORT", "IMMICH_POSTGRES_DATABASE",
    "IMMICH_POSTGRES_USER", "IMMICH_POSTGRES_PGPASS_FILE"
  ] as const;
  const supplied = names.filter((name) => env[name] !== undefined && env[name] !== "");
  const rootCertificateFile = env.IMMICH_POSTGRES_TLS_ROOT_CERT_FILE;
  if (supplied.length === 0 && !rootCertificateFile) return null;
  if (supplied.length !== names.length) {
    throw new Error("PostgreSQL-Verbindung benötigt Host, Port, Datenbank, Benutzer und PGPASS-Datei");
  }
  const required = (name: typeof names[number]): string => {
    const value = env[name];
    if (!value) throw new Error("PostgreSQL-Verbindung benötigt Host, Port, Datenbank, Benutzer und PGPASS-Datei");
    return value;
  };
  const rawPort = required("IMMICH_POSTGRES_PORT");
  if (!/^[0-9]{1,5}$/.test(rawPort)) throw new Error("Ungültige PostgreSQL-Verbindungskonfiguration");
  const port = Number(rawPort);
  const hostname = required("IMMICH_POSTGRES_HOST");
  const connection: OrganizationPostgresConfig["connection"] = rootCertificateFile
    ? { kind: "tls", hostname, rootCertificateFile }
    : { kind: "tcp", hostname };
  const config: OrganizationPostgresConfig = {
    connection,
    port,
    database: required("IMMICH_POSTGRES_DATABASE"),
    user: required("IMMICH_POSTGRES_USER"),
    passwordFile: required("IMMICH_POSTGRES_PGPASS_FILE")
  };
  organizationPostgresEnvironment(config, "immich-gpx-mapper-config");
  return config;
}

export function organizationPostgresEnvironment(config: OrganizationPostgresConfig, applicationName: string): NodeJS.ProcessEnv {
  if (!config || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535 ||
      !databaseIdentifier(config.database) || !databaseIdentifier(config.user) ||
      !absoluteFile(config.passwordFile) || !config.connection || typeof config.connection !== "object" ||
      typeof applicationName !== "string" || !/^[a-zA-Z0-9_-]{1,63}$/.test(applicationName)) {
    throw new Error("Ungültige PostgreSQL-Verbindungskonfiguration");
  }
  let host: string;
  let sslMode: "disable" | "verify-full";
  let rootCertificateFile: string | undefined;
  if (config.connection.kind === "socket" && absoluteFile(config.connection.directory)) {
    host = config.connection.directory;
    sslMode = "disable";
  } else if (config.connection.kind === "tcp" && databaseHostname(config.connection.hostname)) {
    host = config.connection.hostname;
    sslMode = "disable";
  } else if (config.connection.kind === "tls" &&
      tlsHostname(config.connection.hostname) &&
      absoluteFile(config.connection.rootCertificateFile)) {
    host = config.connection.hostname;
    sslMode = "verify-full";
    rootCertificateFile = config.connection.rootCertificateFile;
  } else throw new Error("Ungültige PostgreSQL-Transportkonfiguration");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    PGHOST: host, PGPORT: String(config.port), PGDATABASE: config.database, PGUSER: config.user,
    PGPASSFILE: config.passwordFile, PGCONNECT_TIMEOUT: "10", PGSSLMODE: sslMode,
    PGAPPNAME: applicationName
  };
  if (rootCertificateFile) env.PGSSLROOTCERT = rootCertificateFile;
  return env;
}
