import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./database.js";
import { registerAuth } from "./auth.js";
import { registerImmichRoutes } from "./immich.js";
import { registerTourRoutes } from "./tours.js";
import { registerKomootRoutes } from "./komoot.js";
import { registerReportRoutes } from "./reports.js";
import { registerAdminRoutes } from "./admin.js";
import { readSettings } from "./settings.js";
import { recoverInterruptedRestore } from "./backups.js";
import { registerAccessRoutes } from "./access.js";
import { registerAlbumOrganizationRoutes } from "./album-organization.js";
import { registerNativeCreatorRoutes } from "./organization-creator-native-routes.js";
import { OrganizationOperations } from "./organization-operations.js";

const config = loadConfig();
const database = await openDatabase(config);
await recoverInterruptedRestore(database, config);

const app = Fastify({
  logger: true,
  trustProxy: true
});

const { encryptionKey } = await registerAuth(app, config, database);
registerAccessRoutes(app, database, encryptionKey);
const organizationOperations = await OrganizationOperations.open(config.dataDir);
app.addHook("onClose", async () => organizationOperations.close());
const interruptedOrganization = organizationOperations.unresolved();
if (interruptedOrganization?.kind === "creator" && interruptedOrganization.state === "running") {
  organizationOperations.requireRecovery(interruptedOrganization.id);
  app.log.warn({ operationId: interruptedOrganization.id }, "Interrupted Creator operation requires explicit recovery");
}
registerAlbumOrganizationRoutes(app, config, database, encryptionKey, organizationOperations);
const immich = await registerImmichRoutes(app, config, database, encryptionKey);
await registerTourRoutes(app, database, config);
await registerKomootRoutes(app);
await registerReportRoutes(app, database, immich.albumContainsAssets);
const backups = await registerAdminRoutes(app, database, config, organizationOperations);
registerNativeCreatorRoutes(app, config, database, encryptionKey, organizationOperations, backups);

app.get("/api/config", async () => ({
  immichWebUrl: config.immichWebUrl,
  sharingEnabled: readSettings(database).sharingEnabled,
  komootDefault: readSettings(database).komootDefault
}));

app.get("/api/health", async () => ({
  status: "ok",
  immichConfigured: Boolean(database.prepare("SELECT 1 FROM users WHERE immich_api_key IS NOT NULL LIMIT 1").get()),
  authenticatedAccessRequired: true
}));

const staticDir = process.env.STATIC_DIR ?? resolve("public");
if (existsSync(staticDir)) {
  await app.register(fastifyStatic, {
    root: staticDir
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ message: "Not found" });
    }

    return reply.sendFile("index.html");
  });
}

await app.listen({
  host: process.env.HOST ?? "0.0.0.0",
  port: config.port
});
