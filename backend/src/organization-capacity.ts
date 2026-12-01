import { statfs, type FileHandle } from "node:fs/promises";
import { linuxMountId } from "./organization-linux-filesystem.js";

export type OrganizationCapacity = {
  availableBytes: bigint;
  requiredBytes: bigint;
  sufficient: boolean;
};

export function assessOrganizationCapacity(
  blockSize: bigint, availableBlocks: bigint, requiredBytes: bigint
): OrganizationCapacity {
  if (typeof blockSize !== "bigint" || blockSize <= 0n ||
      typeof availableBlocks !== "bigint" || availableBlocks < 0n ||
      typeof requiredBytes !== "bigint" || requiredBytes < 0n) {
    throw new Error("Ungültige Angaben zur verfügbaren Kapazität");
  }
  const availableBytes = blockSize * availableBlocks;
  return { availableBytes, requiredBytes, sufficient: availableBytes >= requiredBytes };
}

export async function inspectOrganizationCapacity(
  directory: FileHandle, requiredBytes: bigint
): Promise<OrganizationCapacity> {
  if (process.platform !== "linux") throw new Error("Kapazitätsprüfung benötigt Linux");
  if (typeof requiredBytes !== "bigint" || requiredBytes < 0n) {
    throw new Error("Ungültiger Speicherbedarf");
  }
  const before = await directory.stat({ bigint: true });
  if (!before.isDirectory() || before.nlink === 0n) throw new Error("Kapazitätsprüfung benötigt ein zugängliches Verzeichnis");
  const mount = await linuxMountId(directory);
  const filesystem = await statfs(`/proc/self/fd/${directory.fd}`, { bigint: true });
  const after = await directory.stat({ bigint: true });
  if (!after.isDirectory() || after.nlink === 0n || before.dev !== after.dev || before.ino !== after.ino ||
      mount !== await linuxMountId(directory)) {
    throw new Error("Verzeichnis wurde während der Kapazitätsprüfung verändert");
  }
  return assessOrganizationCapacity(filesystem.bsize, filesystem.bavail, requiredBytes);
}
