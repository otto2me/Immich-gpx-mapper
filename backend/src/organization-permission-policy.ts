export const organizationTargetPermissionPolicy = "target-parent-scoped-users-immich-v1" as const;
export type OrganizationPermissionPolicy = typeof organizationTargetPermissionPolicy | "target-shared-users-immich-v1";

export function isOrganizationPermissionPolicy(value: unknown): value is OrganizationPermissionPolicy {
  return value === organizationTargetPermissionPolicy || value === "target-shared-users-immich-v1";
}

/**
 * Legacy journals remain readable, but new target rights need a separately verified
 * NAS adapter. Process UID/GID or a successful byte copy cannot satisfy this gate.
 */
export function assertOrganizationPermissionExecutionAvailable(policy: OrganizationPermissionPolicy | undefined): void {
  if (policy !== undefined) {
    throw Object.assign(new Error(
      "Einheitliche Zielrechte noch nicht ausführbar: NAS-Identitätszuordnung, wirksame Elternrechte und Ausschlüsse, Zielzugriff für users und Immich sowie Wiederherstellung der Quellrechte sind nicht nachgewiesen"
    ), { statusCode: 409, code: "TARGET_PERMISSION_ADAPTER_REQUIRED" });
  }
}
