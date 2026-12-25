import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { formatDateTime } from "@/lib/format-date";
import { selectOption } from "@/test/test-utils";

const { artifactHook, versionsHook, scopedList } = vi.hoisted(() => ({
  scopedList: vi.fn(() => ({ results: [] as unknown[] })),
  artifactHook:
    vi.fn<
      (
        scope: unknown,
        artifactId: string,
        version?: number,
      ) => { data?: unknown; isLoading?: boolean; error?: unknown }
    >(),
  versionsHook:
    vi.fn<
      (
        scope: unknown,
        artifactId: string,
      ) => { data?: unknown; isLoading?: boolean }
    >(),
}));

vi.mock("@/hooks/use-artifact", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-artifact")>();
  return {
    ...actual,
    useArtifact: (...args: Parameters<typeof artifactHook>) =>
      artifactHook(...args),
    useArtifactVersions: (...args: Parameters<typeof versionsHook>) =>
      versionsHook(...args),
  };
});
vi.mock("@/lib/clipboard", () => ({ copyWithToast: vi.fn(async () => true) }));
vi.mock("@/hooks/use-scoped-list", () => ({
  useScopedList: () => scopedList(),
}));
vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ user: { id: "u1" }, isPending: false }),
  useBackendUrl: () => "http://test",
}));
vi.mock("@/components/artifact-markdown", () => ({
  ArtifactMarkdown: ({
    content,
    storageBaseUrl,
    gutter,
  }: {
    content: string;
    storageBaseUrl?: string | null;
    gutter?: string;
  }) => (
    <pre data-storage-base={storageBaseUrl ?? ""} data-gutter={gutter}>
      {content}
    </pre>
  ),
  fencedCode: (content: string, language: string) =>
    `\`\`\`${language}\n${content}\n\`\`\``,
}));

import { ArtifactDetail } from "./artifact-detail";

const scope = { orgId: "org-1", workspaceId: "ws-1" };
const artifactId = "artifact-1";

const artifact = {
  id: "artifact-1",
  workspaceId: "ws-1",
  title: "Release notes",
  type: "markdown",
  language: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};

const latest = {
  artifact,
  version: {
    id: "v2",
    artifactId: "artifact-1",
    version: 2,
    content: "# Version two",
    author: "agent",
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  scriptOrigins: [],
};

const earlier = {
  artifact,
  version: {
    id: "v1",
    artifactId: "artifact-1",
    version: 1,
    content: "# Version one",
    author: "user",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  scriptOrigins: [],
};

const versions = {
  results: [
    {
      id: "v2",
      artifactId: "artifact-1",
      version: 2,
      author: "agent",
      createdAt: "2026-01-02T00:00:00.000Z",
    },
    {
      id: "v1",
      artifactId: "artifact-1",
      version: 1,
      author: "user",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ],
};

function renderDetail() {
  return render(
    <ArtifactDetail
      orgId={scope.orgId}
      workspaceId={scope.workspaceId}
      artifactId={artifactId}
    />,
  );
}

function clickTab(name: "Preview" | "Code") {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}

function expectTabSelected(name: "Preview" | "Code") {
  expect(screen.getByRole("tab", { name })).toHaveAttribute(
    "aria-selected",
    "true",
  );
}

function pickVersionOne() {
  return selectOption(
    "Version 2",
    `Version 1 · You · ${formatDateTime("2026-01-01T00:00:00.000Z")}`,
  );
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  scopedList.mockReset();
  scopedList.mockReturnValue({ results: [] });
  artifactHook.mockReset();
  artifactHook.mockImplementation(
    (_scope: unknown, _id: string, version?: number) => ({
      data: version === 1 ? earlier : latest,
      isLoading: false,
    }),
  );
  versionsHook.mockReset();
  versionsHook.mockReturnValue({ data: versions, isLoading: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ArtifactDetail", () => {
  it("shows the creating Agent on the detail view", () => {
    artifactHook.mockImplementation(() => ({
      data: {
        ...latest,
        artifact: { ...artifact, createdByAgentId: "agent-1" },
      },
      isLoading: false,
    }));
    scopedList.mockReturnValue({
      results: [{ id: "agent-1", name: "Helper" }],
    });

    renderDetail();

    expect(screen.getByText(/Created by/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Helper" })).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/agents/agent-1",
    );
  });

  it("offers no source Session link on the detail view", () => {
    artifactHook.mockImplementation(() => ({
      data: {
        ...latest,
        artifact: { ...artifact, sourceAgentSessionId: "agent-session-1" },
      },
      isLoading: false,
    }));

    renderDetail();

    expect(
      screen.queryByRole("link", { name: "Open source Session" }),
    ).not.toBeInTheDocument();
  });

  it("writes the Code tab to the URL and reloads on it, then back to Preview", () => {
    const first = renderDetail();

    clickTab("Code");
    expect(window.location.search).toBe("?artifactTab=code");
    expectTabSelected("Code");

    first.unmount();
    const second = renderDetail();
    expectTabSelected("Code");

    clickTab("Preview");
    expect(window.location.search).toBe("?artifactTab=preview");
    expectTabSelected("Preview");

    second.unmount();
    renderDetail();
    expectTabSelected("Preview");
  });

  it("writes a picked version to the URL and reloads in that version", async () => {
    const first = renderDetail();

    await pickVersionOne();
    expect(window.location.search).toBe("?version=1");
    expect(screen.getByText("# Version one")).toBeInTheDocument();

    first.unmount();
    renderDetail();
    expect(artifactHook).toHaveBeenLastCalledWith(scope, artifactId, 1);
    expect(screen.getByText("# Version one")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("writes both the tab and the version, and a fresh tab opens the same view", async () => {
    const first = renderDetail();

    clickTab("Code");
    await pickVersionOne();
    expect(window.location.search).toBe("?artifactTab=code&version=1");

    const copied = window.location.search;
    first.unmount();
    window.history.replaceState(null, "", copied);
    renderDetail();

    expect(artifactHook).toHaveBeenLastCalledWith(scope, artifactId, 1);
    expectTabSelected("Code");
    expect(await screen.findByText(/Version one/)).toBeInTheDocument();
  });

  it("renders Preview for an unparseable tab", () => {
    window.history.replaceState(null, "", "?artifactTab=bogus");

    renderDetail();

    expectTabSelected("Preview");
  });

  it.each(["0", "-1", "1.5", "bogus"])(
    "renders the latest version for the unparseable version %s",
    (value) => {
      window.history.replaceState(null, "", `?version=${value}`);

      renderDetail();

      expect(artifactHook).toHaveBeenLastCalledWith(
        scope,
        artifactId,
        undefined,
      );
      expect(screen.getByText("# Version two")).toBeInTheDocument();
    },
  );

  it("renders the latest version when no version is in the URL", () => {
    renderDetail();

    expect(artifactHook).toHaveBeenLastCalledWith(
      { orgId: "org-1", workspaceId: "ws-1" },
      "artifact-1",
      undefined,
    );
    expect(screen.getByText("# Version two")).toBeInTheDocument();
  });
});
