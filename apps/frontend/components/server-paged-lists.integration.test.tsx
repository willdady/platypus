import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { SWRConfig } from "swr";
import type { ReactNode } from "react";
import {
  authMock,
  authState,
  jsonResponse,
  navigationMock,
  resetSharedSpies,
  setupUser,
} from "@/test/test-utils";

vi.mock("@/components/auth-provider", () => authMock);
vi.mock("next/navigation", () => navigationMock);

import { ArtifactsList } from "./artifacts-list";
import { UsersList } from "./users-list";

const now = "2026-01-01T00:00:00.000Z";
const artifacts = Array.from({ length: 13 }, (_, i) => ({
  id: `a${i + 1}`,
  workspaceId: "ws1",
  title: `Item ${i + 1}`,
  type: "markdown",
  language: null,
  createdAt: now,
  updatedAt: now,
}));
const users = Array.from({ length: 26 }, (_, i) => ({
  id: `u${i + 1}`,
  name: `Item ${i + 1}`,
  email: `item${i + 1}@example.com`,
  role: "user",
  emailVerified: true,
  createdAt: now,
  updatedAt: now,
}));

let rows: { id: string }[];

function serve(envelope: (page: unknown[], total: number) => unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        rows = rows.slice(0, -1);
        return jsonResponse(200, { success: true });
      }
      const query = new URL(String(input), "http://test").searchParams;
      const offset = Number(query.get("offset"));
      const limit = Number(query.get("limit"));
      return jsonResponse(
        200,
        envelope(rows.slice(offset, offset + limit), rows.length),
      );
    }),
  );
}

// why: real SWR, since the stale count came from its request de-duplication
function renderFresh(ui: ReactNode) {
  render(<SWRConfig value={{ provider: () => new Map() }}>{ui}</SWRConfig>);
}

async function deleteOnlyRowOfPageTwo(name: string) {
  const user = setupUser();
  await user.click(await screen.findByRole("button", { name: "Next page" }));
  await user.click(
    await screen.findByRole("button", { name: `Actions for ${name}` }),
  );
  await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).queryByRole("textbox");
  if (confirm) await user.type(confirm, "Delete user");
  await user.click(within(dialog).getByRole("button", { name: /^Delete/ }));
}

beforeEach(() => {
  resetSharedSpies();
  authState.ownsWorkspace = true;
  window.history.replaceState(null, "", "/");
});

describe("deleting the only row of the last page", () => {
  it("returns the Artifacts list to one page with a fresh count", async () => {
    rows = artifacts;
    serve((results, totalCount) => ({ results, totalCount }));
    renderFresh(<ArtifactsList orgId="org1" workspaceId="ws1" />);

    await deleteOnlyRowOfPageTwo("Item 13");

    expect(await screen.findByText("Item 1")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument(),
    );
  });

  it("returns the user list to one page with a fresh count", async () => {
    rows = users;
    serve((page, total) => ({ users: page, total }));
    renderFresh(<UsersList />);

    await deleteOnlyRowOfPageTwo("Item 26");

    expect(await screen.findByText("Item 1")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("navigation")).not.toBeInTheDocument(),
    );
  });
});
