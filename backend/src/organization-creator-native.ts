import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppConfig } from "./config.js";
import type { OrganizationCreatorProfile } from "./organization-creator-profiles.js";
import type { OrganizationOperations } from "./organization-operations.js";
import { isOrganizationUuid, organizationAlbumOwnedBy } from "./organization-album-snapshot.js";
import { isCanonicalOrganizationAbsolutePath } from "./organization-source-paths.js";

export type NativeCreatorRoot = { path: string; libraryId: string; ownerId: string };
export type NativeCreatorPreview = { albums: string[]; literal: string };
type NativeExecution = {
  operationId: string;
  operations: OrganizationOperations;
  preview: NativeCreatorPreview;
  verify: () => void;
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const python = "/usr/local/bin/python3.15";
const script = "/opt/immich-folder-album-creator/immich_auto_album.py";
const maxResponse = 32 * 1024 * 1024;
function failure(message: string, cause?: unknown): Error {
  return Object.assign(new Error(message, { cause }), { statusCode: 502 });
}
async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > 1024 * 1024) throw failure("Creator-Anfrage überschreitet die Größenbegrenzung");
    chunks.push(bytes);
  }
  if (!length) return undefined;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch (cause) { throw failure("Ungültige Creator-Anfrage", cause); }
}
async function immich(
  config: AppConfig, key: string, path: string, method: string, data: unknown, signal: AbortSignal
): Promise<{ status: number; data: unknown }> {
  const response = await fetch(`${config.immichApiUrl.replace(/\/+$/, "")}/api/${path}`, {
    method, signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    headers: { "x-api-key": key, ...(data === undefined ? {} : { "content-type": "application/json" }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) })
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxResponse) throw failure("Immich-Antwort überschreitet die Größenbegrenzung");
  let value: unknown;
  try { value = bytes.length ? JSON.parse(bytes.toString("utf8")) : null; }
  catch (cause) { throw failure("Ungültige Immich-Antwort", cause); }
  return { status: response.status, data: value };
}
function inside(root: NativeCreatorRoot, path: string): boolean {
  return path.startsWith(`${root.path}/`);
}
function validateSourceAsset(asset: unknown, roots: NativeCreatorRoot[]): void {
  if (!record(asset) || !isOrganizationUuid(asset.id) || !isOrganizationUuid(asset.ownerId) ||
      typeof asset.originalPath !== "string" ||
      !(asset.libraryId === null || isOrganizationUuid(asset.libraryId))) throw failure("Ungültige Immich-Assetdaten");
  const path = asset.originalPath;
  const match = roots.find((root) => inside(root, path));
  if (match) {
    if (!isCanonicalOrganizationAbsolutePath(path) || /[\u0000-\u001f\u007f]/.test(path) ||
        asset.ownerId !== match.ownerId || asset.libraryId !== match.libraryId) {
      throw failure("Asset im ausgewählten Ordner gehört nicht zur eigenen Immich-Bibliothek");
    }
  } else if (!path.startsWith("/") && roots.some((root) => path.includes(`${root.path}/`))) {
    throw failure("Relativer Immich-Pfad kann nicht sicher einer Creator-Auswahl zugeordnet werden");
  }
}
async function parseNames(literal: string, signal: AbortSignal): Promise<string[]> {
  const code = "import ast,json,sys; v=ast.literal_eval(sys.stdin.read()); print(json.dumps(v,ensure_ascii=True))";
  const child = spawn(python, ["-I", "-c", code], { stdio: ["pipe", "pipe", "pipe"], signal });
  const chunks: Buffer[] = [];
  let length = 0;
  let streamError: unknown;
  child.stdout.on("data", (chunk: Buffer) => { length += chunk.length; if (length <= 1024 * 1024) chunks.push(chunk); else child.kill(); });
  child.stderr.resume();
  child.stdin.on("error", (error) => { streamError = error; });
  child.stdin.end(literal);
  const status = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  if (status !== 0 || length > 1024 * 1024 || streamError) throw failure("Creator-Albumnamen konnten nicht gelesen werden", streamError);
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch (cause) { throw failure("Ungültige Creator-Albumliste", cause); }
  if (!Array.isArray(value) || value.length > 10000 ||
      !value.every((name: unknown) => typeof name === "string" && name.length > 0 && name.length <= 255 &&
        !/[\u0000-\u001f\u007f]/.test(name)) || new Set(value).size !== value.length) {
    throw failure("Ungültige Creator-Albumliste");
  }
  return value;
}

