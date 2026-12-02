import type { FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { linuxMountId } from "./organization-linux-filesystem.js";

export type OrganizationDirectoryIdentity = { device: bigint; inode: bigint; mountId: string };

export function organizationFilesystemDeviceId(device: bigint): string {
  if (typeof device !== "bigint" || device < 0n) throw new Error("Ungültige Dateisystem-Gerätekennung");
  return createHash("sha256").update(`device:${device}`).digest("hex");
}

export function organizationFilesystemIdentityId(identity: { device: bigint; inode: bigint }): string {
  if (!identity || typeof identity !== "object" || typeof identity.device !== "bigint" || identity.device < 0n ||
      typeof identity.inode !== "bigint" || identity.inode < 0n) {
    throw new Error("Ungültige Dateisystemidentität");
  }
  return createHash("sha256").update(`${identity.device}:${identity.inode}`).digest("hex");
}

export async function inspectOrganizationDirectoryIdentity(handle: FileHandle): Promise<OrganizationDirectoryIdentity> {
  if (process.platform !== "linux") throw new Error("Verzeichnisidentität benötigt Linux");
  const before = await handle.stat({ bigint: true });
  if (!before.isDirectory() || before.nlink === 0n) throw new Error("Verzeichnisidentität benötigt ein zugängliches Verzeichnis");
  const mountId = await linuxMountId(handle);
  const after = await handle.stat({ bigint: true });
  if (!after.isDirectory() || after.nlink === 0n || before.dev !== after.dev || before.ino !== after.ino ||
      mountId !== await linuxMountId(handle)) {
    throw new Error("Verzeichnisidentität wurde während der Prüfung verändert");
  }
  return { device: after.dev, inode: after.ino, mountId };
}

export function compareOrganizationDirectoryIdentities(
  first: OrganizationDirectoryIdentity, second: OrganizationDirectoryIdentity
): "matching_identity" | "not_proven_same" {
  const valid = (value: OrganizationDirectoryIdentity) => value && typeof value === "object" &&
    typeof value.device === "bigint" && value.device >= 0n &&
    typeof value.inode === "bigint" && value.inode >= 0n &&
    typeof value.mountId === "string" && /^\d+$/.test(value.mountId);
  if (!valid(first) || !valid(second)) throw new Error("Ungültige Verzeichnisidentität");
  return first.device === second.device && first.inode === second.inode ? "matching_identity" : "not_proven_same";
}
