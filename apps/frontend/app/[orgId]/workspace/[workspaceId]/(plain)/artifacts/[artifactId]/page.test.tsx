import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/artifact-viewer", () => ({
  ArtifactViewer: (props: Record<string, unknown>) => (
    <div data-testid="artifact-viewer" data-props={JSON.stringify(props)} />
  ),
}));

import ArtifactPage from "./page";

describe("ArtifactPage", () => {
  it("asks the viewer for the source Chat button", async () => {
    const element = await ArtifactPage({
      params: Promise.resolve({
        orgId: "org1",
        workspaceId: "ws1",
        artifactId: "a1",
      }),
    });
    render(element);

    const props: unknown = JSON.parse(
      screen.getByTestId("artifact-viewer").getAttribute("data-props") ?? "{}",
    );
    expect(props).toMatchObject({
      orgId: "org1",
      workspaceId: "ws1",
      artifactId: "a1",
      showSourceChat: true,
    });
  });
});
