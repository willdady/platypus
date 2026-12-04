import { beforeAll, describe, expect, it, vi } from "vitest";
import { asSchema, type Tool } from "ai";
import type { PlatypusPlugin, ToolSetContext } from "@platypuschat/plugin-sdk";

vi.mock("../index.ts", () => {
  const query = {
    from: () => query,
    where: () => query,
    limit: () => Promise.resolve([]),
  };
  return { db: { select: () => query } };
});
vi.mock("../services/event-dispatch.ts", () => ({ dispatchEvent: vi.fn() }));
vi.mock("../services/sub-agent-validation.ts", () => ({
  validateSubAgentAssignment: vi.fn(),
}));
vi.mock("../storage/index.ts", () => ({ getStorage: vi.fn() }));

import { loadPlugins } from "../plugins/loader.ts";
import { BUILTIN_PLUGINS } from "../plugins/builtin.ts";
import { SANDBOX_TOOLSET_ID, getToolSets } from "./index.ts";
import { createSandboxTools } from "../sandbox/tools.ts";
import type { SandboxBackend, SandboxContext } from "../sandbox/types.ts";

const KEBAB_CASE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const ctx: ToolSetContext = {
  workspaceId: "ws-1",
  agentId: "a-1",
  orgId: "org-1",
  frontendUrl: "http://localhost:3000",
  userId: "u-1",
  timezone: "UTC",
  sessionId: "chat-1",
  registerCloser: () => {},
};

const undescribedFields = async (tools: Record<string, Tool>) => {
  const missing: string[] = [];
  for (const [name, t] of Object.entries(tools)) {
    const schema = (await asSchema(t.inputSchema).jsonSchema) as {
      properties?: Record<string, { description?: string }>;
    };
    for (const [field, prop] of Object.entries(schema.properties ?? {})) {
      if (!prop.description) missing.push(`${name}.${field}`);
    }
  }
  return missing;
};

describe("core tool sets", () => {
  const coreToolSets = new Map<string, Record<string, Tool>>();

  beforeAll(async () => {
    const toolSetPlugins: string[] = [];
    for (const [name, load] of Object.entries(BUILTIN_PLUGINS)) {
      const { plugin } = (await load()) as { plugin: PlatypusPlugin };
      if (plugin.contributes.toolSets?.length) toolSetPlugins.push(name);
    }
    await loadPlugins({ pluginNames: toolSetPlugins });
    for (const set of getToolSets()) {
      if (set.id === SANDBOX_TOOLSET_ID) {
        coreToolSets.set(
          set.id,
          createSandboxTools(
            {} as unknown as SandboxBackend,
            {} as unknown as SandboxContext,
            {},
            () =>
              Promise.resolve({
                passthroughFileTypes: [],
                maxExtractedTextChars: 0,
              }),
          ),
        );
        continue;
      }
      coreToolSets.set(
        set.id,
        await set.buildTurnTools(ctx, undefined, () => {}),
      );
    }
  });

  it("names every core tool set in kebab-case", () => {
    const ids = [...coreToolSets.keys()];
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !KEBAB_CASE.test(id))).toEqual([]);
  });

  it("describes every input field of every core tool", async () => {
    const missing: string[] = [];
    for (const [id, tools] of coreToolSets) {
      for (const field of await undescribedFields(tools)) {
        missing.push(`${id}: ${field}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
