import { readFile, type FileHandle } from "node:fs/promises";

export async function linuxMountId(handle: FileHandle): Promise<string> {
  const info = await readFile(`/proc/self/fdinfo/${handle.fd}`, "utf8");
  const match = /^mnt_id:\s*(\d+)\s*$/m.exec(info);
  if (!match) throw new Error("Mount-ID nicht verfügbar");
  return match[1];
}
