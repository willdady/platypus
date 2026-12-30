import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

const drizzleDir = new URL("../../drizzle/", import.meta.url);
const tags = (
  JSON.parse(
    readFileSync(new URL("meta/_journal.json", drizzleDir), "utf8"),
  ) as { entries: { tag: string }[] }
).entries.map((e) => e.tag);

export const applyMigration = async (pg: PGlite, tag: string) => {
  const sql = readFileSync(new URL(`${tag}.sql`, drizzleDir), "utf8");
  for (const statement of sql.split("--> statement-breakpoint")) {
    await pg.exec(statement);
  }
};

const cacheDir = path.join(tmpdir(), "platypus-pglite-cache");

const migrationKeys = (until?: string) => {
  const hash = createHash("sha256");
  hash.update(until ?? "all");
  for (const tag of tags) {
    if (tag === until) break;
    hash.update(tag);
    hash.update(readFileSync(new URL(`${tag}.sql`, drizzleDir)));
  }
  return hash.digest("hex").slice(0, 24);
};

const buildBase = async (until?: string): Promise<Blob> => {
  const pg = await PGlite.create({ extensions: { vector } });
  await pg.exec("CREATE EXTENSION vector;");
  for (const tag of tags) {
    if (tag === until) break;
    await applyMigration(pg, tag);
  }
  const dump = await pg.dumpDataDir(undefined, true);
  await pg.close();
  return dump;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

// why: a killed run leaves its lock behind; under the 30s test timeout so waiters recover, and a wrong guess only builds twice
const STALE_LOCK_MS = 15_000;

// why: replaying 119 migrations in every test is slow; share one dump per migration prefix across files and workers
const baseDump = async (until?: string): Promise<Blob> => {
  const cacheFile = path.join(cacheDir, `${migrationKeys(until)}.tar`);
  const load = () => new Blob([readFileSync(cacheFile)]);
  if (existsSync(cacheFile)) return load();

  mkdirSync(cacheDir, { recursive: true });
  const lockFile = `${cacheFile}.lock`;
  for (;;) {
    let fd: number;
    try {
      fd = openSync(lockFile, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (existsSync(cacheFile)) return load();
      const lock = statSync(lockFile, { throwIfNoEntry: false });
      if (lock && Date.now() - lock.mtimeMs > STALE_LOCK_MS) {
        rmSync(lockFile, { force: true });
        continue;
      }
      await sleep(50);
      continue;
    }
    try {
      if (existsSync(cacheFile)) return load();
      const dump = await buildBase(until);
      const temp = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(temp, Buffer.from(await dump.arrayBuffer()));
      renameSync(temp, cacheFile);
      return dump;
    } finally {
      closeSync(fd);
      try {
        unlinkSync(lockFile);
      } catch {
        // why: another worker may already have removed a stale lock; the cache file is what matters
      }
    }
  }
};

export const migratedPglite = async (until?: string): Promise<PGlite> => {
  const dump = await baseDump(until);
  return PGlite.create({ loadDataDir: dump, extensions: { vector } });
};
