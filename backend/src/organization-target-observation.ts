import { lstat, type FileHandle } from "node:fs/promises";
import { linuxMountId } from "./organization-linux-filesystem.js";

export type TargetNameObservation = { name: string; state: "occupied" | "missing" };

export async function observeOrganizationTargetNames(
  directory: FileHandle, names: readonly string[]
): Promise<TargetNameObservation[]> {
  if (process.platform !== "linux") throw new Error("Dateizielprüfung benötigt Linux");
  if (!Array.isArray(names) || names.length > 1000 ||
      names.some((name) => typeof name !== "string" || !name || name === "." || name === ".." ||
        name.includes("/") || name.includes("\0")) || new Set(names).size !== names.length) {
    throw new Error("Ungültige oder doppelte Dateizielnamen");
  }
  const before = await directory.stat({ bigint: true });
  if (!before.isDirectory() || before.nlink === 0n) throw new Error("Dateizielprüfung benötigt ein zugängliches Verzeichnis");
  const mount = await linuxMountId(directory);
  const observations: TargetNameObservation[] = [];
  for (const name of names) {
    try {
      await lstat(`/proc/self/fd/${directory.fd}/${name}`);
      observations.push({ name, state: "occupied" });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        observations.push({ name, state: "missing" });
      } else {
        throw new Error("Dateiziel konnte nicht geprüft werden", { cause: error });
      }
    }
  }
  const after = await directory.stat({ bigint: true });
  if (!after.isDirectory() || after.nlink === 0n || before.dev !== after.dev || before.ino !== after.ino ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs ||
      mount !== await linuxMountId(directory)) {
    throw new Error("Zielverzeichnis wurde während der Prüfung verändert");
  }
  return observations;
}
