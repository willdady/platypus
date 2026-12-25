import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ComponentProps } from "react";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { formatDateTime } from "@/lib/format-date";

const { artifactHook, versionsHook, copy, scopedList } = vi.hoisted(() => ({
  scopedList: vi.fn<
    (entity?: unknown, scope?: unknown) => { results: unknown[] }
  >(() => ({ results: [] })),
  artifactHook:
    vi.fn<
      (
        scope: unknown,
        artifactId: string,
        version?: number,
      ) => { data?: unknown; isLoading?: boolean; error?: unknown }
    >(),
  versionsHook: vi.fn<
    (
      scope: unknown,
      artifactId: string,
    ) => {
      data?: unknown;
      isLoading?: boolean;
    }
  >(),
  copy: vi.fn(async () => true),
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
vi.mock("@/lib/clipboard", () => ({ copyWithToast: copy }));
vi.mock("@/hooks/use-scoped-list", () => ({
  useScopedList: (entity?: unknown, scope?: unknown) =>
    scopedList(entity, scope),
}));
vi.mock("@/components/auth-provider", () => ({
  useAuth: () => ({ user: { id: "u1" }, isPending: false }),
  useBackendUrl: () => "http://test",
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("./artifact-markdown", () => ({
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

import { ArtifactViewer } from "./artifact-viewer";
import { selectOption, setupUser } from "@/test/test-utils";

const markdown = {
  artifact: {
    id: "artifact-1",
    workspaceId: "ws-1",
    title: "Release notes",
    type: "markdown",
    language: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
  },
  version: {
    id: "v2",
    artifactId: "artifact-1",
    version: 2,
    content: "# Version two",
    author: "agent",
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  scriptOrigins: ["https://cdnjs.cloudflare.com"],
};

const firstVersion = {
  artifact: markdown.artifact,
  version: {
    id: "v1",
    artifactId: "artifact-1",
    version: 1,
    content: "# Version one",
    author: "user",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
};

const versionList = {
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

function renderViewer(
  over: Partial<ComponentProps<typeof ArtifactViewer>> = {},
) {
  return render(
    <ArtifactViewer
      orgId="org-1"
      workspaceId="ws-1"
      artifactId="artifact-1"
      {...over}
    />,
  );
}

beforeEach(() => {
  scopedList.mockReset();
  scopedList.mockReturnValue({ results: [] });
  artifactHook.mockReset();
  artifactHook.mockReturnValue({ data: markdown, isLoading: false });
  versionsHook.mockReset();
  versionsHook.mockReturnValue({ data: versionList, isLoading: false });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ArtifactViewer", () => {
  it("shows Created by linking to the available Agent", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: {
          ...markdown.artifact,
          createdByAgentId: "agent-1",
          createdByAgentName: "Helper",
        },
      },
      isLoading: false,
    });
    scopedList.mockReturnValue({
      results: [{ id: "agent-1", name: "Helper" }],
    });

    renderViewer({ showCreator: true });

    expect(screen.getByText(/Created by/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Helper" })).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/agents/agent-1",
    );
  });

  it("shows Created by linking to the archived Agent's Sessions", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: {
          ...markdown.artifact,
          createdByAgentId: "agent-old",
          createdByAgentName: "Old Helper",
        },
      },
      isLoading: false,
    });
    scopedList.mockImplementation((entity?: unknown) =>
      entity === "agents?archived=true"
        ? { results: [{ id: "agent-old", name: "Old Helper" }] }
        : { results: [] },
    );

    renderViewer({ showCreator: true });

    expect(screen.getByRole("link", { name: "Old Helper" })).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/agents/agent-old/sessions?sessions=agent-old",
    );
  });

  it("shows Created by linking to the detached Agent's Sessions using its name", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: {
          ...markdown.artifact,
          createdByAgentId: "agent-detached",
          createdByAgentName: "Detached Helper",
        },
      },
      isLoading: false,
    });
    scopedList.mockImplementation((entity?: unknown) =>
      entity === "agents?archived=true"
        ? {
            results: [
              {
                id: "agent-detached",
                name: "Detached Helper",
                reason: "detached",
              },
            ],
          }
        : { results: [] },
    );

    renderViewer({ showCreator: true });

    expect(
      screen.getByRole("link", { name: "Detached Helper" }),
    ).toHaveAttribute(
      "href",
      "/org-1/workspace/ws-1/agents/agent-detached/sessions?sessions=agent-detached",
    );
  });

  it("shows Created by as plain text when a detached Agent has no Sessions here", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: {
          ...markdown.artifact,
          createdByAgentId: "agent-gone",
          createdByAgentName: "Detached Helper",
        },
      },
      isLoading: false,
    });

    renderViewer({ showCreator: true });

    expect(screen.getByText(/Created by/)).toBeInTheDocument();
    expect(screen.getByText("Detached Helper")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Detached Helper" }),
    ).not.toBeInTheDocument();
  });

  it("shows no Created by when the Artifact has no creator", () => {
    renderViewer({ showCreator: true });

    expect(screen.queryByText(/Created by/)).not.toBeInTheDocument();
  });

  it("leaves Created by off the Session panel", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, createdByAgentId: "agent-1" },
      },
      isLoading: false,
    });
    scopedList.mockReturnValue({
      results: [{ id: "agent-1", name: "Helper" }],
    });

    renderViewer();

    expect(screen.queryByText(/Created by/)).not.toBeInTheDocument();
    expect(scopedList).toHaveBeenCalledTimes(2);
  });

  it("shows the title, type and version with the rendered preview", () => {
    renderViewer();

    expect(screen.getByText("Release notes")).toBeInTheDocument();
    expect(screen.getByText("Markdown")).toBeInTheDocument();
    expect(screen.getByText(/Version 2/)).toBeInTheDocument();
    expect(screen.getByText("# Version two")).toBeInTheDocument();
    expect(screen.queryByText("Read-only")).not.toBeInTheDocument();
  });

  describe("the gutter under the last line", () => {
    const openCodeTab = () =>
      fireEvent.mouseDown(screen.getByRole("tab", { name: "Code" }), {
        button: 0,
      });
    const typed = (type: string, content: string) =>
      artifactHook.mockReturnValue({
        data: {
          ...markdown,
          artifact: { ...markdown.artifact, type },
          version: { ...markdown.version, content },
        },
        isLoading: false,
      });

    it("ends a Markdown document with one, in Preview and in Code", () => {
      renderViewer();

      expect(screen.getByText("# Version two")).toHaveAttribute(
        "data-gutter",
        "document",
      );

      openCodeTab();

      expect(screen.getByText(/```markdown/)).toHaveAttribute(
        "data-gutter",
        "source",
      );
    });

    it("gives a code Artifact's source one in both tabs", () => {
      typed("code", "const a = 1;");
      renderViewer();

      expect(screen.getByText(/const a = 1;/)).toHaveAttribute(
        "data-gutter",
        "source",
      );

      openCodeTab();

      expect(screen.getByText(/const a = 1;/)).toHaveAttribute(
        "data-gutter",
        "source",
      );
    });

    it("leaves a Mermaid diagram filling the pane, with one under its source", () => {
      typed("mermaid", "graph TD; A-->B;");
      renderViewer();

      expect(screen.getByText(/```mermaid/)).not.toHaveAttribute("data-gutter");

      openCodeTab();

      expect(screen.getByText(/```text/)).toHaveAttribute(
        "data-gutter",
        "source",
      );
    });
  });

  it("passes the deployment's storage base from the read into the document", () => {
    artifactHook.mockReturnValue({
      data: { ...markdown, storageBaseUrl: "https://cdn.example.com" },
      isLoading: false,
    });
    renderViewer();

    expect(screen.getByText("# Version two")).toHaveAttribute(
      "data-storage-base",
      "https://cdn.example.com",
    );
  });

  it("shows each version's number, author and time in the picker", async () => {
    renderViewer();

    const user = setupUser();
    const trigger = screen.getByRole("combobox", { name: "Artifact version" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");

    expect(
      await screen.findByRole("option", {
        name: `Version 2 · Agent · ${formatDateTime("2026-01-02T00:00:00.000Z")}`,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", {
        name: `Version 1 · You · ${formatDateTime("2026-01-01T00:00:00.000Z")}`,
      }),
    ).toBeInTheDocument();
  });

  it("opens the version a Session Card named, and marks it read-only", () => {
    artifactHook.mockImplementation(
      (_scope: unknown, _id: string, version?: number) => ({
        data: version === 1 ? firstVersion : markdown,
        isLoading: false,
      }),
    );
    renderViewer({ version: 1 });

    expect(artifactHook).toHaveBeenCalledWith(
      { orgId: "org-1", workspaceId: "ws-1" },
      "artifact-1",
      1,
    );
    expect(screen.getByText("# Version one")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("reads an earlier version the reader picks, and marks it read-only", async () => {
    artifactHook.mockImplementation(
      (_scope: unknown, _id: string, version?: number) => ({
        data: version === 1 ? firstVersion : markdown,
        isLoading: false,
      }),
    );
    renderViewer({ version: 2 });

    await selectOption(
      "Version 2",
      `Version 1 · You · ${formatDateTime("2026-01-01T00:00:00.000Z")}`,
    );

    expect(artifactHook).toHaveBeenLastCalledWith(
      { orgId: "org-1", workspaceId: "ws-1" },
      "artifact-1",
      1,
    );
    expect(screen.getByText("# Version one")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("opens on the latest version when mounted without one, and picks an older", async () => {
    artifactHook.mockImplementation(
      (_scope: unknown, _id: string, version?: number) => ({
        data: version === 1 ? firstVersion : markdown,
        isLoading: false,
      }),
    );
    renderViewer();

    expect(artifactHook).toHaveBeenCalledWith(
      { orgId: "org-1", workspaceId: "ws-1" },
      "artifact-1",
      undefined,
    );
    expect(screen.getByText("# Version two")).toBeInTheDocument();
    expect(screen.queryByText("Read-only")).not.toBeInTheDocument();

    await selectOption(
      "Version 2",
      `Version 1 · You · ${formatDateTime("2026-01-01T00:00:00.000Z")}`,
    );

    expect(artifactHook).toHaveBeenLastCalledWith(
      { orgId: "org-1", workspaceId: "ws-1" },
      "artifact-1",
      1,
    );
    expect(screen.getByText("# Version one")).toBeInTheDocument();
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("opens on the tab the parent names, so a refresh restores it", () => {
    renderViewer({ tab: "code" });

    expect(screen.getByRole("tab", { name: "Code" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("falls back to Preview when the parent clears the tab it owned", () => {
    const onTabChange = vi.fn();
    const view = renderViewer({ onTabChange });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Code" }), {
      button: 0,
    });
    expect(onTabChange).toHaveBeenCalledWith("code");

    view.rerender(
      <ArtifactViewer
        orgId="org-1"
        workspaceId="ws-1"
        artifactId="artifact-2"
        tab="code"
        onTabChange={onTabChange}
      />,
    );
    view.rerender(
      <ArtifactViewer
        orgId="org-1"
        workspaceId="ws-1"
        artifactId="artifact-2"
        onTabChange={onTabChange}
      />,
    );

    expect(screen.getByRole("tab", { name: "Preview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("switches to the Code tab's source", () => {
    renderViewer();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Code" }), {
      button: 0,
    });

    expect(screen.getByText(/```markdown/)).toBeInTheDocument();
  });

  it("shows a Mermaid Artifact's source in Code, not a second diagram", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "mermaid" },
        version: { ...markdown.version, content: "graph TD; A-->B;" },
      },
      isLoading: false,
    });
    renderViewer();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Code" }), {
      button: 0,
    });

    expect(screen.getByText(/```text/)).toBeInTheDocument();
    expect(screen.queryByText(/```mermaid/)).not.toBeInTheDocument();
  });

  it("hides the Artifact frame until its document loads", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: { ...markdown.version, content: "<h1>Quarterly sales</h1>" },
      },
      isLoading: false,
    });
    renderViewer();

    const frame = screen.getByTitle("Artifact preview");
    expect(frame).toHaveClass("invisible");
    fireEvent.load(frame);
    expect(frame).not.toHaveClass("invisible");
  });

  it("runs an HTML Artifact in a frame fed by srcDoc, with exactly allow-scripts", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: { ...markdown.version, content: "<h1>Quarterly sales</h1>" },
      },
      isLoading: false,
    });
    renderViewer();

    const frame = screen.getByTitle("Artifact preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(frame).not.toHaveAttribute("src");
    const doc = frame.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("<h1>Quarterly sales</h1>");
    expect(doc).not.toContain("/files/");
    expect(screen.getByRole("tab", { name: "Preview" })).toHaveAttribute(
      "data-state",
      "active",
    );
  });

  it("keeps the Code tab available beside an HTML Artifact's preview", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: { ...markdown.version, content: "<p>Hi</p>" },
      },
      isLoading: false,
    });
    renderViewer();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Code" }), {
      button: 0,
    });

    expect(screen.getByText(/```html/)).toBeInTheDocument();
  });

  it("lets an approved library origin into the frame's policy", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: {
          ...markdown.version,
          content:
            '<script src="https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"></script>',
        },
      },
      isLoading: false,
    });
    renderViewer();

    const doc = screen.getByTitle("Artifact preview").getAttribute("srcdoc");
    expect(doc).toContain(
      "script-src 'unsafe-inline' https://cdnjs.cloudflare.com",
    );
  });

  it("shows a notice naming the site when its own frame reports a block", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: { ...markdown.version, content: "<p>Hi</p>" },
        scriptOrigins: [],
      },
      isLoading: false,
    });
    renderViewer();
    const frame = screen.getByTitle<HTMLIFrameElement>("Artifact preview");

    fireEvent(
      window,
      new MessageEvent("message", {
        data: {
          type: "artifact-frame-blocked",
          origin: "https://cdnjs.cloudflare.com",
        },
        source: frame.contentWindow,
      }),
    );

    expect(screen.getByText(/Blocked content/)).toBeInTheDocument();
    expect(
      screen.getByText(/https:\/\/cdnjs\.cloudflare\.com/),
    ).toBeInTheDocument();
  });

  it("ignores a block report that does not come from its own frame", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: { ...markdown.artifact, type: "html" },
        version: { ...markdown.version, content: "<p>Hi</p>" },
        scriptOrigins: [],
      },
      isLoading: false,
    });
    renderViewer();

    fireEvent(
      window,
      new MessageEvent("message", {
        data: {
          type: "artifact-frame-blocked",
          origin: "https://cdnjs.cloudflare.com",
        },
        source: window,
      }),
    );

    expect(screen.queryByText(/Blocked content/)).not.toBeInTheDocument();
  });

  it("says an Artifact is deleted rather than showing an error", () => {
    artifactHook.mockReturnValue({ error: { status: 404 }, isLoading: false });
    renderViewer();

    expect(
      screen.getByText("This Artifact has been deleted."),
    ).toBeInTheDocument();
  });

  it("copies and downloads the current version's source", () => {
    const createObjectURL = vi.fn(() => "blob:artifact");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    renderViewer();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy Artifact source" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Download Artifact" }));

    expect(copy).toHaveBeenCalledWith("# Version two", "Copied");
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:artifact");
  });

  it("previews an older HTML version in the frame when the picker changes it", async () => {
    artifactHook.mockImplementation(
      (_scope: unknown, _id: string, version?: number) => ({
        data: {
          ...markdown,
          artifact: { ...markdown.artifact, type: "html" },
          version:
            version === 1
              ? {
                  ...markdown.version,
                  id: "v1",
                  version: 1,
                  content: "<h1>Old page</h1>",
                }
              : { ...markdown.version, content: "<h1>New page</h1>" },
          scriptOrigins: [],
        },
        isLoading: false,
      }),
    );
    renderViewer();

    const frame = screen.getByTitle<HTMLIFrameElement>("Artifact preview");
    expect(frame.srcdoc).toContain("<h1>New page</h1>");

    await selectOption(
      "Version 2",
      `Version 1 · You · ${formatDateTime("2026-01-01T00:00:00.000Z")}`,
    );

    const doc = screen.getByTitle<HTMLIFrameElement>("Artifact preview").srcdoc;
    expect(doc).toContain("<h1>Old page</h1>");
    expect(doc).not.toContain("New page");
    expect(screen.getByText("Read-only")).toBeInTheDocument();
  });

  it("offers no source Session link, even for an Artifact with a stored source Session", () => {
    artifactHook.mockReturnValue({
      data: {
        ...markdown,
        artifact: {
          ...markdown.artifact,
          sourceAgentSessionId: "agent-session-1",
        },
      },
      isLoading: false,
    });
    renderViewer({ showCreator: true });

    expect(
      screen.queryByRole("link", { name: "Open source Session" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy Artifact source" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download Artifact" }),
    ).toBeInTheDocument();
  });

  it("shows a tooltip matching each icon button's accessible name on focus", () => {
    renderViewer();

    for (const [name, role] of [
      ["Copy Artifact source", "button"],
      ["Download Artifact", "button"],
    ] as const) {
      const control = screen.getByRole(role, { name });
      fireEvent.focus(control);

      expect(screen.getByRole("tooltip")).toHaveTextContent(name);

      fireEvent.blur(control);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    }
  });

  it("shows a tooltip after hovering an icon button", async () => {
    vi.useFakeTimers();
    try {
      renderViewer();
      const copy = screen.getByRole("button", {
        name: "Copy Artifact source",
      });

      fireEvent.pointerMove(copy, { pointerType: "mouse" });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Copy Artifact source",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes from the header", () => {
    const onClose = vi.fn();
    renderViewer({ onClose });

    fireEvent.click(screen.getByRole("button", { name: "Close Artifact" }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers the full-screen toggle only where the panel passes one", () => {
    const onToggle = vi.fn();
    const { unmount } = renderViewer({
      fullScreen: { active: false, onToggle },
    });

    const expand = screen.getByRole("button", { name: "View full screen" });
    expect(expand).toHaveClass("hidden", "lg:inline-flex");
    fireEvent.click(expand);
    expect(onToggle).toHaveBeenCalledOnce();
    unmount();

    const expanded = renderViewer({ fullScreen: { active: true, onToggle } });
    expect(
      screen.getByRole("button", { name: "Exit full screen" }),
    ).toBeInTheDocument();
    expanded.unmount();

    renderViewer();
    expect(
      screen.queryByRole("button", { name: /full screen/ }),
    ).not.toBeInTheDocument();
  });
});

describe("ArtifactViewer while the Agent is still writing", () => {
  beforeEach(() => {
    artifactHook.mockReturnValue({ data: undefined, isLoading: false });
  });

  it("renders the partial content with the title and type once known", () => {
    renderViewer({
      artifactId: undefined,
      live: {
        status: "streaming",
        title: "Release notes",
        type: "markdown",
        content: "# Half a document",
      },
    });

    expect(screen.getByText("Release notes")).toBeInTheDocument();
    expect(screen.getByText("Markdown")).toBeInTheDocument();
    expect(screen.getByText("Streaming")).toBeInTheDocument();
    expect(screen.getByText("# Half a document")).toBeInTheDocument();
  });

  it("keeps the gutter under a Markdown document that is still streaming", () => {
    renderViewer({
      artifactId: undefined,
      live: {
        status: "streaming",
        title: "Release notes",
        type: "markdown",
        content: "# Half a document",
      },
    });

    expect(screen.getByText("# Half a document")).toHaveAttribute(
      "data-gutter",
      "document",
    );
  });

  it("waits for content without inventing a title", () => {
    renderViewer({
      artifactId: undefined,
      live: { status: "streaming", content: "" },
    });

    expect(screen.getByText("Creating Artifact…")).toBeInTheDocument();
    expect(
      screen.getByText("Waiting for the Agent to write this Artifact…"),
    ).toBeInTheDocument();
  });

  it("shows partial HTML as source and offers no Preview", () => {
    renderViewer({
      artifactId: undefined,
      live: {
        status: "streaming",
        title: "Chart",
        type: "html",
        content: "<p>Half",
      },
    });

    expect(screen.getByRole("tab", { name: "Preview" })).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Code" })).toHaveAttribute(
      "data-state",
      "active",
    );
    expect(screen.getByText(/```html/)).toBeInTheDocument();
  });

  it("renders no frame for a streaming HTML Artifact", () => {
    renderViewer({
      artifactId: undefined,
      live: {
        status: "streaming",
        title: "Chart",
        type: "html",
        content: "<p>Half a page",
      },
    });

    expect(screen.queryByTitle("Artifact preview")).not.toBeInTheDocument();
  });

  it("keeps showing the streamed content while the saved version loads", () => {
    artifactHook.mockReturnValue({ data: undefined, isLoading: true });
    renderViewer({
      live: {
        status: "streaming",
        title: "Release notes",
        type: "markdown",
        content: "# Half a document",
      },
    });

    expect(screen.getByText("# Half a document")).toBeInTheDocument();
    expect(screen.queryByText("Loading artifact")).not.toBeInTheDocument();
  });

  it("never presents a failed call's partial content as a saved Artifact", () => {
    renderViewer({
      artifactId: undefined,
      live: {
        status: "failed",
        title: "Release notes",
        type: "markdown",
        content: "# Half a document",
        error: "Artifact content must be at most 512 KB",
      },
    });

    expect(
      screen.getByText("This Artifact was not saved."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Artifact content must be at most 512 KB"),
    ).toBeInTheDocument();
    expect(screen.queryByText("# Half a document")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: "Preview" }),
    ).not.toBeInTheDocument();
  });
});
