import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "@testing-library/react";

const auth = vi.hoisted(() => {
  const user: { id: string } | null = { id: "u1" };
  return { user, ownsWorkspace: true };
});

vi.mock("@/components/auth-provider", () => ({
  useAuth: () => auth,
}));

import { RememberWorkspace } from "./remember-workspace";

afterEach(() => {
  localStorage.clear();
  auth.user = { id: "u1" };
  auth.ownsWorkspace = true;
});

describe("RememberWorkspace", () => {
  it("remembers the Workspace for its owner", () => {
    render(<RememberWorkspace workspaceId="ws-1" />);

    expect(localStorage.getItem("last-workspace:u1")).toBe("ws-1");
  });

  it("does not remember a Workspace someone else owns", () => {
    localStorage.setItem("last-workspace:u1", "ws-own");
    auth.ownsWorkspace = false;

    render(<RememberWorkspace workspaceId="ws-other" />);

    expect(localStorage.getItem("last-workspace:u1")).toBe("ws-own");
  });

  it("writes under the signed-in User's key, keeping another User's remembered Workspace", () => {
    const { rerender } = render(<RememberWorkspace workspaceId="ws-1" />);

    auth.user = { id: "u2" };
    rerender(<RememberWorkspace workspaceId="ws-2" />);

    expect(localStorage.getItem("last-workspace:u1")).toBe("ws-1");
    expect(localStorage.getItem("last-workspace:u2")).toBe("ws-2");
  });
});
