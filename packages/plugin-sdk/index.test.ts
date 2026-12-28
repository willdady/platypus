import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { tool } from "ai";
import {
  OLDEST_SUPPORTED_API_VERSION,
  PLUGIN_API_VERSION,
  SANDBOX_TRANSFER_MAX_BYTES,
  type PlatypusPlugin,
  type PluginConfigContext,
  type PluginLogger,
  type SandboxBackend,
  type SandboxBackendContribution,
  type SandboxCallOptions,
  type ToolGateContribution,
  type ToolSetContribution,
  type ToolSetContext,
  type WebBackendContribution,
} from "./index.ts";

describe("@platypuschat/plugin-sdk", () => {
  it("pins the plugin API version", () => {
    expect(PLUGIN_API_VERSION).toBe(4);
  });

  it("supports one previous major (N and N−1)", () => {
    // At v4 the window is `[3, 4]`: a v3 plugin keeps loading on this core, and
    // a v2 plugin no longer does.
    expect(OLDEST_SUPPORTED_API_VERSION).toBe(3);
  });

  it("keeps the byte-transfer cap at 25 MiB", () => {
    expect(SANDBOX_TRANSFER_MAX_BYTES).toBe(25 * 1024 * 1024);
  });
});

// Compile-time contract checks: `pnpm typecheck` enforces these, not the runtime tests above.
const typeChecks = () => {
  expectTypeOf<ToolSetContext["timezone"]>().toEqualTypeOf<string>();
  expectTypeOf<ToolSetContext["sessionId"]>().toEqualTypeOf<string>();
  expectTypeOf<ToolSetContribution["description"]>().toEqualTypeOf<string>();

  const config = z.object({ region: z.string() });
  const typed: PlatypusPlugin<z.infer<typeof config>> = {
    name: "@example/typed",
    version: "0.1.0",
    apiVersion: PLUGIN_API_VERSION,
    configSchema: config,
    contributes: {
      toolSets: [
        {
          id: "typed",
          name: "Typed",
          category: "Test",
          description: "Reads its deploy-time config without a cast",
          tools: (_ctx, plugin) => {
            expectTypeOf(plugin.config).toEqualTypeOf<{ region: string }>();
            return {};
          },
        },
      ],
    },
  };
  void typed;

  // @ts-expect-error a named config type requires its configSchema
  const missingSchema: PlatypusPlugin<{ region: string }> = {
    name: "@example/untyped",
    version: "0.1.0",
    apiVersion: PLUGIN_API_VERSION,
    contributes: { toolSets: [] },
  };
  void missingSchema;

  const staticSet: ToolSetContribution = {
    id: "example",
    name: "Example",
    category: "Utilities",
    description: "A static map of example tools",
    tools: {
      echo: tool({
        description: "Echo the input",
        inputSchema: z.object({ text: z.string() }),
        execute: ({ text }) => text,
      }),
    },
  };
  const staticPlugin: PlatypusPlugin = {
    name: "@example/plugin",
    version: "0.1.0",
    apiVersion: PLUGIN_API_VERSION,
    contributes: { toolSets: [staticSet] },
  };
  void staticPlugin;

  const factoryPlugin: PlatypusPlugin = {
    name: "@example/scoped",
    version: "0.1.0",
    apiVersion: PLUGIN_API_VERSION,
    configSchema: z.object({ region: z.string() }),
    credentialsSchema: z.object({ token: z.string() }),
    contributes: {
      toolSets: [
        {
          id: "scoped",
          name: "Scoped",
          category: "Productivity",
          description: "Needs runtime scope",
          tools: () => ({}),
        },
      ],
    },
  };
  void factoryPlugin;

  const logger: PluginLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
  const shared: PluginConfigContext = {
    config: {},
    credentials: {},
    logger,
  };
  void shared;

  const preSignal: SandboxBackend = {
    shellExec: (_ctx, input) =>
      Promise.resolve({
        stdout: input.command,
        stderr: "",
        exitCode: 0,
        truncated: false,
        durationMs: 1,
      }),
    fsRead: (_ctx, _input) =>
      Promise.resolve({ content: "", lineCount: 0, truncated: false }),
    fsWrite: (_ctx, input) =>
      Promise.resolve({ bytesWritten: input.content.length }),
    fsEdit: (_ctx, _input) => Promise.resolve({ replacements: 1 }),
    fsList: (_ctx, _input) =>
      Promise.resolve({ entries: [], truncated: false }),
    destroy: () => Promise.resolve(),
  };
  void preSignal;

  type Methods = "shellExec" | "fsRead" | "fsWrite" | "fsEdit" | "fsList";
  expectTypeOf<
    Parameters<SandboxBackend[Methods]>[2]
  >().toEqualTypeOf<SandboxCallOptions>();
  expectTypeOf<undefined>().toExtend<SandboxBackend["fsReadBytes"]>();
  expectTypeOf<undefined>().toExtend<SandboxBackend["fsWriteBytes"]>();

  type PinoMethod = (obj: unknown, msg?: string, ...args: unknown[]) => void;
  type Pinoish = Record<"debug" | "info" | "warn" | "error", PinoMethod>;
  expectTypeOf<Pinoish>().toExtend<PluginLogger>();

  const backend: SandboxBackendContribution = {
    backend: "cloud",
    name: "Cloud",
    configSchema: z.object({}),
    credentialsSchema: z.object({}),
    create: (_config, _credentials, plugin) => {
      expectTypeOf(plugin).toEqualTypeOf<PluginConfigContext>();
      return {} as never;
    },
  };
  void backend;

  const webContribution: WebBackendContribution = {
    backend: "searx",
    name: "SearXNG",
    timeoutMs: 5_000,
    createExecutors: (_ctx, plugin) => {
      expectTypeOf(plugin.credentials).toEqualTypeOf<unknown>();
      return {
        web_search: ({ query }) => ({ query, results: [] }),
      };
    },
  };
  void webContribution;

  const gate: ToolGateContribution = {
    id: "screener",
    name: "Screener",
    evaluate: () => ({ verdict: "allow" }),
    evaluateResult: (call, result, _plugin, { signal }) => {
      expectTypeOf(call.toolName).toEqualTypeOf<string>();
      expectTypeOf(result).toEqualTypeOf<unknown>();
      expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
      return { verdict: "deny", reason: "Looks injected." };
    },
  };
  void gate;
};
void typeChecks;
