import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { contextCreateSchema, contextUpdateSchema } from "@platypus/schemas";
import {
  expectSentBodyToMatchSchema,
  stubAcceptedSave,
  stubPendingSave,
  stubRejectedSave,
  toastError,
  toastSuccess,
  revalidatedKeys,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => ({
  useBackendUrl: () => "http://test",
  useAuth: () => ({ user: { id: "u1" } }),
}));

vi.mock("@/components/contexts-list", () => ({
  ContextsList: () => null,
}));

const WARM = {
  data: {
    results: [
      { id: "ctx1", workspaceId: null, content: "saved global context" },
    ],
  },
  isLoading: false,
  error: undefined as unknown,
};
const swrState = vi.hoisted(() => ({
  response: {} as { data?: unknown; isLoading: boolean; error?: unknown },
}));
const mutate = vi.fn();
const configuredMutate = vi.hoisted(() => vi.fn());

vi.mock("swr", () => ({
  useSWRConfig: () => ({ cache: new Map(), mutate: configuredMutate }),
  __esModule: true,
  default: () => ({ ...swrState.response, mutate }),
}));

import ContextsPage from "./page";

describe("ContextsPage global context field", () => {
  beforeEach(() => {
    swrState.response = WARM;
  });

  it("shows the saved global context immediately when SWR data is already warm on mount", () => {
    render(<ContextsPage />);

    expect(
      screen.getByDisplayValue("saved global context"),
    ).toBeInTheDocument();
  });

  it("hides the editor and disables Save until the read lands", () => {
    swrState.response = { data: undefined, isLoading: true };
    render(<ContextsPage />);

    expect(
      screen.getByRole("status", { name: "Loading global context" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows the failure and keeps Save disabled when the read fails cold", () => {
    swrState.response = {
      data: undefined,
      isLoading: false,
      error: { message: "Boom" },
    };
    render(<ContextsPage />);

    expect(
      screen.getByText("Failed to load global context. Boom"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("ContextsPage revalidation", () => {
  it("keeps what the user is typing when the contexts revalidate", () => {
    swrState.response = WARM;
    const { rerender } = render(<ContextsPage />);

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "half-typed" },
    });
    swrState.response = {
      ...WARM,
      data: { results: [...WARM.data.results.map((c) => ({ ...c }))] },
    };
    rerender(<ContextsPage />);

    expect(screen.getByRole("textbox")).toHaveValue("half-typed");
  });
});

describe("ContextsPage saving the global context", () => {
  const NONE = { ...WARM, data: { results: [] } };

  const save = (content: string) => {
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: content },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };

  it("updates the existing global context in place", async () => {
    swrState.response = WARM;
    const fetchMock = stubAcceptedSave();
    render(<ContextsPage />);

    save("updated");

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Global context saved"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/users/me/contexts/ctx1");
    expect(init).toMatchObject({ method: "PUT" });
    expect(expectSentBodyToMatchSchema(fetchMock, contextUpdateSchema)).toEqual(
      { content: "updated" },
    );
    expect(
      revalidatedKeys(configuredMutate, ["http://test/users/me/contexts"]),
    ).toHaveLength(1);
  });

  it("creates the global context when there is none yet", async () => {
    swrState.response = NONE;
    const fetchMock = stubAcceptedSave();
    render(<ContextsPage />);

    save("first");

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Global context saved"),
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://test/users/me/contexts");
    expect(init).toMatchObject({ method: "POST" });
    expect(expectSentBodyToMatchSchema(fetchMock, contextCreateSchema)).toEqual(
      {
        content: "first",
        workspaceId: null,
      },
    );
  });

  it("disables the editor while the save is in flight", async () => {
    swrState.response = WARM;
    stubPendingSave();
    render(<ContextsPage />);

    const editor = screen.getByRole("textbox");
    fireEvent.change(editor, { target: { value: "updated" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(editor).toBeDisabled());
    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
  });

  it.each([
    ["a create refused because one already exists", NONE, 409],
    ["a failed create", NONE, 500],
    ["a failed update", WARM, 409],
  ])(
    "reports %s with the server's message",
    async (_name, response, status) => {
      swrState.response = response;
      configuredMutate.mockClear();
      stubRejectedSave("Nope", status);
      render(<ContextsPage />);

      save("text");

      await waitFor(() => expect(toastError).toHaveBeenCalledWith("Nope"));
      expect(configuredMutate).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    },
  );
});
