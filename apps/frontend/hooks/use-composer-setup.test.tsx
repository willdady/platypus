import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { AgentResponse, Provider } from "@platypus/schemas";
import type { Serialized } from "@/lib/api-write";
import { isSilentSubmitError } from "@/lib/silent-submit-error";
import {
  mockScopedSWR,
  resetListHarness,
  stubAcceptedSave,
  stubRejectedSave,
  toastError,
} from "@/test/list-test-harness";
import { useComposerSetup } from "./use-composer-setup";

vi.mock("swr", async () => (await import("@/test/list-test-harness")).swrMock);
vi.mock(
  "@/components/auth-provider",
  async () => (await import("@/test/list-test-harness")).authMock,
);

const SCOPE = { orgId: "org1", workspaceId: "ws1" };

const PROVIDERS = [
  {
    id: "p1",
    providerType: "Anthropic",
    modelIds: [
      {
        id: "vision",
        passthroughFileTypes: ["image/*"],
        maxExtractedTextChars: 20_000,
      },
      { id: "plain", passthroughFileTypes: [] },
    ],
  },
] as unknown as Serialized<Provider>[];

const PAINTER = {
  id: "a1",
  providerId: "p1",
  modelId: "vision",
  toolSetIds: ["sandbox"],
  skillIds: ["s1", "s3"],
} as unknown as Serialized<AgentResponse>;

const WRITER = {
  id: "a2",
  providerId: "p1",
  modelId: "plain",
  toolSetIds: [],
  skillIds: ["s2"],
} as unknown as Serialized<AgentResponse>;

function renderSetup(
  agent: Serialized<AgentResponse> | null = PAINTER,
  includeBuiltInCommands = false,
) {
  return renderHook(
    (props: {
      agent: Serialized<AgentResponse> | null;
      includeBuiltInCommands: boolean;
    }) => useComposerSetup({ scope: SCOPE, providers: PROVIDERS, ...props }),
    { initialProps: { agent, includeBuiltInCommands } },
  );
}

function names(commands: { name: string }[]) {
  return commands.map((command) => command.name);
}

describe("useComposerSetup", () => {
  beforeEach(() => {
    resetListHarness();
    mockScopedSWR(
      {
        "/skills": [
          { id: "s1", name: "sketch" },
          { id: "s2", name: "proofread" },
          { id: "s3", name: "compact" },
        ],
        "/sandbox": { data: { transfer: { upload: true, download: true } } },
      },
      { strict: true },
    );
  });

  it("follows the Agent for accepted files, Sandbox upload and slash commands", () => {
    const { result, rerender } = renderSetup(PAINTER);
    expect(result.current.passthroughFileTypes).toEqual(["image/*"]);
    expect(result.current.maxExtractedTextChars).toBe(20_000);
    expect(result.current.canUploadToSandbox).toBe(true);
    expect(names(result.current.slashCommands)).toEqual(["sketch"]);

    rerender({ agent: WRITER, includeBuiltInCommands: false });
    expect(result.current.passthroughFileTypes).toEqual([]);
    expect(result.current.maxExtractedTextChars).toBeUndefined();
    expect(result.current.canUploadToSandbox).toBe(false);
    expect(names(result.current.slashCommands)).toEqual(["proofread"]);

    rerender({ agent: null, includeBuiltInCommands: false });
    expect(result.current.passthroughFileTypes).toEqual([]);
    expect(result.current.canUploadToSandbox).toBe(false);
    expect(result.current.slashCommands).toEqual([]);
  });

  it("lists the built-in commands only when asked, over a Skill of the same name", () => {
    const { result, rerender } = renderSetup(PAINTER, true);
    expect(names(result.current.slashCommands)).toEqual(["compact", "sketch"]);
    expect(names(result.current.agentSkills)).toEqual(["sketch", "compact"]);

    rerender({ agent: PAINTER, includeBuiltInCommands: false });
    expect(names(result.current.slashCommands)).toEqual(["sketch"]);
  });

  it("has nothing to send for an empty message", async () => {
    const fetchMock = stubAcceptedSave();
    const { result } = renderSetup();

    await expect(
      result.current.toTurnMessage({ text: "", files: [], sandboxFiles: [] }),
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uploads the Sandbox files and adds them after the ones already there", async () => {
    const fetchMock = stubAcceptedSave();
    const { result } = renderSetup();

    const message = await act(() =>
      result.current.toTurnMessage({
        text: "",
        files: [],
        sandboxFiles: [new File(["a,b"], "a.csv")],
        sandboxUploads: [{ path: "old.csv", size: 9 }],
      }),
    );

    expect(message).toMatchObject({
      text: "",
      files: [],
      sandboxUploads: [
        { path: "old.csv", size: 9 },
        { path: "a.csv", size: 3 },
      ],
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "http://test/organizations/org1/workspaces/ws1/sandbox/file?path=a.csv",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  it("rejects when a Sandbox upload fails", async () => {
    stubRejectedSave("Sandbox unreachable", 500);
    const { result } = renderSetup();

    await act(() =>
      expect(
        result.current.toTurnMessage({
          text: "Read this",
          files: [],
          sandboxFiles: [new File(["a,b"], "a.csv")],
        }),
      ).rejects.toSatisfy(isSilentSubmitError),
    );
    expect(toastError).toHaveBeenCalledWith("Sandbox unreachable");
    expect(result.current.uploading).toBe(false);
  });
});
