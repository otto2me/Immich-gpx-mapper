import { spawn, type ChildProcessByStdio } from "node:child_process";
import { posix } from "node:path";
import type { Readable } from "node:stream";

type SocketConnection = { kind: "socket"; directory: string };
type TlsConnection = { kind: "tls"; hostname: string; rootCertificateFile: string };
export type PostgresDumpConfig = {
  connection: SocketConnection | TlsConnection;
  port: number;
  database: string;
  user: string;
  passwordFile: string;
};

type DumpChild = ChildProcessByStdio<null, Readable, Readable>;
type DumpSpawner = (command: string, args: string[], env: NodeJS.ProcessEnv) => DumpChild;
type DumpResult = { kind: "exit"; code: number | null; signal: NodeJS.Signals | null } | { kind: "error"; error: Error };

function absoluteFile(value: unknown): value is string {
  return typeof value === "string" && posix.isAbsolute(value) && value !== "/" &&
    !value.endsWith("/") && !value.includes("\0") && posix.normalize(value) === value;
}

function databaseIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_.-]{1,63}$/.test(value);
}

function dumpEnvironment(config: PostgresDumpConfig): NodeJS.ProcessEnv {
  if (!config || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535 ||
      !databaseIdentifier(config.database) || !databaseIdentifier(config.user) ||
      !absoluteFile(config.passwordFile) || !config.connection || typeof config.connection !== "object") {
    throw new Error("Ungültige PostgreSQL-Backup-Konfiguration");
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
    PGAPPNAME: "immich-gpx-mapper-backup"
  };
  if (rootCertificateFile) env.PGSSLROOTCERT = rootCertificateFile;
  return env;
}

const spawnDump: DumpSpawner = (command, args, env) =>
  spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

async function exitedWithin(result: Promise<DumpResult>, milliseconds: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      result.then(() => true),
      new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), milliseconds); })
    ]);
  } finally { if (timer) clearTimeout(timer); }
}

export function startPostgresDump(config: PostgresDumpConfig, run: DumpSpawner = spawnDump): {
  output: Readable;
  requireSuccess: () => Promise<void>;
  stop: () => Promise<void>;
} {
  const env = dumpEnvironment(config);
  const child = run("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--no-password"], env);
  child.stderr.resume();
  const result = new Promise<DumpResult>((resolve) => {
    child.once("error", (error) => resolve({ kind: "error", error }));
    child.once("close", (code, signal) => resolve({ kind: "exit", code, signal }));
  });
  return {
    output: child.stdout,
    requireSuccess: async () => {
      const outcome = await result;
      if (outcome.kind === "error") throw new Error("pg_dump konnte nicht gestartet werden", { cause: outcome.error });
      if (outcome.code !== 0) throw new Error(`pg_dump fehlgeschlagen (Exit: ${outcome.code ?? "unbekannt"}, Signal: ${outcome.signal ?? "keines"})`);
    },
    stop: async () => {
      child.stdout.resume();
      if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
        if (!child.kill("SIGTERM")) throw new Error("pg_dump konnte nicht beendet werden");
        if (!await exitedWithin(result, 5000)) {
          if (!child.kill("SIGKILL")) throw new Error("pg_dump konnte nicht zwangsweise beendet werden");
          if (!await exitedWithin(result, 5000)) throw new Error("pg_dump wurde nicht rechtzeitig beendet");
        }
      } else {
        await result;
      }
    }
  };
}
