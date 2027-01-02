import { describe, it, expect, afterEach, vi } from "vitest";
import { rememberWorkspace, rememberedWorkspace } from "./last-workspace";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("lastWorkspace", () => {
  it("remembers each User's last Workspace separately", () => {
    rememberWorkspace("u1", "ws-1");
    rememberWorkspace("u2", "ws-2");

    expect(rememberedWorkspace("u1")).toBe("ws-1");
    expect(rememberedWorkspace("u2")).toBe("ws-2");
    expect(localStorage.getItem("last-workspace:u1")).toBe("ws-1");
  });

  it("returns null when the User has no remembered Workspace", () => {
    expect(rememberedWorkspace("u1")).toBeNull();
  });

  it("ignores storage errors when reading and writing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(() => rememberWorkspace("u1", "ws-1")).not.toThrow();
    expect(rememberedWorkspace("u1")).toBeNull();
  });
});
