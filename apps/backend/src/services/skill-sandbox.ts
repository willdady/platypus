import type {
  SandboxBackend,
  SandboxCallOptions,
  SandboxContext,
} from "@platypuschat/plugin-sdk";
import { logger } from "../logger.ts";
import {
  createSandboxBackend,
  loadSandboxContext,
} from "../sandbox/open-row.ts";
import { shQuote } from "../sandbox/transport.ts";
import { runCloser } from "../tools/closers.ts";
import { buildSkillMd, startsWithShebang } from "./skill-bundle-format.ts";
import {
  fieldsOf,
  hashSkillRow,
  listSkillFiles,
  readStoredSkillFile,
  type SkillFileRow,
} from "./skill-bundle.ts";
import type { SkillLoadResult } from "@platypus/schemas";
import type { Database } from "./scoped-resource.ts";
import type { SkillRow } from "./skill.ts";
import { resolveOwned } from "./workspace-resource.ts";

export const skillSandboxDirectory = (name: string) =>
  `.platypus/skills/${name}`;

// why: Skill names never start with '.', so no Skill's directory is this one
const manifestPath = (name: string) => `.platypus/skills/.hashes/${name}`;

export type SkillSandboxAccess = {
  workspaceId: string;
  hasSandboxToolSet: boolean;
  signal?: AbortSignal;
};

type SkillNotCopiedReason = "no-toolset" | "no-sandbox" | "failed";

type SkillCopyOutcome =
  | { kind: "copied"; directory: string; skipped: string[] }
  | { kind: "not-copied"; reason: SkillNotCopiedReason };

const exec = async (
  backend: SandboxBackend,
  ctx: SandboxContext,
  command: string,
  options: SandboxCallOptions,
) => {
  const result = await backend.shellExec(ctx, { command }, options);
  if (result.exitCode !== 0) {
    throw new Error(`'${command}' exited ${result.exitCode}: ${result.stderr}`);
  }
};

const syncSkill = async (
  database: Database,
  backend: SandboxBackend,
  ctx: SandboxContext,
  row: SkillRow,
  files: SkillFileRow[],
  options: SandboxCallOptions,
): Promise<string[]> => {
  const writeBytes = backend.fsWriteBytes?.bind(backend);
  const skipped = writeBytes
    ? []
    : files.filter((file) => !file.isText).map((file) => file.path);
  // why: a text-only copy is redone with its binaries once a backend can take bytes
  const hash = row.bundleHash ?? (await hashSkillRow(database, row));
  const stamp = writeBytes ? hash : `${hash} text-only`;
  const manifest = manifestPath(row.name);

  const current = await backend
    .fsRead(ctx, { path: manifest }, options)
    .catch(() => null);
  if (current?.content === stamp) return skipped;

  const directory = skillSandboxDirectory(row.name);
  await exec(backend, ctx, `rm -rf -- ${shQuote(directory)}`, options);
  await backend.fsWrite(
    ctx,
    {
      path: `${directory}/SKILL.md`,
      content: buildSkillMd({
        fields: fieldsOf(row),
        frontmatter: row.frontmatter,
      }),
      mode: "overwrite",
    },
    options,
  );

  const executable: string[] = [];
  for (const file of files) {
    if (!file.isText && !writeBytes) continue;
    const data = await readStoredSkillFile(file);
    if (!data) throw new Error(`Skill file missing: ${file.path}`);
    const path = `${directory}/${file.path}`;
    if (writeBytes) {
      await writeBytes(ctx, { path, bytes: data }, options);
    } else {
      await backend.fsWrite(
        ctx,
        { path, content: data.toString("utf8"), mode: "overwrite" },
        options,
      );
    }
    if (file.isText && startsWithShebang(data)) executable.push(path);
  }
  if (executable.length > 0) {
    await exec(
      backend,
      ctx,
      `chmod +x -- ${executable.map(shQuote).join(" ")}`,
      options,
    );
  }

  // why: written last, so a copy that fails part way is redone on the next load
  await backend.fsWrite(
    ctx,
    { path: manifest, content: stamp, mode: "overwrite" },
    options,
  );
  return skipped;
};

const copySkillToSandbox = async (
  database: Database,
  row: SkillRow,
  files: SkillFileRow[],
  access: SkillSandboxAccess,
): Promise<SkillCopyOutcome> => {
  if (!access.hasSandboxToolSet) {
    return { kind: "not-copied", reason: "no-toolset" };
  }
  const sandbox = await resolveOwned(database, "sandbox", {
    workspaceId: access.workspaceId,
  });
  if (!sandbox) return { kind: "not-copied", reason: "no-sandbox" };

  const action = "copy a skill into it";
  let backend: SandboxBackend;
  try {
    backend = createSandboxBackend(sandbox, action);
  } catch {
    // why: such a Sandbox gives the turn no Sandbox tools, and resolving those already logged it
    return { kind: "not-copied", reason: "no-toolset" };
  }
  try {
    const ctx = await loadSandboxContext(sandbox, action);
    const skipped = await syncSkill(database, backend, ctx, row, files, {
      signal: access.signal ?? new AbortController().signal,
    });
    return {
      kind: "copied",
      directory: skillSandboxDirectory(row.name),
      skipped,
    };
  } catch (err) {
    logger.warn(
      { err, skillId: row.id, sandboxId: sandbox.id },
      "Could not copy a skill into the Sandbox",
    );
    return { kind: "not-copied", reason: "failed" };
  } finally {
    await runCloser(() => backend.close?.(), {
      workspaceId: access.workspaceId,
      sandboxId: sandbox.id,
    });
  }
};

const READ_SKILL_FILE_NOTE =
  "Read a text file with the readSkillFile tool, passing its path relative to the skill's root.";

const NOT_COPIED_REASONS: Record<SkillNotCopiedReason, string> = {
  "no-toolset":
    "This agent has no Sandbox tools, so the skill was not copied into a Sandbox.",
  "no-sandbox":
    "This workspace has no Sandbox, so the skill was not copied into one.",
  failed: "The skill could not be copied into the Sandbox this time.",
};

const loadNote = (copy: SkillCopyOutcome, needsSandbox: boolean): string => {
  if (copy.kind === "copied") {
    const skipped =
      copy.skipped.length > 0
        ? ` These binary files could not be copied, because this Sandbox only takes text files: ${copy.skipped.join(", ")}.`
        : "";
    return `This skill's files are copied into the Sandbox at ${copy.directory}; relative paths in the skill resolve against that directory.${skipped}`;
  }
  const warning = needsSandbox
    ? " This skill's scripts and binary assets can't be used here."
    : "";
  return `${NOT_COPIED_REASONS[copy.reason]} ${READ_SKILL_FILE_NOTE}${warning}`;
};

export const skillLoadResult = async (
  database: Database,
  row: SkillRow,
  access: SkillSandboxAccess,
): Promise<SkillLoadResult> => {
  const files = await listSkillFiles(database, row.id);
  if (files.length === 0) return { name: row.name, body: row.body };
  const copy = await copySkillToSandbox(database, row, files, access);
  return {
    name: row.name,
    body: row.body,
    files: files.map(({ path, isText }) => ({ path, isText })),
    ...(copy.kind === "copied" && { directory: copy.directory }),
    note: loadNote(copy, row.needsSandbox),
  };
};
