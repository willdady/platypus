import { tool, type Tool } from "ai";
import { z } from "zod";
import {
  SKILL_BODY_MAX_LENGTH,
  SKILL_BODY_MIN_LENGTH,
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_DESCRIPTION_MIN_LENGTH,
  SKILL_NAME_MAX_LENGTH,
  SKILL_NAME_MIN_LENGTH,
  SKILL_NAME_SOURCE,
  skillBaseSchema,
} from "@platypus/schemas";
import { db } from "../index.ts";
import { buildResourceUrl } from "../utils/resource-url.ts";
import {
  listScoped,
  resolveScopedByName,
  workspaceMutationLockedMessage,
} from "../services/scoped-resource.ts";
import { deleteSkill, upsertSkill } from "../services/skill.ts";
import { ConflictError, LockedError, NotFoundError } from "../errors.ts";
import type { ScopeContext } from "../scope.ts";

const skillFields = skillBaseSchema.shape;

export function createSkillManagementTools(
  workspaceId: string,
  orgId: string,
  frontendUrl: string,
): Record<string, Tool> {
  const ctx: ScopeContext = { orgId, workspaceId };

  const listSkillsTool = tool({
    description:
      "List the skills available in the current workspace, including shared skills attached to it. A skill with scope 'organization' is shared and cannot be edited or deleted here.",
    inputSchema: z.object({}),
    execute: async () => {
      const scoped = await listScoped(db, "skill", ctx);
      return scoped.map(({ row, scope }) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        scope,
      }));
    },
  });

  const getSkillTool = tool({
    description: "Get the full content of a skill by name.",
    inputSchema: z.object({
      name: z.string().describe("The name of the skill to retrieve"),
    }),
    execute: async ({ name }) => {
      const found = await resolveScopedByName(db, "skill", name, ctx);

      if (!found) {
        return { error: "Skill not found" };
      }

      const url = buildResourceUrl(
        frontendUrl,
        orgId,
        workspaceId,
        `skills/${found.row.id}`,
      );

      return { ...found.row, scope: found.scope, url };
    },
  });

  const upsertSkillTool = tool({
    description:
      "Create a new skill or update an existing skill by name. If a skill with the given name already exists in this workspace, it will be updated. Using the name of a shared skill creates this workspace's own version of it — the organization's skill is left untouched. " +
      `The name must match ${SKILL_NAME_SOURCE} (kebab-case, ` +
      `${SKILL_NAME_MIN_LENGTH} to ${SKILL_NAME_MAX_LENGTH} characters, not a ` +
      `reserved command like "compact"); the description is ` +
      `${SKILL_DESCRIPTION_MIN_LENGTH} to ${SKILL_DESCRIPTION_MAX_LENGTH} characters ` +
      `and the body is ${SKILL_BODY_MIN_LENGTH} to ${SKILL_BODY_MAX_LENGTH} characters.`,
    inputSchema: z.object({
      name: skillFields.name.describe(
        `Kebab-case name of the skill, unique within the workspace (${SKILL_NAME_SOURCE}, ${SKILL_NAME_MIN_LENGTH} to ${SKILL_NAME_MAX_LENGTH} characters)`,
      ),
      description: skillFields.description.describe(
        `Short summary of what the skill does and when to use it (${SKILL_DESCRIPTION_MIN_LENGTH} to ${SKILL_DESCRIPTION_MAX_LENGTH} characters)`,
      ),
      body: skillFields.body.describe(
        `The Markdown content of the skill (${SKILL_BODY_MIN_LENGTH} to ${SKILL_BODY_MAX_LENGTH} characters)`,
      ),
    }),
    execute: async ({ name, description, body }) => {
      const row = await upsertSkill(ctx, { name, description, body });

      const url = buildResourceUrl(
        frontendUrl,
        orgId,
        workspaceId,
        `skills/${row.id}`,
      );

      return { ...row, url };
    },
  });

  const deleteSkillTool = tool({
    description:
      "Delete a skill by name. Will fail if the skill is referenced by one or more agents, or if it is a shared skill managed at the organization level.",
    inputSchema: z.object({
      name: z.string().describe("The name of the skill to delete"),
    }),
    execute: async ({ name }) => {
      const existing = await resolveScopedByName(db, "skill", name, ctx);

      if (!existing) {
        return { error: "Skill not found" };
      }

      if (existing.scope === "organization") {
        return { error: workspaceMutationLockedMessage("skill") };
      }

      try {
        await deleteSkill({ kind: "workspace", ctx }, existing.row.id);
        return { success: true };
      } catch (error) {
        if (
          error instanceof NotFoundError ||
          error instanceof LockedError ||
          error instanceof ConflictError
        ) {
          return { error: error.message };
        }
        throw error;
      }
    },
  });

  return {
    listSkills: listSkillsTool,
    getSkill: getSkillTool,
    upsertSkill: upsertSkillTool,
    deleteSkill: deleteSkillTool,
  };
}
