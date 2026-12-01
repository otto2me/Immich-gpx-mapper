export async function withOrganizationReadDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>, timeoutMs = 120_000
): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new Error("Ungültiges Zeitlimit für Organisationsprüfung");
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  try {
    const result = await read(deadline);
    deadline.throwIfAborted();
    return result;
  } catch (error) {
    if (deadline.aborted) {
      throw Object.assign(new Error(`Organisationsprüfung hat das Zeitlimit von ${timeoutMs / 1000} Sekunden überschritten`, { cause: error }), { statusCode: 504 });
    }
    throw error;
  }
}
