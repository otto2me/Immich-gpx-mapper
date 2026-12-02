import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";

const project = "mapper-e2e-6ad52af7";
const baseUrl = "http://server:2283/api";
assert.equal((await readFile("/state/.mapper-e2e-owner", "utf8")).trim(), project);
assert.equal((await readFile("/fixtures/.mapper-e2e-owner", "utf8")).trim(), project);

async function request(path, { method = "GET", body, apiKey, accessToken } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method, signal: AbortSignal.timeout(30000),
    headers: { "content-type": "application/json", ...(apiKey ? { "x-api-key": apiKey } : {}),
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (!response.ok) throw new Error(`Isolated test API ${method} ${path}: HTTP ${response.status}`);
  if (response.status === 204) return null;
  try { return await response.json(); }
  catch { throw new Error(`Isolated test API returned invalid JSON: ${method} ${path}`); }
}

function png() {
  function chunk(name, data) {
    const type = Buffer.from(name), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([size, type, data, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(16, 0); header.writeUInt32BE(16, 4);
  header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc(16 * (1 + 16 * 3));
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const offset = y * 49 + 1 + x * 3;
    pixels[offset] = x * 16; pixels[offset + 1] = y * 16; pixels[offset + 2] = 128;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

const version = await request("/server/version");
assert.equal(`${version.major}.${version.minor}.${version.patch}`, "3.3.5");
const credentialsPath = "/state/bootstrap-credentials.json";
let credentials;
try { credentials = JSON.parse(await readFile(credentialsPath, "utf8")); }
catch (error) {
  if (error.code !== "ENOENT") throw error;
}
if (!credentials) {
  const password = randomBytes(32).toString("base64url"), email = "mapper-e2e@example.invalid";
  credentials = { project, email, password, apiKey: null };
  await writeFile(credentialsPath, JSON.stringify(credentials), { flag: "wx", mode: 0o600 });
}
assert.equal(credentials.project, project);
if (!credentials.apiKey) {
  const config = await request("/server/config");
  assert.equal(typeof config.isInitialized, "boolean");
  const { email, password } = credentials;
  if (!config.isInitialized) {
    await request("/auth/admin-sign-up", { method: "POST", body: { email, password, name: "Synthetic Mapper E2E" } });
  }
  const session = await request("/auth/login", { method: "POST", body: { email, password } });
  assert.equal(typeof session.accessToken, "string");
  const key = await request("/api-keys", { method: "POST", accessToken: session.accessToken,
    body: { name: "Isolated synthetic integration tests", permissions: ["all"] } });
  assert.equal(typeof key.secret, "string");
  credentials.apiKey = key.secret;
  await writeFile(credentialsPath, JSON.stringify(credentials), { mode: 0o600 });
}
const owner = await request("/users/me", { apiKey: credentials.apiKey });
assert.equal(owner.email, "mapper-e2e@example.invalid");
assert.equal(owner.isAdmin, true);

const fixturePath = "/state/fixture.json";
let fixture;
try { fixture = JSON.parse(await readFile(fixturePath, "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
if (!fixture) {
  await writeFile("/fixtures/source/mapper-e2e-original.png", png(), { flag: "wx", mode: 0o640 });
  await writeFile("/fixtures/source/mapper-e2e-original.png.xmp",
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:description="Synthetic mapper integration fixture"/></rdf:RDF></x:xmpmeta>',
    { flag: "wx", mode: 0o640 });
  const library = await request("/libraries", { method: "POST", apiKey: credentials.apiKey,
    body: { name: project, ownerId: owner.id, importPaths: ["/external/source", "/external/target"], exclusionPatterns: [] } });
  assert.equal(typeof library.id, "string");
  fixture = { project, libraryId: library.id, ownerId: owner.id };
  await writeFile(fixturePath, JSON.stringify(fixture), { flag: "wx", mode: 0o600 });
  await request(`/libraries/${library.id}/scan`, { method: "POST", apiKey: credentials.apiKey, body: {} });
}
assert.equal(fixture.project, project);
let items = [];
for (let attempt = 0; attempt < 60; attempt++) {
  const result = await request("/search/metadata", { method: "POST", apiKey: credentials.apiKey,
    body: { libraryId: fixture.libraryId, size: 100 } });
  assert.ok(Array.isArray(result.assets?.items));
  items = result.assets.items;
  if (items.length === 1 && items[0].originalPath === "/external/source/mapper-e2e-original.png") break;
  await new Promise(resolve => setTimeout(resolve, 1000));
}
assert.equal(items.length, 1, "Expected exactly one synthetic external asset");
assert.equal(items[0].originalPath, "/external/source/mapper-e2e-original.png");
assert.equal(items[0].ownerId, owner.id);
assert.equal(items[0].libraryId, fixture.libraryId);
const result = { ...fixture, assetId: items[0].id };
await writeFile("/state/imported-fixture.json", JSON.stringify(result), { mode: 0o600 });
console.log(JSON.stringify({ project, version: "3.3.5", syntheticAssets: items.length, fixtureImported: true }));
