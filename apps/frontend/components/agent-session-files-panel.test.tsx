import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  act,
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
    if (key.includes("sourceAgentSessionId=agent-session-paged")) {
      const readsAllPages = key.includes("limit=100") && config?.fetcher;
      return {
        data: readsAllPages ? pagedArtifacts.all : pagedArtifacts.first,
        isLoading: false,
      };
    }
    if (key?.includes("sourceAgentSessionId=agent-session-1")) {
      return {
        data: {
          results: [
            {
              id: "a1",
              workspaceId: "ws1",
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
    if (key?.includes("sourceAgentSessionId=agent-session-loading")) {
      return { data: undefined, isLoading: true };
    }
    if (key?.includes("sourceAgentSessionId=agent-session-error")) {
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
    useArtifact: artifactUse,
    readArtifact: (...args: Parameters<typeof actual.readArtifact>) =>
      readArtifact(...args) as ReturnType<typeof actual.readArtifact>,
  };
});
vi.mock("@/lib/artifact-download", () => ({
  downloadArtifact: async (
    read:
      | Promise<{ artifact: unknown; version: { content: string } }>
      | { artifact: unknown; version: { content: string } },
  ) => {
    const result = await read;
    download(result.artifact, result.version.content);
  },
}));

import {
  AgentSessionFilesPanel,
  agentSessionArtifactCountEntity,
  agentSessionArtifactsEntity,
  agentSessionFilesData,
  isAgentSessionArtifactsKey,
  readAgentSessionArtifacts,
} from "./agent-session-files-panel";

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

function upload(path: string, size: number): MessagePart {
  return {
    type: "data-sandbox-upload",
    data: { path, size },
  } as unknown as MessagePart;
}

const scope = { orgId: "org1", workspaceId: "ws1" };
const emptyData = { attachments: [], uploads: [], offered: [] };

beforeEach(() => {
  artifactReads.clear();
  artifactUse.mockImplementation(() => {});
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

describe("agentSessionFilesData", () => {
  it("collects every sandbox upload and keeps only the latest offer per path", () => {
    const data = agentSessionFilesData([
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
    expect(data.uploads).toEqual([
      { path: "/tmp/a.csv", size: 10 },
      { path: "/tmp/a.csv", size: 20 },
    ]);
    expect(data.offered).toEqual([{ path: "/tmp/report.md", size: 200 }]);
  });

  it("leaves out an upload offered back unchanged but keeps one changed in place", () => {
    const data = agentSessionFilesData([
      message("user", [upload("data.xlsx", 1000), upload("notes.csv", 50)]),
      message("assistant", [offer("data.xlsx", 1000), offer("notes.csv", 80)]),
    ]);

    expect(data.offered).toEqual([{ path: "notes.csv", size: 80 }]);
  });

  it("treats an offer of ./path as the upload of path", () => {
    const data = agentSessionFilesData([
      message("user", [upload("data.xlsx", 1000)]),
      message("assistant", [offer("./data.xlsx", 1000)]),
    ]);

    expect(data.offered).toEqual([]);
  });

  it("compares an offer only with the latest upload of its path", () => {
    const data = agentSessionFilesData([
      message("user", [upload("a.csv", 10)]),
      message("user", [upload("a.csv", 20)]),
      message("assistant", [offer("a.csv", 10)]),
    ]);

    expect(data.offered).toEqual([{ path: "a.csv", size: 10 }]);
  });

  it("keeps an offer made before a same-size upload of its path", () => {
    const data = agentSessionFilesData([
      message("assistant", [offer("r.csv", 5)]),
      message("user", [upload("r.csv", 5)]),
    ]);

    expect(data.offered).toEqual([{ path: "r.csv", size: 5 }]);
  });

  it("lists files and Sandbox uploads sent by steering with the Session's attachments", () => {
    const data = agentSessionFilesData([
      message("assistant", [
        {
          type: "steering-message",
          id: "entry-1",
          parts: [
            {
              type: "file",
              filename: "steer.pdf",
              url: "https://files/steer.pdf",
              mediaType: "application/pdf",
            },
            {
              type: "text",
              text: "User uploaded `data.csv` (12 B) to the Sandbox",
              sandboxUpload: { path: "data.csv", size: 12 },
            },
            { type: "text", text: "With files" },
          ],
        } as unknown as MessagePart,
      ]),
    ]);

    expect(data.attachments).toEqual([
      {
        name: "steer.pdf",
        url: "https://files/steer.pdf",
        mediaType: "application/pdf",
      },
    ]);
    expect(data.uploads).toEqual([{ path: "data.csv", size: 12 }]);
  });
});

describe("AgentSessionFilesPanel", () => {
  it("states the empty fact without implementation detail", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-empty"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("No files yet.");
  });

  it("shows a loading region instead of calling an unresolved read empty", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-loading"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("status", { name: "Loading Artifacts" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/no files yet/i)).not.toBeInTheDocument();
  });

  it("shows a failed read with a retry instead of calling it empty", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-error"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Failed to load Artifacts. network down",
    );
    expect(screen.queryByText(/no files yet/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(listRetry).toHaveBeenCalledTimes(1);
  });

  it("lists an upload with its path, size and a download link", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={{
          ...emptyData,
          uploads: [{ path: "data/a.csv", size: 2048 }],
        }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const uploaded = screen.getByRole("list", { name: "Uploaded" });
    expect(uploaded).toHaveTextContent("data/a.csv");
    expect(uploaded).toHaveTextContent("2 KB");
    expect(
      within(uploaded).getByRole("link", { name: /download/i }),
    ).toHaveAttribute("href", expect.stringContaining("path=data%2Fa.csv"));
  });

  it("opens an attachment in a new tab and keeps its download link", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={{
          ...emptyData,
          attachments: [
            {
              name: "spec.pdf",
              url: "https://files/spec.pdf",
              mediaType: "application/pdf",
            },
          ],
        }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const uploaded = screen.getByRole("list", { name: "Uploaded" });
    const open = within(uploaded).getByRole("link", { name: "Open" });
    expect(open).toHaveAttribute("href", "https://files/spec.pdf");
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noreferrer");
    const download = within(uploaded).getByRole("link", { name: "Download" });
    expect(download).toHaveAttribute("href", "https://files/spec.pdf");
    expect(download).toHaveAttribute("download", "spec.pdf");
    expect(download).toHaveTextContent(/^$/);

    act(() => download.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Download");
  });

  it.each([
    ["offers Open for embedded text", "data:text/markdown;base64,YQ==", 1],
    [
      "offers only Download for other embedded files",
      "data:application/zip;base64,YQ==",
      0,
    ],
  ])("%s", (_, url, openButtons) => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={{ ...emptyData, attachments: [{ name: "file", url }] }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const uploaded = within(screen.getByRole("list", { name: "Uploaded" }));
    expect(uploaded.queryAllByRole("button", { name: "Open" })).toHaveLength(
      openButtons,
    );
    expect(
      uploaded.queryByRole("link", { name: "Open" }),
    ).not.toBeInTheDocument();
    expect(
      uploaded.getByRole("link", { name: "Download" }),
    ).toBeInTheDocument();
  });

  it("lists an Artifact returned for the Session without an active-path message", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const made = screen.getByRole("list", { name: "Made in this session" });
    expect(made).toHaveTextContent("Release notes");
  });

  it("uses the listed Artifact type and opens the latest version without per-row reads", () => {
    const onOpenArtifact = vi.fn();
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={emptyData}
        onOpenArtifact={onOpenArtifact}
        onClose={vi.fn()}
      />,
    );

    const made = screen.getByRole("list", { name: "Made in this session" });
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
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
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

  it("disables an Artifact download while its content is being read", async () => {
    let release!: () => void;
    readArtifact.mockReturnValue(
      new Promise((resolve) => {
        release = () => resolve(artifactReads.get("a1")?.data);
      }),
    );
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const button = screen.getByRole("button", { name: "Download" });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    release();
    await waitFor(() => expect(button).toBeEnabled());
    expect(download).toHaveBeenCalledOnce();
  });

  it("lists every Artifact when the Session has more than one page", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-paged"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const made = screen.getByRole("list", { name: "Made in this session" });
    expect(within(made).getAllByRole("listitem")).toHaveLength(60);
    expect(within(made).getByText("Artifact 60")).toBeVisible();
  });

  it("offers the latest download for an offered path", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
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

  it("uses the transcript's file-kind labels and icons for attachments", () => {
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={{
          ...emptyData,
          attachments: [
            {
              name: "report",
              url: "https://files/report",
              mediaType: "application/pdf",
            },
            {
              name: "data.csv",
              url: "https://files/data.csv",
              mediaType: "text/csv",
            },
            {
              name: "notes.unknown",
              url: "https://files/notes",
            },
          ],
        }}
        onOpenArtifact={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const uploaded = screen.getByRole("list", { name: "Uploaded" });
    expect(uploaded).toHaveTextContent("PDF");
    expect(uploaded).not.toHaveTextContent("application/pdf");
    expect(uploaded).toHaveTextContent("CSV");
    expect(uploaded).toHaveTextContent("File");
    expect(
      within(uploaded).queryByText("text/csv"),
    ).not.toBeInTheDocument();
    // eslint-disable-next-line testing-library/no-node-access
    expect(uploaded.querySelector(".lucide-file-text")).not.toBeNull();
  });

  it("closes from the header button", () => {
    const onClose = vi.fn();
    render(
      <AgentSessionFilesPanel
        scope={scope}
        agentSessionId="agent-session-1"
        data={emptyData}
        onOpenArtifact={vi.fn()}
        onClose={onClose}
      />,
    );

    const close = screen.getByRole("button", { name: "Close files panel" });
    act(() => close.focus());
    expect(screen.getByRole("tooltip")).toHaveTextContent("Close files panel");
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("agentSessionArtifactsEntity", () => {
  it("queries the first page of the Artifacts list by source Session", () => {
    expect(agentSessionArtifactsEntity("agent-session-1")).toBe(
      "artifacts?sourceAgentSessionId=agent-session-1&limit=100&offset=0",
    );
  });
});

describe("agentSessionArtifactCountEntity", () => {
  it("asks the list for a single row so the badge reads only its count", () => {
    expect(agentSessionArtifactCountEntity("agent-session-1")).toBe(
      "artifacts?sourceAgentSessionId=agent-session-1&limit=1",
    );
    expect(
      isAgentSessionArtifactsKey(
        agentSessionArtifactCountEntity("agent-session-1"),
        "agent-session-1",
      ),
    ).toBe(true);
  });
});

describe("readAgentSessionArtifacts", () => {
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
      const result = await readAgentSessionArtifacts(
        "http://test/ws1/artifacts?sourceAgentSessionId=agent-session-1&limit=100&offset=0",
      );

      expect(result.results).toHaveLength(120);
      expect(result.results[119]?.id).toBe("a120");
      expect(offsets).toEqual([0, 100]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("dedupes overlapping pages by id while advancing by fetched rows", async () => {
    const offsets: number[] = [];
    const pages: Record<number, Array<{ id: string }>> = {
      0: [{ id: "a1" }, { id: "a2" }],
      2: [{ id: "a2" }, { id: "a3" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = new URL(input);
        const offset = Number(url.searchParams.get("offset"));
        offsets.push(offset);
        return new Response(
          JSON.stringify({ results: pages[offset] ?? [], totalCount: 3 }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }),
    );

    try {
      const result = await readAgentSessionArtifacts(
        "http://test/ws1/artifacts?sourceAgentSessionId=agent-session-1&limit=2&offset=0",
      );

      expect(result.results.map((artifact) => artifact.id)).toEqual([
        "a1",
        "a2",
        "a3",
      ]);
      expect(offsets).toEqual([0, 2]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns the rows merged before a bumped row shifts later pages", async () => {
    const offsets: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = new URL(input);
        const offset = Number(url.searchParams.get("offset"));
        offsets.push(offset);
        const results =
          offset === 0
            ? [{ id: "a1" }, { id: "a2" }]
            : offset === 2
              ? [{ id: "a2" }]
              : [];
        return new Response(JSON.stringify({ results, totalCount: 3 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    try {
      const result = await readAgentSessionArtifacts(
        "http://test/ws1/artifacts?sourceAgentSessionId=agent-session-1&limit=2&offset=0",
      );

      expect(result.results.map((artifact) => artifact.id)).toEqual([
        "a1",
        "a2",
      ]);
      expect(offsets).toEqual([0, 2, 3]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
