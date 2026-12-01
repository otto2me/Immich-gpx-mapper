import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { organizationPostgresEnvironment, type OrganizationPostgresConfig } from "./organization-postgres-connection.js";

export type PostgresDumpConfig = OrganizationPostgresConfig;

type DumpChild = ChildProcessByStdio<null, Readable, Readable>;
type DumpSpawner = (command: string, args: string[], env: NodeJS.ProcessEnv) => DumpChild;
type DumpResult = { kind: "exit"; code: number | null; signal: NodeJS.Signals | null } | { kind: "error"; error: Error };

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
  const env = organizationPostgresEnvironment(config, "immich-gpx-mapper-backup");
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
