import { execFile } from "node:child_process";
import { organizationPostgresEnvironment, type OrganizationPostgresConfig } from "./organization-postgres-connection.js";

export type OrganizationPostgresRunner = (
  args: string[], sql: string, env: NodeJS.ProcessEnv, signal?: AbortSignal
) => Promise<string>;

const executePsql: OrganizationPostgresRunner = (args, sql, env, signal) => new Promise((resolve, reject) => {
  const child = execFile("psql", args, {
    env, signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: "utf8"
  }, (error, stdout) => {
    if (error) reject(error);
    else resolve(stdout);
  });
  if (!child.stdin) {
    child.kill();
    reject(new Error("psql-Standardeingabe ist nicht verfügbar"));
    return;
  }
  child.stdin.once("error", reject);
  child.stdin.end(sql);
});

export async function readOrganizationPostgres(
  config: OrganizationPostgresConfig, applicationName: string, sql: string, signal?: AbortSignal,
  run: OrganizationPostgresRunner = executePsql, operation = "PostgreSQL"
): Promise<string> {
  const env = organizationPostgresEnvironment(config, applicationName);
  env.PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=5000";
  signal?.throwIfAborted();
  try {
    const output = await run(
      ["-X", "-q", "-A", "-t", "--no-password", "--set", "ON_ERROR_STOP=1", "-f", "-"],
      sql, env, signal
    );
    signal?.throwIfAborted();
    return output;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error("psql ist nicht verfügbar");
    }
    throw new Error(`Lesende ${operation}-Abfrage fehlgeschlagen oder Zeitlimit überschritten`);
  }
}
