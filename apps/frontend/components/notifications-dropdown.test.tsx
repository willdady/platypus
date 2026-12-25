import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import {
  firePageShow,
  jsonResponse,
  openDropdownMenu,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: { id: "u1" } }),
}));

type SwrCall = {
  key: string | null;
  config?: { refreshInterval?: number };
};

type Feed = { results?: unknown[]; count?: number };

const { swrCalls, feeds, mutate, mutatedKeys, toastError } = vi.hoisted(() => {
  const feeds: Record<string, Feed> = {};
  return {
    swrCalls: [] as SwrCall[],
    feeds,
    mutate: vi.fn(),
    mutatedKeys: [] as (string | null)[],
    toastError: vi.fn(),
  };
});

vi.mock("sonner", () => ({ toast: { error: toastError } }));

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map() }),
  __esModule: true,
  default: (key: string | null, _fn: unknown, config?: SwrCall["config"]) => {
    swrCalls.push({ key, config });
    const tail = Object.keys(feeds).find((t) => key?.endsWith(t));
    return {
      data: tail ? feeds[tail] : { results: [], count: 0 },
      mutate: (...args: unknown[]): void => {
        mutatedKeys.push(key);
        mutate(...args);
      },
    };
  },
}));

import { NotificationsDropdown } from "./notifications-dropdown";

function lastConfigFor(keyFragment: string): SwrCall["config"] {
  const call = [...swrCalls]
    .reverse()
    .find((c) => c.key?.includes(keyFragment));
  if (!call) throw new Error(`No SWR call for ${keyFragment}`);
  return call.config;
}

beforeEach(() => {
  swrCalls.length = 0;
  mutatedKeys.length = 0;
  for (const tail of Object.keys(feeds)) delete feeds[tail];
  mutate.mockReset();
  toastError.mockReset();
});

const NOTIFICATIONS_URL =
  "http://test/organizations/org1/workspaces/ws1/notifications";

const unread = {
  id: "n1",
  agentName: "Scout",
  title: "Nightly digest",
  body: "All green",
  isRead: false,
  createdAt: new Date().toISOString(),
};

describe("NotificationsDropdown trigger", () => {
  it("uses the header's icon-xs size on the bell", () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);

    expect(screen.getByRole("button", { name: "Notifications" })).toHaveClass(
      "size-7",
    );
  });
});

describe("NotificationsDropdown polling", () => {
  it("does not poll any feed while the dropdown is closed", () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);

    expect(lastConfigFor("/unread-count")?.refreshInterval).toBe(0);
    expect(lastConfigFor("/users/me/invitations")?.refreshInterval).toBe(0);
  });

  it("starts polling the workspace feeds and invitations once opened", async () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();

    expect(lastConfigFor("/notifications")?.refreshInterval).toBe(30000);
    expect(lastConfigFor("/unread-count")?.refreshInterval).toBe(30000);
    expect(lastConfigFor("/users/me/invitations")?.refreshInterval).toBe(
      120000,
    );
  });

  it("leaves the notification list unread until the bell opens", async () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);

    expect(swrCalls.some((c) => c.key === NOTIFICATIONS_URL)).toBe(false);
    await openDropdownMenu();
    expect(swrCalls.some((c) => c.key === NOTIFICATIONS_URL)).toBe(true);
  });

  it("reads notifications through the workspace-scoped key", async () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();

    expect(
      swrCalls.some(
        (c) =>
          c.key ===
          "http://test/organizations/org1/workspaces/ws1/notifications",
      ),
    ).toBe(true);
  });

  it("revalidates the unread count when the page is restored", () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);

    firePageShow(true);

    expect(mutatedKeys).toEqual([
      "http://test/organizations/org1/workspaces/ws1/notifications/unread-count",
    ]);
  });

  it("does not revalidate on an ordinary page load", () => {
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);

    firePageShow(false);

    expect(mutatedKeys).toEqual([]);
  });
});

