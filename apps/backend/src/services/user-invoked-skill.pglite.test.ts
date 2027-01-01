import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { strToU8, zipSync } from "fflate";
import type { LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { migratedPglite } from "../db/migrated-pglite.test-fixtures.ts";
import { useTempDiskStorage } from "../test-utils.ts";
import type { RunSink } from "../runs/types.ts";
import type { WorkspaceScope } from "../scope.ts";
import type { PlatypusUIMessage } from "../types.ts";

const { holder, provider } = vi.hoisted(() => ({
  holder: { db: undefined as ReturnType<typeof drizzle> | undefined },
  provider: { model: undefined as MockLanguageModelV3 | undefined },
}));

vi.mock("../index.ts", () => ({
  get db() {
    return holder.db!;
  },
}));

vi.mock("./provider.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./provider.ts")>()),
  openProvider: () => ({ languageModel: () => provider.model! }),
}));

useTempDiskStorage();

const { agentRunner } = await import("../runs/agent-runner.ts");
const { importSkillBundle } = await import("./skill-bundle.ts");
const { seedUserInvokedSkill } = await import("./slash-command.ts");

const scope: WorkspaceScope = {
  orgId: "org-1",
  workspaceId: "ws-1",
  isWorkspaceOwner: true,
  principal: { kind: "user", userId: "u-1", name: "Olive" },
};

let pg: PGlite;

beforeAll(async () => {
  pg = await migratedPglite();
  holder.db = drizzle(pg);
  await pg.exec(`
    INSERT INTO "user" ("id", "name", "email", "email_verified", "created_at", "updated_at")
      VALUES ('u-1', 'Olive', 'olive@example.com', true, now(), now());
    INSERT INTO "organization" ("id", "name") VALUES ('org-1', 'Acme');
    INSERT INTO "workspace" ("id", "organization_id", "owner_id", "name")
      VALUES ('ws-1', 'org-1', 'u-1', 'Support');
    INSERT INTO "provider" ("id", "organization_id", "name", "provider_type", "api_key", "modelIds", "memory_extraction_model_id")
      VALUES ('p-1', 'org-1', 'P', 'OpenAI', 'k', '[{"id":"m","passthroughFileTypes":[]}]', 'm');
    INSERT INTO "attachment" ("id", "workspace_id", "resource_type", "resource_id")
      VALUES ('att-' || 'p-1' || '-' || 'ws-1', 'ws-1', 'provider', 'p-1');
  `);
}, 60_000);

beforeEach(async () => {
  await pg.exec(`DELETE FROM "agent"; DELETE FROM "skill";`);
  const skill = await importSkillBundle(
    { kind: "workspace", ctx: { orgId: "org-1", workspaceId: "ws-1" } },
    zipSync({
      "pdf/SKILL.md": strToU8(
        "---\nname: pdf\ndescription: Work with PDFs.\ndisable-model-invocation: true\n---\nRead forms.md first.\n",
      ),
      "pdf/forms.md": strToU8("# Forms"),
    }),
  );
  await pg.exec(`
    INSERT INTO "agent" ("id", "workspace_id", "provider_id", "name", "description", "model_id", "skill_ids", "avatar_color")
      VALUES ('agent-1', 'ws-1', 'p-1', 'Helper', 'Helps', 'm', '["${skill.id}"]', 0);
  `);
});

afterAll(() => pg.close());

const reply = (
  parts: LanguageModelV3StreamPart[],
  finish: "stop" | "tool-calls",
) =>
  Promise.resolve({
    stream: convertArrayToReadableStream<LanguageModelV3StreamPart>([
      { type: "stream-start", warnings: [] },
      ...parts,
      {
        type: "finish",
        finishReason: { unified: finish, raw: finish },
        usage: {
          inputTokens: {
            total: 1,
            noCache: 1,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
      },
    ]),
  });

const toolCall = (toolName: string, input: object) =>
  reply(
    [
      {
        type: "tool-call",
        toolCallId: toolName,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    "tool-calls",
  );

const outputsAfter = async (runId: string, text: string) => {
  let call = 0;
  provider.model = new MockLanguageModelV3({
    doStream: () => {
      call += 1;
      if (call === 1) return toolCall("loadSkill", { name: "pdf" });
      if (call === 2)
        return toolCall("readSkillFile", { name: "pdf", path: "forms.md" });
      return reply(
        [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "Done." },
          { type: "text-end", id: "t" },
        ],
        "stop",
      );
    },
  });
  let final: PlatypusUIMessage[] | undefined;
  const sink: RunSink = {
    onStart: () => Promise.resolve(),
    onResolved: () => Promise.resolve(),
    onProgress: () => Promise.resolve(),
    onFinish: ({ messages }) => {
      final = messages;
      return Promise.resolve();
    },
  };
  const response = await agentRunner.stream({
    scope,
    input: {
      runId,
      request: { agentId: "agent-1" },
      messages: await seedUserInvokedSkill({
        messages: [
          { id: `u-${runId}`, role: "user", parts: [{ type: "text", text }] },
        ],
        orgId: "org-1",
        workspaceId: "ws-1",
        agentId: "agent-1",
      }),
      includeMemories: false,
    },
    sink,
    options: {
      origin: "http://localhost:4000",
      frontendUrl: "http://localhost:3000",
    },
  });
  await response.text();
  await vi.waitFor(() => expect(final).toBeDefined());
  const outputOf = (toolCallId: string) =>
    final!
      .flatMap((message) => message.parts)
      .find((part) => "toolCallId" in part && part.toolCallId === toolCallId);
  return { load: outputOf("loadSkill"), read: outputOf("readSkillFile") };
};

const refusal = { error: "Skill 'pdf' can only be invoked by a user" };

it("reads a user-invocable-only Skill's files once the user has invoked it", async () => {
  const { load, read } = await outputsAfter("invoked", "/pdf fill this in");

  expect(load).toMatchObject({ output: refusal });
  expect(read).toMatchObject({
    output: { path: "forms.md", content: "# Forms" },
  });
});

it("refuses the files when the user has not invoked the Skill", async () => {
  const { read } = await outputsAfter("not-invoked", "Fill this in");

  expect(read).toMatchObject({ output: refusal });
});
