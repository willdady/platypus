import {
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const tempDir = mkdtempSync(path.join(tmpdir(), "platypus-pglite-test-"));

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(tempDir, { recursive: true, force: true });
});

it("rebuilds the shared dump when a killed run left its lock behind", async () => {
  vi.stubEnv("TMPDIR", tempDir);
  const { migratedPglite } = await import("./migrated-pglite.test-fixtures.ts");
  const firstMigration = "0000_fearless_red_shift";
  await (await migratedPglite(firstMigration)).close();

  const cacheDir = path.join(tempDir, "platypus-pglite-cache");
  const [dump] = readdirSync(cacheDir);
  const lock = path.join(cacheDir, `${dump}.lock`);
  renameSync(path.join(cacheDir, dump), lock);
  const longAgo = new Date(Date.now() - 60_000);
  utimesSync(lock, longAgo, longAgo);

  await (await migratedPglite(firstMigration)).close();
  expect(readdirSync(cacheDir)).toEqual([dump]);
});
