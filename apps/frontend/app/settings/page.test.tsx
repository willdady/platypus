import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { contextCreateSchema, contextUpdateSchema } from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  setupUser,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
} from "@/test/test-utils";

type SwrResponse = { data?: unknown; isLoading: boolean; error?: unknown };
type AuthUser = {
  id: string;
  name: string;
  email: string;
  timezone?: string | null;
} | null;

const { authState, updateUser, swr } = vi.hoisted(() => {
  const updateUser = vi.fn();
  const authState: { user: AuthUser } = { user: null };
  const response: SwrResponse = { data: { results: [] }, isLoading: false };
  const swr: {
    response: SwrResponse;
    mutate: Mock;
    configuredMutate: Mock;
  } = { response, mutate: vi.fn(), configuredMutate: vi.fn() };
  return { updateUser, authState, swr };
});

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => authState,
  useAuthClient: () => ({ updateUser }),
  useBackendUrl: () => "http://test",
}));

vi.mock("swr", () => ({
  __esModule: true,
  useSWRConfig: () => ({ cache: new Map(), mutate: swr.configuredMutate }),
  default: () => ({ ...swr.response, mutate: swr.mutate }),
}));

import UserSettingsPage from "./page";

const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;

function warmContext(content = "saved global context"): SwrResponse {
  return {
    data: {
      results: [
        {
          id: "ctx1",
          userId: "u1",
          content,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    },
    isLoading: false,
  };
}

beforeEach(() => {
  updateUser.mockReset().mockResolvedValue({ error: null });
  authState.user = { id: "u1", name: "Ada", email: "ada@example.com" };
  swr.response = warmContext();
  swr.mutate.mockReset();
  swr.configuredMutate.mockReset();
});

function timezoneField() {
  return screen.getByRole("combobox", { name: "Timezone" });
}
function nameField() {
  return screen.getByRole("textbox", { name: "Name" });
}
function saveButton() {
  return screen.getByRole("button", { name: "Save" });
}
function save() {
  return fireEvent.click(saveButton());
}
function globalContextField() {
  return screen.getByRole("textbox", { name: "Global context" });
}
function changeGlobalContext(content: string) {
  fireEvent.change(globalContextField(), { target: { value: content } });
}

describe("Profile Settings name", () => {
  it("shows an inline error for an empty name and saves a changed name on Enter", async () => {
    render(<UserSettingsPage />);

    const input = nameField();
    fireEvent.change(input, { target: { value: "  " } });
    save();

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Name cannot be empty");
    expect(updateUser).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "Grace" } });
    await setupUser().type(input, "{Enter}");

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ name: "Grace" }),
    );
  });
});

describe("Profile Settings timezone", () => {
  it("shows the saved timezone", () => {
    authState.user!.timezone = "Australia/Melbourne";
    render(<UserSettingsPage />);

    expect(timezoneField()).toHaveTextContent("Australia/Melbourne");
  });

  it("fills the detected zone without saving, then saves it on submit", async () => {
    render(<UserSettingsPage />);
    expect(timezoneField()).toHaveTextContent("Not set");

    fireEvent.click(
      screen.getByRole("button", { name: `Use detected (${detected})` }),
    );

    expect(timezoneField()).toHaveTextContent(detected);
    expect(updateUser).not.toHaveBeenCalled();

    save();
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ timezone: detected }),
    );
  });

  it("clears the timezone back to unset", async () => {
    authState.user!.timezone = "Australia/Melbourne";
    render(<UserSettingsPage />);

    fireEvent.click(screen.getByRole("button", { name: "Clear timezone" }));
    expect(timezoneField()).toHaveTextContent("Not set");

    save();
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ timezone: null }),
    );
  });

  it("does not save anything on first visit", () => {
    render(<UserSettingsPage />);
    expect(updateUser).not.toHaveBeenCalled();
  });
});

