import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../dist/database.js";
import { defaultSettings, readSettings, writeSettings, validateSettings } from "../dist/settings.js";

test("settings persist, default the new preview limit for old records and reject invalid values", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "mapper-settings-"));
  const database = await openDatabase({ dataDir });
  try {
    assert.deepEqual(readSettings(database), defaultSettings);
    database.prepare("INSERT INTO app_settings(key, value) VALUES('settings', ?)").run(JSON.stringify({
      sharingEnabled: true, komootDefault: "embed", backupMode: "off", backupIntervalDays: 3, backupKeep: 10
    }));
    assert.deepEqual(readSettings(database), defaultSettings);
    const changed = { ...defaultSettings, sharingEnabled: false, komootDefault: "local", backupMode: "both", backupIntervalDays: 2, backupKeep: 4 };
    writeSettings(database, changed);
    assert.deepEqual(readSettings(database), changed);
    for (const invalid of [
      { backupKeep: 0 }, { backupIntervalDays: -1 }, { backupMode: "invalid" },
      { sharingEnabled: "yes" }, { komootDefault: "other" },
      { organizationPreviewMaxGb: 0 }, { organizationPreviewMaxGb: 201 },
      { organizationPreviewMaxGb: 1.5 }
    ]) {
      assert.throws(() => validateSettings({ ...changed, ...invalid }));
    }
    assert.deepEqual(readSettings(database), changed);
  } finally { database.close(); await rm(dataDir, { recursive: true, force: true }); }
});