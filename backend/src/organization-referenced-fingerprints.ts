import { inspectOrganizationFolderFile, type OrganizationRoot } from "./organization-folders.js";
import { findOrganizationSourcePathCollisions, type OrganizationSourceLocation } from "./organization-source-paths.js";
import { organizationFilesystemIdentityId } from "./organization-directory-identity.js";

export type OrganizationSourceFileIdentity = { fileId: string; parentId: string };

export async function fingerprintOrganizationReferencedFiles(
  roots: readonly OrganizationRoot[], files: readonly { key: string; location: OrganizationSourceLocation }[],
  maxBytes: number, signal?: AbortSignal, identities: Set<string> = new Set(), includeIdentity = false
): Promise<Array<{ key: string; size: number; sha256: string; identity?: OrganizationSourceFileIdentity }>> {
  if (!Array.isArray(roots) || !Array.isArray(files) || files.length > 1000 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new Error("Ungültige Quellauswahl oder Lesegrenze");
  }
  const stableRoots = structuredClone(roots);
  const stableFiles = structuredClone(files);
  if (findOrganizationSourcePathCollisions(stableFiles.map((file) => ({
    assetId: file?.key, location: file?.location
  }))).length > 0) {
    throw new Error("Mehrere Einträge verwenden denselben zugeordneten Quelldateipfad");
  }
  if (stableFiles.some(({ location }) => stableRoots.filter((root) => root?.id === location.rootId).length !== 1)) {
    throw new Error("Quellverzeichnis gehört nicht zu einer eindeutigen Freigabe");
  }
  stableFiles.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const result: Array<{ key: string; size: number; sha256: string; identity?: OrganizationSourceFileIdentity }> = [];
  let remaining = maxBytes;
  for (const { key, location } of stableFiles) {
    signal?.throwIfAborted();
    const { fingerprint, identity, parentIdentity } = await inspectOrganizationFolderFile(
      stableRoots, location.rootId, location.segments, location.name, signal, remaining
    );
    const identityKey = `${identity.device}:${identity.inode}`;
    if (identities.has(identityKey)) throw new Error("Quelldateien haben übereinstimmende Dateisystemidentität");
    identities.add(identityKey);
    remaining -= fingerprint.size;
    result.push({ key, size: fingerprint.size, sha256: fingerprint.sha256,
      ...(includeIdentity ? { identity: { fileId: organizationFilesystemIdentityId(identity),
        parentId: organizationFilesystemIdentityId(parentIdentity) } } : {}) });
  }
  signal?.throwIfAborted();
  return result;
}