describe("NotificationsDropdown feed", () => {
  const renderWithFeed = () => {
    feeds["/notifications"] = { results: [unread] };
    feeds["/unread-count"] = { count: 1 };
    feeds["/users/me/invitations"] = {
      results: [{ id: "i1", organizationName: "Acme" }],
    };
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
  };

  it("counts unread notifications and pending invitations on the bell", async () => {
    renderWithFeed();

    expect(
      screen.getByRole("button", { name: "Notifications (2)" }),
    ).toBeInTheDocument();
    await openDropdownMenu();
    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
  });

  it("keeps the dark-mode badge opaque with a dark foreground", () => {
    renderWithFeed();

    const button = screen.getByRole("button", { name: "Notifications (2)" });
    const badge = within(button).getByText("2");
    expect(badge).not.toHaveClass("dark:bg-destructive/60");
    expect(badge).toHaveClass(
      "bg-destructive",
      "text-destructive-foreground",
      "dark:text-background",
    );
  });

  it("marks an unread notification read when it is opened", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    renderWithFeed();
    await openDropdownMenu();
    mutate.mockReset();

    fireEvent.click(screen.getByText("Nightly digest"));

    expect(screen.getByText("Show less")).toBeInTheDocument();
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenCalledWith(
      `${NOTIFICATIONS_URL}/n1/read`,
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("dismisses a notification, and says why when that is refused", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(403, { error: "Not yours" }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithFeed();
    await openDropdownMenu();
    mutate.mockReset();

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Not yours"));
    expect(fetchMock).toHaveBeenCalledWith(
      `${NOTIFICATIONS_URL}/n1`,
      expect.objectContaining({ method: "DELETE" }),
    );
    expect(mutate).not.toHaveBeenCalled();
  });

  it("hides a dismissed notification at once and restores it if refused", async () => {
    let refuse!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            refuse = () => resolve(jsonResponse(403, { error: "Not yours" }));
          }),
      ),
    );
    renderWithFeed();
    await openDropdownMenu();

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );

    expect(screen.queryByText("Nightly digest")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Notifications (1)",
        // why: Radix hides the trigger from the a11y tree while the menu is open
        hidden: true,
      }),
    ).toBeInTheDocument();

    await act(async () => refuse());

    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Notifications (2)", hidden: true }),
    ).toBeInTheDocument();
  });

  it("counts a notification read at once and unread again if refused", async () => {
    let refuse!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            refuse = () => resolve(jsonResponse(403, { error: "Not yours" }));
          }),
      ),
    );
    renderWithFeed();
    await openDropdownMenu();

    fireEvent.click(screen.getByText("Nightly digest"));

    expect(
      screen.getByRole("button", { name: "Notifications (1)", hidden: true }),
    ).toBeInTheDocument();

    await act(async () => refuse());

    expect(toastError).toHaveBeenCalledWith("Not yours");
    expect(
      screen.getByRole("button", { name: "Notifications (2)", hidden: true }),
    ).toBeInTheDocument();
  });

  it("keeps a dismissed row hidden when an earlier mark-read lands", async () => {
    const answers: Array<() => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            answers.push(() => resolve(jsonResponse(200, {})));
          }),
      ),
    );
    renderWithFeed();
    await openDropdownMenu();

    fireEvent.click(screen.getByText("Nightly digest"));
    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss notification" }),
    );
    await act(async () => answers[0]());

    expect(screen.queryByText("Nightly digest")).not.toBeInTheDocument();
  });

  it("marks everything read in one write", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    renderWithFeed();
    await openDropdownMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all as read" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${NOTIFICATIONS_URL}/read-all`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });
});

describe("NotificationsDropdown avatar", () => {
  // why: jsdom never loads images, so model the image status Radix reads
  class TestImage extends EventTarget {
    src = "";
    complete = true;
    get naturalWidth() {
      return this.src.endsWith("/broken.png") ? 0 : 32;
    }
  }
  beforeEach(() => vi.stubGlobal("Image", TestImage));
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["whose avatar image fails to load", "https://example.com/broken.png"],
    ["with no avatar URL", undefined],
  ] as const)(
    "shows the Bot icon for an Agent %s",
    async (_, agentAvatarUrl) => {
      feeds["/notifications"] = { results: [{ ...unread, agentAvatarUrl }] };
      render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
      await openDropdownMenu();

      expect(
        await screen.findByRole("img", { name: "Scout avatar" }),
      ).toBeInTheDocument();
      expect(screen.queryByAltText("Scout")).not.toBeInTheDocument();
    },
  );

  it("shows the Agent's avatar image when it loads", async () => {
    feeds["/notifications"] = {
      results: [{ ...unread, agentAvatarUrl: "https://example.com/scout.png" }],
    };
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();

    expect(await screen.findByAltText("Scout")).toHaveAttribute(
      "src",
      "https://example.com/scout.png",
    );
  });
});