export async function runNativeCreator(
  config: AppConfig, key: string, profile: OrganizationCreatorProfile, roots: NativeCreatorRoot[],
  signal: AbortSignal, execution?: NativeExecution
): Promise<NativeCreatorPreview> {
  if (!key || !roots.length || roots.some((root) => !isCanonicalOrganizationAbsolutePath(root.path) ||
      !isOrganizationUuid(root.ownerId) || root.ownerId !== roots[0].ownerId || !isOrganizationUuid(root.libraryId)) ||
      roots.some((root, index) => roots.some((other, otherIndex) => index !== otherIndex &&
        (root.path === other.path || root.path.startsWith(`${other.path}/`))))) {
    throw failure("Ungültige oder überlappende Creator-Quellordner");
  }
  const token = randomBytes(32).toString("hex");
  const abort = new AbortController();
  const requestSignal = AbortSignal.any([signal, abort.signal]);
  const created = new Set<string>();
  const pending = new Set<Promise<void>>();
  let proxyError: unknown;
  let literal: string | undefined;
  let logBuffer = "", logSize = 0, failedLog = false, completedLog = false;
  let resolveLiteral: (() => void) | undefined;
  const literalReady = new Promise<void>((resolve) => { resolveLiteral = resolve; });
  const server = createServer((request, response) => {
    const work = (async () => {
      requestSignal.throwIfAborted();
      const url = new URL(request.url ?? "", "http://127.0.0.1");
      const method = request.method ?? "";
      const path = url.pathname;
      const actual = request.headers["x-api-key"];
      if (!(method === "GET" && path === "/api/server/version") &&
          (typeof actual !== "string" || actual.length !== token.length ||
          !timingSafeEqual(Buffer.from(actual), Buffer.from(token)))) {
        response.writeHead(401).end();
        return;
      }
      const albumMatch = /^\/api\/albums\/([0-9a-f-]+)(\/assets)?$/.exec(path);
      const readAllowed = method === "GET" && (["/api/server/version", "/api/albums", "/api/users"].includes(path) ||
        !!albumMatch && !albumMatch[2] && isOrganizationUuid(albumMatch[1])) ||
        method === "POST" && path === "/api/search/metadata";
      const writeAllowed = !!execution && (
        method === "POST" && path === "/api/albums" ||
        method === "PUT" && !!albumMatch?.[2] && isOrganizationUuid(albumMatch[1]) ||
        method === "PATCH" && !!albumMatch && !albumMatch[2] && isOrganizationUuid(albumMatch[1])
      );
      if (!readAllowed && !writeAllowed) throw failure("Nicht erlaubter Creator-API-Aufruf");
      const data = await body(request);
      let step: string | undefined;
      if (writeAllowed && execution) {
        await literalReady;
        if (literal !== execution.preview.literal) throw failure("Creator-Albumliste hat sich geändert; erneut prüfen");
        execution.verify();
        if (method === "POST") {
          if (!record(data) || Object.keys(data).length !== 1 || typeof data.albumName !== "string" ||
              !execution.preview.albums.includes(data.albumName)) throw failure("Nicht bestätigtes Creator-Album");
        } else if (method === "PUT" && albumMatch) {
          if (!record(data) || Object.keys(data).length !== 1 || !Array.isArray(data.ids) ||
              !data.ids.length || data.ids.length > 100 || !data.ids.every(isOrganizationUuid) ||
              new Set(data.ids).size !== data.ids.length) throw failure("Ungültige Creator-Assetzuordnung");
          const ids: string[] = data.ids;
          const album = await immich(config, key, `albums/${albumMatch[1]}`, "GET", undefined, requestSignal);
          if (album.status !== 200 || !record(album.data) || album.data.id !== albumMatch[1] ||
              !organizationAlbumOwnedBy(album.data, roots[0].ownerId) || typeof album.data.albumName !== "string" ||
              !execution.preview.albums.includes(album.data.albumName)) throw failure("Creator-Zielalbum ist nicht bestätigt");
          for (let offset = 0; offset < ids.length; offset += 10) {
            const results = await Promise.all(ids.slice(offset, offset + 10).map((id) =>
              immich(config, key, `assets/${id}`, "GET", undefined, requestSignal)));
            for (const [index, item] of results.entries()) {
              const asset = item.data;
              if (item.status !== 200 || !record(asset) || asset.id !== ids[offset + index]) {
                throw failure("Creator-Asset konnte nicht erneut geprüft werden");
              }
              validateSourceAsset(asset, roots);
              const assetPath = asset.originalPath;
              if (typeof assetPath !== "string" || !roots.some((root) => inside(root, assetPath))) {
                throw failure("Creator-Asset liegt außerhalb der ausgewählten Ordner");
              }
            }
          }
        } else if (method === "PATCH" && albumMatch) {
          if (!created.has(albumMatch[1]) || !record(data) ||
              Object.entries(data).some(([field, value]) => !["description", "order", "albumThumbnailAssetId", "isActivityEnabled"].includes(field) ||
                !(value === null || field === "isActivityEnabled" && value === false))) {
            throw failure("Nicht erlaubte Creator-Albumänderung");
          }
        }
        execution.verify();
        requestSignal.throwIfAborted();
        step = execution.operations.beginNativeCreatorStep(execution.operationId, method, path, data);
      }
      requestSignal.throwIfAborted();
      const result = await immich(config, key, `${path.slice(5)}${url.search}`, method, data, requestSignal);
      if (path === "/api/search/metadata" && result.status === 200) {
        if (!record(result.data) || !record(result.data.assets) || !Array.isArray(result.data.assets.items)) {
          throw failure("Ungültige Immich-Assetsuche");
        }
        const albumSearch = record(data) && (Array.isArray(data.albumIds) || record(data.filter) && "albumIds" in data.filter);
        if (!albumSearch) for (const asset of result.data.assets.items) validateSourceAsset(asset, roots);
      }
      if (writeAllowed && execution && step) {
        if (result.status < 200 || result.status >= 300) throw failure(`Immich-Schreibaufruf fehlgeschlagen (HTTP ${result.status})`);
        if (method === "POST") {
          if (!record(result.data) || !isOrganizationUuid(result.data.id) ||
              !organizationAlbumOwnedBy(result.data, roots[0].ownerId) || !record(data) || result.data.albumName !== data.albumName) {
            throw failure("Immich lieferte ein ungültiges neues Album");
          }
          created.add(result.data.id);
        }
        if (method === "PUT") {
          if (!record(data) || !Array.isArray(data.ids)) throw failure("Ungültige Creator-Assetzuordnung");
          const ids: unknown[] = data.ids;
          if (!Array.isArray(result.data) ||
              result.data.length !== ids.length ||
              result.data.some((item: unknown) => !record(item) || !ids.includes(item.id) ||
                !(item.success === true || item.success === false && item.error === "duplicate")) ||
              new Set(result.data.map((item: { id: string }) => item.id)).size !== ids.length) {
            throw failure("Immich meldet eine unvollständige Creator-Assetzuordnung");
          }
        }
        execution.operations.confirmNativeCreatorStep(execution.operationId, step, result.data);
      } else if (result.status >= 400 && !(path === "/api/search/metadata" && result.status === 400)) {
        throw failure(`Immich-Leseaufruf fehlgeschlagen (HTTP ${result.status})`);
      }
      response.writeHead(result.status, { "content-type": "application/json" });
      response.end(JSON.stringify(result.data));
    })().catch((error: unknown) => {
      if (!proxyError) proxyError = error;
      abort.abort();
      if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Creator-Anfrage abgewiesen" }));
    });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let temporaryDirectory: string | undefined;
  let keyFile: string | undefined;
  try {
    const port = (server.address() as AddressInfo).port;
    temporaryDirectory = await mkdtemp(join(tmpdir(), "immich-creator-"));
    keyFile = join(temporaryDirectory, "proxy-key");
    await writeFile(keyFile, token, { mode: 0o600, flag: "wx" });
    const args = ["-I", script, roots[0].path, `http://127.0.0.1:${port}/api/`, keyFile,
      "--api-key-type=file", "--mode=CREATE", "--max-retry-count=1", "--api-timeout=60",
      "--chunk-size=100", "--log-level=INFO", `--album-levels=${profile.albumLevels.join(",")}`,
      `--album-separator=${profile.albumSeparator}`, "--path-filter-regex=(?s)[^/].*",
      ...roots.slice(1).flatMap((root) => ["--root-path", root.path]),
      ...(profile.includeAssignedAssets ? ["--find-assets-in-albums"] : []),
      ...(execution ? ["--unattended"] : [])];
    const child = spawn(python, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", IS_DOCKER: "1" }
    });
    if (!child.stdout || !child.stderr) throw failure("Creator-Ausgabekanäle nicht verfügbar");
    child.stdout.resume();
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      logSize += Buffer.byteLength(chunk);
      if (logSize > 4 * 1024 * 1024) { child.kill("SIGKILL"); return; }
      const lines = (logBuffer + chunk).split("\n");
      logBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const match = / level=info msg="Album list: (.*)"\r?$/.exec(line);
        if (match && literal === undefined) { literal = match[1]; resolveLiteral?.(); }
        if (/ level=info msg="\d+ albums created"\r?$/.test(line)) completedLog = true;
        if (/ level=(?:warning|error|critical) /.test(line) &&
            !/ level=warning msg="Using the threads argument is deprecated\. It will be removed in a future version!"\r?$/.test(line)) {
          failedLog = true;
          abort.abort();
        }
      }
    });
    const kill = () => {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
      timer.unref();
      child.once("close", () => clearTimeout(timer));
    };
    if (requestSignal.aborted) kill();
    else requestSignal.addEventListener("abort", kill, { once: true });
    let status: number | null;
    try {
      status = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
    } finally { requestSignal.removeEventListener("abort", kill); }
    resolveLiteral?.();
    await Promise.all(pending);
    if (status !== 0 || logSize > 4 * 1024 * 1024 || proxyError || literal === undefined ||
        failedLog || signal.aborted || execution && !completedLog) {
      throw failure("Original-Creator konnte nicht erfolgreich ausgeführt werden", proxyError);
    }
    if (execution && literal !== execution.preview.literal) throw failure("Creator-Albumliste hat sich geändert; erneut prüfen");
    return { albums: await parseNames(literal, signal), literal };
  } finally {
    abort.abort();
    resolveLiteral?.();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await Promise.all(pending);
    if (temporaryDirectory) {
      if (keyFile) {
        try { await unlink(keyFile); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
      await rmdir(temporaryDirectory);
    }
  }
}
