import { afterEach, expect, it, vi } from "vitest";
import { jsonResponse } from "@/test/test-utils";
import { loadMissingNeeds } from "./attachment-needs";

function load() {
  return loadMissingNeeds(
    "http://test",
    { orgId: "org1", workspaceId: "ws1" },
    "agent",
    "a1",
  );
}

afterEach(() => vi.unstubAllGlobals());

it.each([null, {}, { results: "none" }])(
  "reports an answer it can't read instead of nothing missing: %j",
  async (body) => {
    vi.stubGlobal("fetch", () => Promise.resolve(jsonResponse(200, body)));

    expect((await load()).outcome).toBe("error");
  },
);

it("returns what is missing", async () => {
  vi.stubGlobal("fetch", () =>
    Promise.resolve(jsonResponse(200, { results: [] })),
  );

  expect(await load()).toEqual({ outcome: "success", needs: [] });
});
