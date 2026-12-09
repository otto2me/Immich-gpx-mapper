import type { AppConfig } from "./config.js";

export async function immichFetch(config: AppConfig, path: string, apiKey: string, init: RequestInit = {}) {
  if (!apiKey) {
    const error = new Error("Immich API ist nicht konfiguriert");
    Object.assign(error, { statusCode: 503 });
    throw error;
  }

  const headers = new Headers(init.headers);
  headers.set("x-api-key", apiKey);
  const response = await fetch(
    `${config.immichApiUrl.replace(/\/+$/, "")}/api/${path}`,
    { ...init, headers }
  );
  if (!response.ok) {
    const error = new Error(`Immich API antwortet mit HTTP ${response.status}`);
    Object.assign(error, { statusCode: 502, upstreamStatus: response.status });
    throw error;
  }
  return response;
}