describe("NotificationsDropdown keyboard", () => {
  const renderFeed = async () => {
    feeds["/notifications"] = { results: [unread] };
    feeds["/unread-count"] = { count: 1 };
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();
  };
  const row = () => screen.getByRole("menuitem", { name: /Nightly digest/ });

  it("makes each notification a menu item the arrow keys reach", async () => {
    await renderFeed();

    expect(row()).toBeInTheDocument();
  });

  it("says a notification is unread in words, not just a dot", async () => {
    await renderFeed();

    expect(within(row()).getByText("Unread")).toHaveClass("sr-only");
  });

  it("expands and marks read on Enter, keeping the menu open", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    await renderFeed();

    fireEvent.keyDown(row(), { key: "Enter" });

    expect(screen.getByText("Show less")).toBeInTheDocument();
    expect(row()).toHaveAttribute("aria-expanded", "true");
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${NOTIFICATIONS_URL}/n1/read`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
  });

  it("dismisses the focused notification on Delete", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    await renderFeed();

    expect(row()).toHaveAttribute("aria-keyshortcuts", "Delete");
    fireEvent.keyDown(row(), { key: "Delete" });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${NOTIFICATIONS_URL}/n1`,
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });
});

describe("NotificationsDropdown body", () => {
  const renderBody = async (body: string) => {
    feeds["/notifications"] = { results: [{ ...unread, body }] };
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();
  };

  it("renders an unordered list with every item", async () => {
    await renderBody("Acceptance criteria:\n- item one\n- item two\n\nSize: S");

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("UL");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["item one", "item two"]);
    expect(screen.getByText("Size: S")).toBeInTheDocument();
  });

  it("renders an ordered list with every item", async () => {
    await renderBody("1. first\n2. second");

    const list = screen.getByRole("list");
    expect(list.tagName).toBe("OL");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["first", "second"]);
  });

  it("shows a disallowed block's text without its element", async () => {
    await renderBody("## Title\n\nDetails");

    expect(await screen.findByText("Title")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Title" }),
    ).not.toBeInTheDocument();
  });

  it("confirms a link before opening it, without toggling the entry", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    await renderBody("See [the run](https://example.com/run)");

    fireEvent.click(await screen.findByRole("button", { name: "the run" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Open external link?",
    });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open link" }));
    expect(open).toHaveBeenCalledWith(
      "https://example.com/run",
      "_blank",
      "noreferrer",
    );
    expect(screen.queryByText("Show less")).not.toBeInTheDocument();
    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
  });

  it("cancels the confirmation and leaves the dropdown open", async () => {
    await renderBody("See [the run](https://example.com/run)");
    const link = await screen.findByRole("button", { name: "the run" });

    fireEvent.click(link);
    const dialog = await screen.findByRole("dialog", {
      name: "Open external link?",
    });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(
      screen.queryByRole("dialog", { name: "Open external link?" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Nightly digest")).toBeInTheDocument();
    expect(screen.queryByText("Show less")).not.toBeInTheDocument();
  });
});

describe("NotificationsDropdown source link", () => {
  const renderWithSource = async (
    source: unknown,
    over: Record<string, unknown> = {},
  ) => {
    feeds["/notifications"] = { results: [{ ...unread, ...over, source }] };
    render(<NotificationsDropdown orgId="org1" workspaceId="ws1" />);
    await openDropdownMenu();
  };

  it.each([
    [
      { kind: "session", agentSessionId: "agent-session-1" },
      "/org1/workspace/ws1/sessions/agent-session-1",
    ],
    [
      { kind: "triggerRun", triggerRunId: "run-1" },
      "/org1/workspace/ws1/trigger-runs/run-1",
    ],
  ])("links a notification from %o to its page", async (source, href) => {
    await renderWithSource(source);

    expect(screen.getByRole("menuitem", { name: "Open" })).toHaveAttribute(
      "href",
      href,
    );
  });

  it("links a Notification stored before the upgrade to its Session", async () => {
    await renderWithSource({
      kind: "session",
      agentSessionId: "agent-session-1",
    });

    expect(screen.getByRole("menuitem", { name: "Open" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/sessions/agent-session-1",
    );
  });

  it("shows no link for a notification without a source", async () => {
    await renderWithSource(null);

    expect(
      screen.queryByRole("menuitem", { name: "Open" }),
    ).not.toBeInTheDocument();
  });

  it("shows a Trigger run failure notice as from Platypus and links to the run", async () => {
    await renderWithSource(
      { kind: "triggerRun", triggerRunId: "run-1" },
      { agentName: null },
    );

    expect(screen.getByText("Platypus")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Open" })).toHaveAttribute(
      "href",
      "/org1/workspace/ws1/trigger-runs/run-1",
    );
  });

  it("marks it read and closes the bell when the link is followed", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    await renderWithSource({
      kind: "session",
      agentSessionId: "agent-session-1",
    });

    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${NOTIFICATIONS_URL}/n1/read`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    expect(screen.queryByText("Nightly digest")).not.toBeInTheDocument();
  });
});
