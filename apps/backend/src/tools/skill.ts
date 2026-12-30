import { tool } from "ai";
import { z } from "zod";
import { db } from "../index.ts";
import { resolveAssignedSkillByName } from "../services/skill-resolution.ts";
import {
  findSkillFileByPath,
  readStoredSkillFile,
} from "../services/skill-bundle.ts";
import type { SkillLoadResult } from "@platypus/schemas";
import { skillLoadResult } from "../services/skill-sandbox.ts";
import { normaliseBundlePath } from "../services/skill-bundle-format.ts";
import { isRecord } from "../utils/is-record.ts";
import type { RowOf } from "../services/scoped-resource.ts";
import type { ModelMessage, Tool } from "ai";
import {
  LOAD_SKILL_TOOL_NAME,
  READ_SKILL_FILE_TOOL_NAME,
} from "./turn-tool-names.ts";

export const SKILL_FILE_READ_MAX_BYTES = 1024 * 1024;

const resolveForModel = async (
  name: string,
  orgId: string,
  workspaceId: string,
  permittedSkillIds: string[],
  invokedByUser = false,
): Promise<{ row: RowOf["skill"] } | { error: string }> => {
  const resolution = await resolveAssignedSkillByName(
    db,
    name,
    { orgId, workspaceId },
    permittedSkillIds,
  );

  if (resolution.kind === "unassigned") {
    return { error: `Skill '${name}' is not assigned to this agent` };
  }
  if (resolution.kind === "not-found") {
    return { error: `Skill '${name}' not found` };
  }
  if (resolution.row.disableModelInvocation && !invokedByUser) {
    return { error: `Skill '${name}' can only be invoked by a user` };
  }
  return { row: resolution.row };
};

// why: loadSkill refuses these Skills, so a loaded one in the conversation came from the user's slash command
const skillIsLoaded = (messages: ModelMessage[], name: string): boolean =>
  messages.some(
    (message) =>
      message.role === "tool" &&
      message.content.some(
        (part) =>
          part.type === "tool-result" &&
          part.toolName === LOAD_SKILL_TOOL_NAME &&
          part.output.type === "json" &&
          isRecord(part.output.value) &&
          part.output.value.name === name,
      ),
  );

export const createLoadSkillTool = (
  orgId: string,
  workspaceId: string,
  permittedSkillIds: string[],
  hasSandboxToolSet: boolean,
) =>
  tool({
    description:
      "Load the full content of a skill by name. Use this when a user request relates to one of the available skills.",
    inputSchema: z.object({
      name: z.string().describe("The kebab-case name of the skill to load"),
    }),
    execute: async (
      { name }: { name: string },
      { abortSignal },
    ): Promise<SkillLoadResult | { error: string }> => {
      const found = await resolveForModel(
        name,
        orgId,
        workspaceId,
        permittedSkillIds,
      );
      if ("error" in found) return found;
      return skillLoadResult(db, found.row, {
        workspaceId,
        hasSandboxToolSet,
        signal: abortSignal,
      });
    },
  });

export const createReadSkillFileTool = (
  orgId: string,
  workspaceId: string,
  permittedSkillIds: string[],
) =>
  tool({
    description:
      "Read a text file bundled with a skill. Use the paths loadSkill lists for the skill, relative to the skill's root.",
    inputSchema: z.object({
      name: z.string().describe("The kebab-case name of the skill"),
      path: z
        .string()
        .describe("The file's path relative to the skill's root, as listed"),
    }),
    execute: async (
      { name, path }: { name: string; path: string },
      { messages },
    ) => {
      const found = await resolveForModel(
        name,
        orgId,
        workspaceId,
        permittedSkillIds,
        skillIsLoaded(messages, name),
      );
      if ("error" in found) return found;

      let normalised: string;
      try {
        normalised = normaliseBundlePath(path);
      } catch (error) {
        return { error: (error as Error).message };
      }

      const file = await findSkillFileByPath(found.row.id, normalised);
      if (!file) {
        return { error: `Skill '${name}' has no file '${normalised}'` };
      }
      if (!file.isText) {
        return {
          error: `'${normalised}' is a binary file; using it needs a Sandbox`,
        };
      }
      if (file.size > SKILL_FILE_READ_MAX_BYTES) {
        return {
          error: `'${normalised}' is larger than the ${SKILL_FILE_READ_MAX_BYTES / 1024 / 1024} MiB readSkillFile limit`,
        };
      }

      const data = await readStoredSkillFile(file);
      if (!data) return { error: `'${normalised}' could not be read` };
      return { path: normalised, content: data.toString("utf8") };
    },
  });

export const addSkillTools = (
  tools: Record<string, Tool>,
  args: {
    orgId: string;
    workspaceId: string;
    permittedSkillIds: string[];
    hasSandboxToolSet: boolean;
  },
): void => {
  if (args.permittedSkillIds.length === 0) return;
  tools[LOAD_SKILL_TOOL_NAME] = createLoadSkillTool(
    args.orgId,
    args.workspaceId,
    args.permittedSkillIds,
    args.hasSandboxToolSet,
  );
  tools[READ_SKILL_FILE_TOOL_NAME] = createReadSkillFileTool(
    args.orgId,
    args.workspaceId,
    args.permittedSkillIds,
  );
};
