import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { contextCreateSchema } from "@platypus/schemas";
import {
  authMock,
  configuredMutate,
  push,
  toastError,
  toastSuccess,
  resetFormHarness,
  stubAcceptedSave,
  stubRejectedSave,
} from "@/test/form-test-harness";
import {
  expectSentBodyToMatchSchema,
  revalidatedKeys,
  selectOption,
  stubPendingSave,
} from "@/test/test-utils";
import { FIX_FORM_ERRORS_MESSAGE } from "@/lib/apply-write-outcome";

// why: vi.hoisted, so the swr mock can read it before the module body runs
const state = vi.hoisted(
  (): {
    contextData: unknown;
    contexts: { id: string; workspaceId: string; content: string }[];
    orgsError: Error | undefined;
    workspacesError: Error | undefined;
    workspacesPending: boolean;
    noOrgs: boolean;
  } => ({
    contextData: undefined,
    contexts: [],
    orgsError: undefined,
    workspacesError: undefined,
    workspacesPending: false,
    noOrgs: false,
  }),
);

vi.mock("@/components/auth-provider", () => authMock);

const workspaces = [
  { id: "ws1", name: "Alpha", organizationId: "o1" },
  { id: "ws2", name: "Beta", organizationId: "o1" },
];

// why: four keys with an array key — more than the harness's swrMock expresses
vi.mock("swr", () => ({
  __esModule: true,
  default: (key: unknown) => {
    if (Array.isArray(key)) {
      // why: SWR never fetches an empty-array key, so it stays without data
      if (key.length === 0) {
        return {
          data: undefined,
          error: undefined,
          isLoading: false,
          mutate: vi.fn(),
        };
      }
      return {
        data:
          state.workspacesError || state.workspacesPending
            ? undefined
            : workspaces,
        error: state.workspacesError,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (typeof key === "string" && key.endsWith("/users/me/contexts/ctx1")) {
      return {
        data: state.contextData,
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (typeof key === "string" && key.endsWith("/users/me/contexts")) {
      return {
        data: { results: state.contexts },
        error: undefined,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    if (typeof key === "string" && key.endsWith("/organizations")) {
      return {
        data: state.orgsError
          ? undefined
          : { results: state.noOrgs ? [] : [{ id: "o1", name: "Org One" }] },
        error: state.orgsError,
        isLoading: false,
        mutate: vi.fn(),
      };
    }
    return {
      data: undefined,
      error: undefined,
      isLoading: false,
      mutate: vi.fn(),
    };
  },
  useSWRConfig: () => ({ mutate: configuredMutate }),
}));

import { WorkspaceContextForm } from "./workspace-context-form";

const CONTEXTS_URL = "http://test/users/me/contexts";
const CONTEXT_URL = `${CONTEXTS_URL}/ctx1`;

function renderEditForm() {
  state.contextData = {
    id: "ctx1",
    userId: "u1",
    workspaceId: "ws1",
    content: "existing context",
  };
  return render(<WorkspaceContextForm contextId="ctx1" />);
}

function chooseWorkspace() {
  return selectOption(screen.getByRole("combobox"), "Alpha");
}

function submit() {
  return fireEvent.click(screen.getByRole("button", { name: /Save|Update/ }));
}

describe("WorkspaceContextForm writes", () => {
  beforeEach(() => {
    resetFormHarness();
    state.contextData = undefined;
    state.contexts = [];
    state.orgsError = undefined;
    state.workspacesError = undefined;
  });

  it("creates through writeAt, revalidates the list, and lands on it", async () => {
    const fetchMock = stubAcceptedSave({ id: "c1" });

    render(<WorkspaceContextForm />);
    await chooseWorkspace();
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CONTEXTS_URL);
    expect(init.method).toBe("POST");
    expect(expectSentBodyToMatchSchema(fetchMock, contextCreateSchema)).toEqual(
      {
        content: "",
        workspaceId: "ws1",
      },
    );
    expect(revalidatedKeys(configuredMutate, [CONTEXTS_URL])).toEqual([
      CONTEXTS_URL,
    ]);
    expect(toastSuccess).toHaveBeenCalledWith("Workspace context created");
    expect(push).toHaveBeenCalledWith("/settings/contexts");
  });

  it("refuses to save without a Workspace, shows the field and the form toast, and sends nothing", async () => {
    const fetchMock = stubAcceptedSave({ id: "c1" });

    render(<WorkspaceContextForm />);
    submit();

    expect(await screen.findByText("Select a workspace")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("shows a create's conflict inline against the Workspace field", async () => {
    stubRejectedSave("You already have a context for this scope", 409);

    render(<WorkspaceContextForm />);
    await chooseWorkspace();
    submit();

    expect(
      await screen.findByText("You already have a context for this scope"),
    ).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
    expect(configuredMutate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("renders a rejected field inline and says why the save stopped", async () => {
    stubRejectedSave([{ path: ["content"], message: "Too long" }], 400);

    render(<WorkspaceContextForm />);
    await chooseWorkspace();
    submit();

    expect(await screen.findByText("Too long")).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(FIX_FORM_ERRORS_MESSAGE);
  });

  it("disables the Workspace picker and Content editor while saving", async () => {
    stubPendingSave({ id: "c1" });
    render(<WorkspaceContextForm />);
    await chooseWorkspace();

    const content = screen.getByRole("textbox", { name: "Content" });
    fireEvent.change(content, { target: { value: "hello" } });
    submit();

    await waitFor(() => expect(content).toBeDisabled());
    expect(screen.getByRole("combobox", { name: "Workspace" })).toBeDisabled();
  });

  it("updates through writeAt and revalidates both the list and the record", async () => {
    const fetchMock = stubAcceptedSave({ id: "ctx1" });

    renderEditForm();
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CONTEXT_URL);
    expect(init.method).toBe("PUT");
    expect(
      revalidatedKeys(configuredMutate, [CONTEXTS_URL, CONTEXT_URL]),
    ).toEqual([CONTEXTS_URL, CONTEXT_URL]);
    expect(toastSuccess).toHaveBeenCalledWith("Workspace context updated");
    expect(push).toHaveBeenCalledWith("/settings/contexts");
  });

  it("surfaces a forbidden update as mapped messaging", async () => {
    stubRejectedSave("Not your context", 403);

    renderEditForm();
    submit();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Not your context"),
    );
    expect(configuredMutate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps a failed delete in the dialog, with the backend's message", async () => {
    stubRejectedSave("This context is still in use", 409);

    renderEditForm();
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    expect(
      await screen.findByText("This context is still in use"),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("toasts that the Workspace context was deleted", async () => {
    stubAcceptedSave();

    renderEditForm();
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    const deleteButtons = screen.getAllByRole("button", { name: "Delete" });
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Workspace context deleted"),
    );
    expect(push).toHaveBeenCalledWith("/settings/contexts");
  });
});

describe("WorkspaceContextForm submit", () => {
  beforeEach(() => resetFormHarness());

  it("opts out of browser validation so the shared schema owns it", () => {
    render(<WorkspaceContextForm />);

    const save = screen.getByRole("button", { name: /Save|Update/ });
    expect((save as HTMLButtonElement).form).toHaveAttribute("novalidate");
  });
});

describe("WorkspaceContextForm workspace read", () => {
  beforeEach(() => {
    resetFormHarness();
    state.contextData = undefined;
    state.contexts = [];
    state.orgsError = undefined;
    state.workspacesError = undefined;
    state.workspacesPending = false;
    state.noOrgs = false;
  });

  it("disables the picker and explains when every workspace already has a context", () => {
    state.contexts = [
      { id: "c1", workspaceId: "ws1", content: "First" },
      { id: "c2", workspaceId: "ws2", content: "Second" },
    ];

    render(<WorkspaceContextForm />);

    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(
      screen.getByText("Every workspace already has a context"),
    ).toBeInTheDocument();
  });

  it("holds the Workspace picker disabled, and says why, while workspaces load", () => {
    state.workspacesPending = true;

    render(<WorkspaceContextForm />);

    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByText("Loading workspaces...")).toBeInTheDocument();
  });

  it("does not hold the picker loading for a user in no organization", () => {
    state.noOrgs = true;

    render(<WorkspaceContextForm />);

    expect(screen.queryByText("Loading workspaces...")).not.toBeInTheDocument();
  });

  it("surfaces a failed workspaces read in the UI, not the console", () => {
    state.workspacesError = new Error("500");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    render(<WorkspaceContextForm />);

    expect(
      screen.getByText("Couldn't load your workspaces."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveAttribute(
      "data-variant",
      "destructive",
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("surfaces a failed organizations read, which the picker also depends on", () => {
    state.orgsError = new Error("500");

    render(<WorkspaceContextForm />);

    expect(
      screen.getByText("Couldn't load your workspaces."),
    ).toBeInTheDocument();
  });
});
