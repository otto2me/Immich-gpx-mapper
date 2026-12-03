export const organizationTargetPermissionPolicy = "target-directory-inherited-v1" as const;
export type OrganizationPermissionPolicy = typeof organizationTargetPermissionPolicy |
  "target-parent-scoped-users-immich-v1" | "target-shared-users-immich-v1";

export function isOrganizationPermissionPolicy(value: unknown): value is OrganizationPermissionPolicy {
  return value === organizationTargetPermissionPolicy ||
    value === "target-parent-scoped-users-immich-v1" || value === "target-shared-users-immich-v1";
}

/**
 * Persisted policies remain readable, but no production filesystem driver or
 * recovery has been verified for any of them.
 */
export function assertOrganizationPermissionExecutionAvailable(policy: OrganizationPermissionPolicy | undefined): void {
  if (policy !== undefined) {
    throw Object.assign(new Error(
      "Dateiausführung noch nicht verfügbar: Dateisystemtreiber, Zielzugriff für Immich und Recovery sind nicht ausreichend geprüft"
    ), { statusCode: 409, code: "TARGET_PERMISSION_ADAPTER_REQUIRED" });
  }
}
