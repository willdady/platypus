"use client";

import { useSearchParams } from "next/navigation";
import { ArtifactViewer } from "@/components/artifact-viewer";
import { replaceSearchParam } from "@/lib/search-params";
import {
  ARTIFACT_TAB_PARAM,
  ARTIFACT_VERSION_PARAM,
  parseArtifactTab,
  parseArtifactVersion,
} from "@/lib/artifact-params";

export function ArtifactDetail({
  orgId,
  workspaceId,
  artifactId,
}: {
  orgId: string;
  workspaceId: string;
  artifactId: string;
}) {
  const searchParams = useSearchParams();
  const tab = parseArtifactTab(searchParams.get(ARTIFACT_TAB_PARAM));
  const version = parseArtifactVersion(
    searchParams.get(ARTIFACT_VERSION_PARAM),
  );

  return (
    <ArtifactViewer
      orgId={orgId}
      workspaceId={workspaceId}
      artifactId={artifactId}
      showSourceChat
      showCreator
      version={version}
      tab={tab}
      onTabChange={(next) => replaceSearchParam(ARTIFACT_TAB_PARAM, next)}
      onVersionChange={(next) =>
        replaceSearchParam(ARTIFACT_VERSION_PARAM, String(next))
      }
      className="min-h-0 flex-1 rounded-lg border"
    />
  );
}
