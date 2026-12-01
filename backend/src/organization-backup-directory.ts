import { constants } from "node:fs";
import { mkdir, open, type FileHandle } from "node:fs/promises";
import { posix } from "node:path";
import { linuxMountId } from "./organization-linux-filesystem.js";

export async function openImmichBackupDirectory(backupRoot: string): Promise<FileHandle> {
  if (process.platform !== "linux") throw new Error("Backup-Ablage benötigt Linux");
  if (typeof backupRoot !== "string" || !posix.isAbsolute(backupRoot) || backupRoot === "/" ||
      backupRoot.endsWith("/") || backupRoot.includes("\0") || posix.normalize(backupRoot) !== backupRoot) {
    throw new Error("Ungültiges Mapper-Backup-Verzeichnis");
  }
  const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  const root = await open(backupRoot, flags);
  try {
    const rootMount = await linuxMountId(root);
    const path = `/proc/self/fd/${root.fd}/immich-postgres`;
    let created = false;
    try { await mkdir(path, { mode: 0o700 }); created = true; }
    catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    const directory = await open(path, flags);
    try {
      const state = await directory.stat();
      if (!state.isDirectory() || state.uid !== process.getuid?.() || (state.mode & 0o077) !== 0 ||
          await linuxMountId(directory) !== rootMount) {
        throw new Error("Immich-Backup-Verzeichnis hat unsichere Eigentums-, Rechte- oder Mount-Eigenschaften");
      }
      if (created) await root.sync();
      await root.close();
      return directory;
    } catch (error) {
      try { await directory.close(); }
      catch (closeError) { throw new AggregateError([error, closeError], "Backup-Verzeichnisprüfung und Schließen fehlgeschlagen"); }
      throw error;
    }
  } catch (error) {
    try { await root.close(); }
    catch (closeError) { throw new AggregateError([error, closeError], "Backup-Wurzelprüfung und Schließen fehlgeschlagen"); }
    throw error;
  }
}
