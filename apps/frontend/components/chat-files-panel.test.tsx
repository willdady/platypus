import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import type { PlatypusUIMessage } from "@platypus/schemas";
import { authMock } from "@/test/test-utils";

const {
  artifactReads,
  artifactUse,
  download,
  listRetry,
  pagedArtifacts,
  readArtifact,
} = vi.hoisted(() => ({
  artifactReads: new Map<string, { data?: unknown }>(),
  artifactUse: vi.fn(),
  download: vi.fn(),
  listRetry: vi.fn(),
  readArtifact: vi.fn(),
  pagedArtifacts: {
    first: {
      results: Array.from({ length: 50 }, (_, index) => ({
        id: `a${index + 1}`,
        workspaceId: "ws1",
        sourceChatId: "chat-paged",
        title: `Artifact ${index + 1}`,
        type: "markdown",
        latestVersion: 1,
        language: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      })),
      totalCount: 60,
    },
    all: {
      results: Array.from({ length: 60 }, (_, index) => ({
        id: `a${index + 1}`,
        workspaceId: "ws1",
        sourceChatId: "chat-paged",
        title: `Artifact ${index + 1}`,
        type: "markdown",
        latestVersion: 1,
        language: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
      })),
      totalCount: 60,
    },
  },
}));

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("next/navigation", () => ({
  useParams: () => ({ orgId: "org1", workspaceId: "ws1" }),
}));
vi.mock("swr", () => ({
  __esModule: true,
  default: (
    key: string | null,
    _fetcher: unknown,
    config: Record<string, unknown> | undefined,
  ) => {
    if (!key) return { data: undefined, isLoading: false };
    if (key.includes("sourceChatId=chat-paged")) {
      const readsAllPages = key.includes("limit=100") && config?.fetcher;
      return {
        data: readsAllPages ? pagedArtifacts.all : pagedArtifacts.first,
        isLoading: false,
      };
    }
    if (key?.includes("sourceChatId=chat-1")) {
      return {
        data: {
          results: [
            {
              id: "a1",
              workspaceId: "ws1",
              sourceChatId: "chat-1",
              title: "Release notes",
              type: "markdown",
              latestVersion: 3,
              language: null,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-02T00:00:00.000Z",
            },
          ],
          totalCount: 1,
        },
        isLoading: false,
      };
    }
    if (key?.includes("sourceChatId=chat-loading")) {
      return { data: undefined, isLoading: true };
    }
    if (key?.includes("sourceChatId=chat-error")) {
      return {
        data: undefined,
        error: new Error("network down"),
        isLoading: false,
        mutate: listRetry,
      };
    }
    return {
      data: { results: [], totalCount: 0 },
      isLoading: false,
    };
  },
  useSWRConfig: () => ({ cache: new Map() }),
}));
vi.mock("@/hooks/use-artifact", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-artifact")>();
  return {
    ...actual,
    useArtifact: artifactUse.mockImplementation(
      (_scope: unknown, id?: string) => (id && artifactReads.get(id)) || {},
    ),
    readArtifact,
  };
});
vi.mock("@/lib/artifact-download", () => ({
  downloadArtifactContent: download,
}));

import {
  ChatFilesPanel,
  chatArtifactsEntity,
  chatFilesData,
  readChatArtifacts,
} from "./chat-files-panel";

type MessagePart = NonNullable<PlatypusUIMessage["parts"]>[number];

function message(role: string, parts: MessagePart[]): PlatypusUIMessage {
  return { id: `m-${parts.length}-${role}`, role, parts } as PlatypusUIMessage;
}

function offer(path: string, size: number): MessagePart {
  return {
    type: "tool-fsDownload",
    toolCallId: `call-${path}-${size}`,
    state: "output-available",
    input: { path },
    output: { path, size },
  } as unknown as MessagePart;
}

const scope = { orgId: "org1", workspaceId: "ws1" };
const emptyData = { attachments: [], uploads: [], offered: [] };

beforeEach(() => {
  artifactReads.clear();
  artifactUse.mockClear();
  download.mockReset();
  listRetry.mockReset();
  readArtifact.mockReset();
  artifactReads.set("a1", {
    data: {
      artifact: { id: "a1", title: "Release notes", type: "markdown" },
      version: { version: 3, content: "# Notes" },
      scriptOrigins: [],
      storageBaseUrl: null,
    },
  });
  readArtifact.mockResolvedValue(artifactReads.get("a1")?.data);
});

