import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";

const { viewerProps } = vi.hoisted(() => ({
  viewerProps: vi.fn(),
}));

vi.mock("@/components/artifact-viewer", () => ({
  ArtifactViewer: (props: Record<string, unknown>) => {
    viewerProps(props);
    return <div data-testid="artifact-viewer" />;
  },
}));

import ArtifactPage from "./page";

describe("ArtifactPage", () => {
  it("passes the detail view's settings to the viewer without a source Session button", async () => {
    const element = await ArtifactPage({
      params: Promise.resolve({
        orgId: "org1",
        workspaceId: "ws1",
        artifactId: "a1",
      }),
    });
    render(element);

    expect(viewerProps).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org1",
        workspaceId: "ws1",
        artifactId: "a1",
        showCreator: true,
      }),
    );
    expect(viewerProps.mock.calls[0][0]).not.toHaveProperty(
      "showSourceAgentSession",
    );
  });
});
