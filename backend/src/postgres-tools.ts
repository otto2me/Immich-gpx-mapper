import { execFile } from "node:child_process";
import { promisify } from "node:util";

type ToolName = "pg_dump" | "pg_restore";
export type PostgresToolStatus =
  | { available: false; version: null }
  | { available: true; version: string };
type ToolRunner = (name: ToolName) => Promise<string>;

const execute = promisify(execFile);

async function runVersion(name: ToolName): Promise<string> {
  const { stdout } = await execute(name, ["--version"], { timeout: 5000, maxBuffer: 4096, windowsHide: true });
  return stdout;
}

async function checkTool(name: ToolName, run: ToolRunner): Promise<PostgresToolStatus> {
  let output: string;
  try {
    output = await run(name);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { available: false, version: null };
    }
    throw new Error(`${name} konnte nicht geprüft werden`, { cause: error });
  }
  const match = output.trim().match(new RegExp(`^${name} \\(PostgreSQL\\) (\\d+(?:\\.\\d+){0,2})(?:\\s.*)?$`));
  if (!match) throw new Error(`${name} liefert eine unbekannte Versionsantwort`);
  return { available: true, version: match[1] };
}

export async function inspectPostgresTools(run: ToolRunner = runVersion) {
  const [dump, restore] = await Promise.all([checkTool("pg_dump", run), checkTool("pg_restore", run)]);
  return { dump, restore };
}