describe("chatFilesData", () => {
  it("collects user attachments, dedupes sandbox uploads by path, and keeps the latest offer per path", () => {
    const data = chatFilesData([
      message("user", [
        {
          type: "file",
          filename: "spec.pdf",
          url: "https://files/spec.pdf",
          mediaType: "application/pdf",
        } as unknown as MessagePart,
        {
          type: "data-sandbox-upload",
          data: { path: "/tmp/a.csv", size: 10 },
        } as unknown as MessagePart,
      ]),
      message("user", [
        {
          type: "data-sandbox-upload",
          data: { path: "/tmp/a.csv", size: 20 },
        } as unknown as MessagePart,
      ]),
      message("assistant", [offer("/tmp/report.md", 100)]),
      message("assistant", [offer("/tmp/report.md", 200)]),
    ]);

    expect(data.attachments).toEqual([
      {
        name: "spec.pdf",
        url: "https://files/spec.pdf",
        mediaType: "application/pdf",
      },
    ]);
    expect(data.uploads).toEqual([{ path: "/tmp/a.csv", size: 20 }]);
    expect(data.offered).toEqual([{ path: "/tmp/report.md", size: 200 }]);
  });
});

describe("ChatFilesPanel", () => {
  it("explains how files and Artifacts get here when the chat is empty", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-empty"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      /files or Artifacts the Agent creates in this chat/i,
    );
  });

  it("shows a loading region instead of calling an unresolved read empty", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-loading"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("status", { name: "Loading Artifacts" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/files or Artifacts the Agent creates in this chat/i),
    ).not.toBeInTheDocument();
  });

  it("shows a failed read with a retry instead of calling it empty", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-error"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load Artifacts. network down",
    );
    expect(
      screen.queryByText(/files or Artifacts the Agent creates in this chat/i),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(listRetry).toHaveBeenCalledTimes(1);
  });

  it("lists an upload with its path and size and no download link", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-1"
        data={{
          ...emptyData,
          uploads: [{ path: "/tmp/a.csv", size: 2048 }],
        }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const uploaded = screen.getByRole("list", { name: "Uploaded" });
    expect(uploaded).toHaveTextContent("/tmp/a.csv");
    expect(uploaded).toHaveTextContent("2 KB");
    expect(
      screen.queryByRole("link", { name: /download/i }),
    ).not.toBeInTheDocument();
  });

  it("uses the listed Artifact type and opens the latest version without per-row reads", () => {
    const onOpenArtifact = vi.fn();
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-1"
        data={emptyData}
        onOpenArtifact={onOpenArtifact}
        onClose={vi.fn()}
      />,
    );

    const made = screen.getByRole("list", { name: "Made in this chat" });
    expect(made).toHaveTextContent("Release notes");
    expect(made).toHaveTextContent("Markdown");
    expect(made).toHaveTextContent("Version 3");
    expect(artifactUse.mock.calls.filter(([, id]) => id !== undefined)).toEqual(
      [],
    );

    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpenArtifact).toHaveBeenCalledExactlyOnceWith({
      id: "a1",
      version: 3,
    });
  });

  it("reads an Artifact only when its Download button is used", async () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-1"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    await waitFor(() =>
      expect(readArtifact).toHaveBeenCalledExactlyOnceWith(
        "http://test",
        scope,
        "a1",
        3,
      ),
    );
    expect(download).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a1" }),
      "# Notes",
    );
  });

  it("lists every Artifact when the Chat has more than one page", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-paged"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const made = screen.getByRole("list", { name: "Made in this chat" });
    expect(within(made).getAllByRole("listitem")).toHaveLength(60);
    expect(within(made).getByText("Artifact 60")).toBeVisible();
  });

  it("offers the latest download for an offered path", () => {
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-1"
        data={{
          ...emptyData,
          offered: [{ path: "/tmp/report.md", size: 200 }],
        }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("link", { name: /download/i })).toHaveLength(1);
  });

  it("closes from the header button", () => {
    const onClose = vi.fn();
    render(
      <ChatFilesPanel
        scope={scope}
        chatId="chat-1"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close files panel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("chatArtifactsEntity", () => {
  it("queries the Artifacts list by source Chat", () => {
    expect(chatArtifactsEntity("chat-1")).toBe("artifacts?sourceChatId=chat-1");
  });
});

describe("readChatArtifacts", () => {
  it("reads every page and returns one complete list", async () => {
    const offsets: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = new URL(input);
        const offset = Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        offsets.push(offset);
        const results = Array.from({ length: 120 }, (_, index) => ({
          id: `a${index + 1}`,
        })).slice(offset, offset + limit);
        return new Response(JSON.stringify({ results, totalCount: 120 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    try {
      const result = await readChatArtifacts(
        "http://test/ws1/artifacts?sourceChatId=chat-1&limit=100&offset=0",
      );

      expect(result.results).toHaveLength(120);
      expect(result.results[119]?.id).toBe("a120");
      expect(offsets).toEqual([0, 100]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
