import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { toast } from "sonner";
import { downloadArtifact } from "./artifact-download";

describe("downloadArtifact", () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
  });

  it("shows the backend's error message when the read fails", async () => {
    await downloadArtifact(
      Promise.reject(
        Object.assign(new Error("read failed"), {
          info: { error: "Artifact storage is unavailable" },
        }),
      ),
    );

    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Artifact storage is unavailable",
    );
  });
});
