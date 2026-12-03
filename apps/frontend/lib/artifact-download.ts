import { toast } from "sonner";
import type { Artifact, ArtifactRead } from "@platypus/schemas";
import { artifactFileExtension, artifactFileName } from "@/lib/artifact-file";
import { errorMessage, type Serialized } from "@/lib/api-write";

const TYPE_MEDIA: Record<Artifact["type"], string> = {
  markdown: "text/markdown",
  code: "text/plain",
  mermaid: "text/plain",
  html: "text/html",
  svg: "image/svg+xml",
};

// why: no download route; the browser builds the file from content it has
export function downloadArtifactContent(
  artifact: Pick<Artifact, "title" | "type" | "language">,
  content: string,
): void {
  const blob = new Blob([content], { type: TYPE_MEDIA[artifact.type] });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = artifactFileName(
      artifact.title,
      artifact.type,
      artifact.language,
    );
    link.rel = "noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch {
    toast.error(
      `Could not download this .${artifactFileExtension(
        artifact.type,
        artifact.language,
      )} file`,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

// why: one flow for reading or reusing an Artifact, downloading it, and reporting failures
export async function downloadArtifact(
  read: Serialized<ArtifactRead> | Promise<Serialized<ArtifactRead>>,
): Promise<void> {
  try {
    const result = await read;
    downloadArtifactContent(result.artifact, result.version.content);
  } catch (error) {
    const info =
      error && typeof error === "object" && "info" in error
        ? error.info
        : undefined;
    toast.error(errorMessage(info) ?? "Could not download this Artifact");
  }
}
