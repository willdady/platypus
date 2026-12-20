import type { Metadata } from "next";
import { ArtifactDetail } from "./artifact-detail";

export const metadata: Metadata = { title: "Artifact" };

async function ArtifactPage({
  params,
}: {
  params: Promise<{ orgId: string; workspaceId: string; artifactId: string }>;
}) {
  const { orgId, workspaceId, artifactId } = await params;

  return (
    <div className="flex h-full min-h-0 flex-col p-4">
      <ArtifactDetail
        orgId={orgId}
        workspaceId={workspaceId}
        artifactId={artifactId}
      />
    </div>
  );
}

export default ArtifactPage;
