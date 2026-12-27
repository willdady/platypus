import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import InviteTokenPage from "./page";
import { jsonResponse } from "@/test/test-utils";

const mockPush = vi.fn();
const mockSignOut = vi.fn();
const mockRefreshSession = vi.fn().mockResolvedValue(undefined);

let mockToken = "tok_0";

vi.mock("next/navigation", () => ({
  useParams: () => ({ token: mockToken }),
  useRouter: () => ({ push: mockPush }),
}));

let mockUser: { email: string } | null = null;

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://backend.test",
  useAuth: () => ({
    user: mockUser,
    isPending: false,
    refreshSession: mockRefreshSession,
  }),
  useAuthClient: () => ({ signOut: mockSignOut }),
}));

const RESOLUTION_BODY = {
  email: "invitee@example.com",
  organizationName: "Acme",
};

const ACCEPT_BODY = {
  message: "Invitation accepted",
  organizationId: "org-9",
  workspaceId: "ws-9",
};
const WORKSPACE_PATH = "/org-9/workspace/ws-9";

type StubbedInit = { method?: string; credentials?: string; body?: string };
type StubFetch = (url: string, init?: StubbedInit) => Promise<Response>;

function stubInvite(
  routes: Partial<Record<"register" | "accept", [number, unknown]>> = {},
) {
  const fetchMock = vi.fn<StubFetch>(async (url) => {
    const route = (["register", "accept"] as const).find((r) =>
      String(url).endsWith(`/${r}`),
    );
    const [status, body] = (route && routes[route]) ?? [200, RESOLUTION_BODY];
    return jsonResponse(status, body);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function called(fetchMock: ReturnType<typeof stubInvite>, suffix: string) {
  return fetchMock.mock.calls.some(([url]) => String(url).endsWith(suffix));
}

async function fillRegistration() {
  fireEvent.change(await screen.findByLabelText("Name"), {
    target: { value: "Robin" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "at-least-8-chars" },
  });
  fireEvent.click(screen.getByRole("button", { name: /accept invitation/i }));
}

describe("InviteTokenPage", () => {
  let tokenCounter = 0;

  beforeEach(() => {
    mockUser = null;
    mockToken = `tok_${++tokenCounter}`;
    window.history.replaceState(null, "", `/invite/${mockToken}`);
  });

  it("scrubs the token from the visible URL on mount", () => {
    stubInvite();

    render(<InviteTokenPage />);

    expect(window.location.pathname).toBe("/invite");
  });

  it("holds a skeleton, not the not-found message, while the link resolves", () => {
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));

    render(<InviteTokenPage />);

    expect(
      screen.getByRole("status", { name: "Loading invitation" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Invitation not found")).not.toBeInTheDocument();
  });

  it("shows a not-found message for an invalid or already-redeemed token", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(404, {})));

    render(<InviteTokenPage />);

    expect(await screen.findByText("Invitation not found")).toBeInTheDocument();
  });

  it("shows a retryable load error, not not-found, when the lookup fails", async () => {
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        fail ? jsonResponse(500, {}) : jsonResponse(200, RESOLUTION_BODY),
      ),
    );

    render(<InviteTokenPage />);

    expect(
      await screen.findByText("Couldn't load invitation"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Invitation not found")).not.toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByLabelText("Email")).toBeInTheDocument();
  });

  describe("no session", () => {
    it("renders a registration form with the invited email fixed and non-editable", async () => {
      stubInvite();

      render(<InviteTokenPage />);

      const emailInput =
        await screen.findByLabelText<HTMLInputElement>("Email");
      expect(emailInput.value).toBe("invitee@example.com");
      expect(emailInput).toBeDisabled();
      expect(screen.getByText("Acme", { exact: false })).toBeInTheDocument();
    });

    it("registers via /register and redirects on success", async () => {
      const fetchMock = stubInvite({ register: [200, ACCEPT_BODY] });

      render(<InviteTokenPage />);
      await fillRegistration();

      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(WORKSPACE_PATH),
      );
      expect(mockPush).not.toHaveBeenCalledWith("/");

      const registerCall = fetchMock.mock.calls.find(([url]) =>
        String(url).endsWith("/register"),
      )!;
      expect(registerCall[1]).toMatchObject({
        method: "POST",
        credentials: "include",
      });
      expect(JSON.parse(registerCall[1]?.body ?? "")).toEqual({
        name: "Robin",
        password: "at-least-8-chars",
      });
    });

    it("keeps the Accept invitation verb while registering", async () => {
      let resolveRegister!: (response: Response) => void;
      const fetchMock = vi.fn((url: string) =>
        String(url).endsWith("/register")
          ? new Promise<Response>((resolve) => {
              resolveRegister = resolve;
            })
          : Promise.resolve(jsonResponse(200, RESOLUTION_BODY)),
      );
      vi.stubGlobal("fetch", fetchMock);

      render(<InviteTokenPage />);
      await fillRegistration();

      expect(
        await screen.findByRole("button", {
          name: "Accepting invitation...",
        }),
      ).toBeDisabled();

      resolveRegister(jsonResponse(200, ACCEPT_BODY));
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(WORKSPACE_PATH),
      );
    });

    it("keeps the registration form, with the reason, when it is refused", async () => {
      stubInvite({ register: [400, { error: "Password is too short" }] });

      render(<InviteTokenPage />);
      await fillRegistration();

      expect(
        await screen.findByText("Password is too short"),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("Name")).toHaveValue("Robin");
      expect(mockPush).not.toHaveBeenCalled();
    });
  });

  describe("signed in as the invited address", () => {
    it("shows a single Accept action and redirects on success", async () => {
      mockUser = { email: "invitee@example.com" };
      const fetchMock = stubInvite({ accept: [200, ACCEPT_BODY] });

      render(<InviteTokenPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: /accept invitation/i }),
      );

      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(WORKSPACE_PATH),
      );
      expect(mockPush).not.toHaveBeenCalledWith("/");
      expect(called(fetchMock, "/accept")).toBe(true);
    });

    it("says why and stays put when the accept is refused", async () => {
      mockUser = { email: "invitee@example.com" };
      stubInvite({ accept: [404, { error: "Invitation link not found" }] });

      render(<InviteTokenPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: /accept invitation/i }),
      );

      expect(
        await screen.findByText("Invitation link not found"),
      ).toBeInTheDocument();
      expect(mockPush).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: /accept invitation/i }),
      ).toBeEnabled();
    });
  });

  describe("signed in as a different address", () => {
    it("refuses, explains, and offers sign-out without calling accept or register", async () => {
      mockUser = { email: "someone-else@example.com" };
      const fetchMock = stubInvite();

      render(<InviteTokenPage />);

      expect(await screen.findByText("Wrong account")).toBeInTheDocument();
      expect(
        screen.getByText("someone-else@example.com", { exact: false }),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /sign out/i }));
      expect(mockSignOut).toHaveBeenCalled();

      expect(called(fetchMock, "/accept")).toBe(false);
      expect(called(fetchMock, "/register")).toBe(false);
    });
  });
});
