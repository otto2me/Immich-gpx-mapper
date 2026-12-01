import { posix } from "node:path";

type SocketConnection = { kind: "socket"; directory: string };
type TlsConnection = { kind: "tls"; hostname: string; rootCertificateFile: string };
export type OrganizationPostgresConfig = {
  connection: SocketConnection | TlsConnection;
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
  } else if (config.connection.kind === "tls" &&
      typeof config.connection.hostname === "string" &&
      /^[a-zA-Z0-9.:-]{1,253}$/.test(config.connection.hostname) &&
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