describe("Profile Settings global context", () => {
  it("shows the saved text with its helper text and character counter", () => {
    swr.response = warmContext("saved global context");
    render(<UserSettingsPage />);

    expect(globalContextField()).toHaveValue("saved global context");
    expect(
      screen.getByText(/Your global context applies across all workspaces/),
    ).toBeInTheDocument();
    expect(globalContextField()).toHaveAccessibleDescription(
      /Your global context applies across all workspaces/,
    );
    expect(screen.getByText("20/1000")).toBeInTheDocument();
  });

  it("shows a loading skeleton while keeping the rest of the profile visible", () => {
    swr.response = { data: undefined, isLoading: true };
    render(<UserSettingsPage />);

    expect(
      screen.getByRole("status", { name: "Loading global context" }),
    ).toBeInTheDocument();
    expect(nameField()).toHaveValue("Ada");
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(timezoneField()).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Global context" }),
    ).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it("shows a failed load with retry without hiding the rest of the profile", () => {
    swr.response = {
      data: undefined,
      isLoading: false,
      error: { message: "Boom" },
    };
    render(<UserSettingsPage />);

    expect(
      screen.getByText("Failed to load global context. Boom"),
    ).toBeInTheDocument();
    expect(nameField()).toHaveValue("Ada");
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(timezoneField()).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(swr.mutate).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("saves the name and timezone without writing a context that failed to load", async () => {
    const fetchMock = stubAcceptedSave();
    swr.response = {
      data: undefined,
      isLoading: false,
      error: { message: "Boom" },
    };
    render(<UserSettingsPage />);

    fireEvent.change(nameField(), { target: { value: "Grace" } });
    save();

    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ name: "Grace" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps what the user is typing when the context revalidates", () => {
    const { rerender } = render(<UserSettingsPage />);

    changeGlobalContext("half-typed");
    swr.response = warmContext("changed on the server");
    rerender(<UserSettingsPage />);

    expect(globalContextField()).toHaveValue("half-typed");
  });

  it("updates the existing global context in place", async () => {
    const fetchMock = stubAcceptedSave();
    render(<UserSettingsPage />);

    changeGlobalContext("updated");
    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Profile updated"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/users/me/contexts/ctx1");
    expect(init).toMatchObject({ method: "PUT" });
    expect(expectSentBodyToMatchSchema(fetchMock, contextUpdateSchema)).toEqual(
      { content: "updated" },
    );
    expect(swr.mutate).toHaveBeenCalledTimes(1);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("creates the global context when there is none yet", async () => {
    swr.response = { data: { results: [] }, isLoading: false };
    const fetchMock = stubAcceptedSave();
    render(<UserSettingsPage />);

    changeGlobalContext("first");
    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Profile updated"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/users/me/contexts");
    expect(init).toMatchObject({ method: "POST" });
    expect(expectSentBodyToMatchSchema(fetchMock, contextCreateSchema)).toEqual(
      { content: "first" },
    );
  });

  it("clears the global context", async () => {
    const fetchMock = stubAcceptedSave();
    render(<UserSettingsPage />);

    changeGlobalContext("");
    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Profile updated"),
    );
    expect(expectSentBodyToMatchSchema(fetchMock, contextUpdateSchema)).toEqual(
      { content: "" },
    );
  });

  it("disables the editor while the save is in flight", async () => {
    stubPendingSave();
    render(<UserSettingsPage />);

    const editor = globalContextField();
    fireEvent.change(editor, { target: { value: "updated" } });
    save();

    await waitFor(() => expect(editor).toBeDisabled());
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });

  it("shows a server validation error inline under the field", async () => {
    stubRejectedSave([{ path: ["content"], message: "Too long" }], 400);
    render(<UserSettingsPage />);

    changeGlobalContext("text");
    save();

    expect(await screen.findByText("Too long")).toBeInTheDocument();
    expect(updateUser).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
  });

  it.each([
    ["a create refused because one already exists", [], 409],
    ["a failed create", [], 500],
    ["a failed update", null, 500],
  ])("reports %s with the server's message", async (_name, results, status) => {
    if (results) {
      swr.response = { data: { results }, isLoading: false };
    }
    stubRejectedSave("Nope", status);
    render(<UserSettingsPage />);

    changeGlobalContext("text");
    save();

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Nope"));
    expect(swr.mutate).not.toHaveBeenCalled();
    expect(saveButton()).toBeEnabled();
  });

  it("saves every changed field with the one Save button", async () => {
    const fetchMock = stubAcceptedSave();
    render(<UserSettingsPage />);

    fireEvent.change(nameField(), { target: { value: "Grace" } });
    fireEvent.click(
      screen.getByRole("button", { name: `Use detected (${detected})` }),
    );
    changeGlobalContext("new notes");
    expect(screen.getAllByRole("button", { name: /save/i })).toHaveLength(1);
    save();

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Profile updated"),
    );
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledExactlyOnceWith({
      name: "Grace",
      timezone: detected,
    });
  });

  it("keeps every edit when saving the name and timezone fails", async () => {
    stubAcceptedSave();
    updateUser.mockResolvedValue({ error: { message: "Nope" } });
    render(<UserSettingsPage />);

    fireEvent.change(nameField(), { target: { value: "Grace" } });
    changeGlobalContext("new notes");
    save();

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Nope"));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(nameField()).toHaveValue("Grace");
    expect(globalContextField()).toHaveValue("new notes");
  });

  it("keeps unsaved name edits when the context arrives late", () => {
    swr.response = { data: undefined, isLoading: true };
    const { rerender } = render(<UserSettingsPage />);
    fireEvent.change(nameField(), { target: { value: "Grace" } });

    swr.response = warmContext("late");
    rerender(<UserSettingsPage />);

    expect(nameField()).toHaveValue("Grace");
    expect(globalContextField()).toHaveValue("late");
  });
});
