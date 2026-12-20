export const ARTIFACT_TAB_PARAM = "artifactTab";
export const ARTIFACT_VERSION_PARAM = "version";
export const ARTIFACT_TAB_VALUES = ["preview", "code"] as const;

export type ArtifactTab = (typeof ARTIFACT_TAB_VALUES)[number];

export function parseArtifactTab(
  value: string | null,
): ArtifactTab | undefined {
  return ARTIFACT_TAB_VALUES.find((tab) => tab === value);
}

export function parseArtifactVersion(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value)) return undefined;
  const version = Number(value);
  return Number.isSafeInteger(version) && version > 0 ? version : undefined;
}
