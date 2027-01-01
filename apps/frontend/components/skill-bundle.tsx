"use client";

import { useRef } from "react";
import {
  Download,
  FileArchive,
  FileUp,
  PencilLine,
  Box,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import type { Sandbox, Skill, SkillFile } from "@platypus/schemas";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { IconAction } from "@/components/icon-action";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldDescription } from "@/components/ui/field";
import { ListState } from "@/components/list-state";
import { useBackendUrl } from "@/components/auth-provider";
import {
  scopedUrl,
  writeAt,
  type Scope,
  type Serialized,
} from "@/lib/api-write";
import { SkillGithubUpdate } from "@/components/skill-github-update";
import { useScopedSWR } from "@/hooks/use-scoped-swr";
import { useSkillImportAllowed } from "@/hooks/use-skill-import-allowed";
import { useMutation } from "@/hooks/use-mutation";
import { optionalFetcher } from "@/lib/utils";

export function NeedsSandboxBadge({ skill }: { skill: Serialized<Skill> }) {
  if (!skill.needsSandbox) return null;

  return (
    <Badge
      variant="pill"
      title="This skill has scripts or binary files that only an agent with a Sandbox can use"
    >
      <Box />
      Needs Sandbox
    </Badge>
  );
}

export function ModifiedBadge({ skill }: { skill: Serialized<Skill> }) {
  if (!skill.modified) return null;

  return (
    <Badge
      variant="pill"
      title="This skill has been edited since it was installed from GitHub. Updating it overwrites those edits."
    >
      <PencilLine />
      Modified
    </Badge>
  );
}

export function githubTreeUrl(
  source: string,
  commitSha: string,
  skillPath: string,
) {
  return `https://github.com/${source}/tree/${commitSha}${skillPath ? `/${skillPath}` : ""}`;
}

function useZipUpload<TResult>(
  method: "POST" | "PUT",
  onSuccess: (result: Serialized<TResult>) => void,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { run: upload, pending: uploading } = useMutation(
    async (url: string, file: File) => {
      const outcome = await writeAt<TResult, Blob>(url, {
        method,
        data: file,
      });
      if (outcome.outcome === "success") onSuccess(outcome.data);
      else toast.error(outcome.message);
    },
  );

  const input = (url: string) => (
    <input
      ref={inputRef}
      type="file"
      accept=".zip,application/zip"
      className="hidden"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        void upload(url, file);
      }}
    />
  );

  return { input, pick: () => inputRef.current?.click(), uploading };
}

export function SkillImportButton({
  scope,
  onImported,
}: {
  scope: Scope;
  onImported: (skill: Serialized<Skill>) => void;
}) {
  const backendUrl = useBackendUrl();
  const upload = useZipUpload<Serialized<Skill>>("POST", (skill) => {
    toast.success(`Imported skill ${skill.name}`);
    onImported(skill);
  });

  return (
    <>
      {upload.input(scopedUrl(backendUrl, "skills/import", scope))}
      <Button
        variant="outline"
        onClick={upload.pick}
        disabled={upload.uploading}
      >
        <FileUp /> {upload.uploading ? "Importing..." : "Import zip"}
      </Button>
    </>
  );
}

export function formatSize(bytes: number) {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatValue(value: unknown) {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function SkillBundleCard({
  scope,
  skill,
  onReplaced,
  readOnly = false,
}: {
  scope: Scope;
  skill: Serialized<Skill>;
  onReplaced: (skill: Serialized<Skill>) => void;
  readOnly?: boolean;
}) {
  const backendUrl = useBackendUrl();
  const skillUrl = scopedUrl(backendUrl, `skills/${skill.id}`, scope);
  const upload = useZipUpload<Serialized<Skill>>("PUT", (replaced) => {
    toast.success("Bundle replaced");
    onReplaced(replaced);
  });
  const files: SkillFile[] = skill.files ?? [];
  const frontmatter = Object.entries(skill.frontmatter ?? {});
  const { data: sandbox } = useScopedSWR<Sandbox | null>(
    "sandbox",
    scope.workspaceId ? scope : null,
    { fetcher: optionalFetcher },
  );
  const binariesSkipped =
    sandbox?.transfer.upload === false && files.some((file) => !file.isText);
  const importAllowed = useSkillImportAllowed(scope);
  const actions = (
    <>
      <Button variant="outline" asChild>
        <a href={`${skillUrl}/export`}>
          <FileArchive /> Export
        </a>
      </Button>
      {!readOnly && importAllowed && (
        <>
          {upload.input(`${skillUrl}/bundle`)}
          <Button
            type="button"
            variant="outline"
            onClick={upload.pick}
            disabled={upload.uploading}
          >
            <FileUp /> {upload.uploading ? "Replacing..." : "Replace bundle"}
          </Button>
        </>
      )}
    </>
  );

  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Bundle <NeedsSandboxBadge skill={skill} />
          <ModifiedBadge skill={skill} />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <FieldDescription>
          Files bundled with this Skill. Replacing the bundle overwrites the
          fields above, the frontmatter and every file with the zip&apos;s
          contents.
        </FieldDescription>

        {skill.sourceType === "github" && skill.source && skill.commitSha && (
          <p className="text-sm">
            Installed from{" "}
            <a
              href={githubTreeUrl(
                skill.source,
                skill.commitSha,
                skill.skillPath ?? "",
              )}
              target="_blank"
              rel="noreferrer"
              className="font-mono underline underline-offset-4"
            >
              {[skill.source, skill.skillPath].filter(Boolean).join("/")} @{" "}
              {skill.commitSha.slice(0, 7)}
            </a>
          </p>
        )}

        {binariesSkipped && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>
              Some files in this Skill can&apos;t be copied to this
              Workspace&apos;s Sandbox.
            </AlertDescription>
          </Alert>
        )}

        {files.length > 0 ? (
          <ul className="divide-y rounded-md border text-sm">
            {files.map((file) => (
              <li key={file.id} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono">
                  {file.path}
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatSize(file.size)}
                </span>
                <IconAction
                  label={`Download ${file.path}`}
                  tooltip="Download"
                  href={`${skillUrl}/files/${file.id}`}
                  plainAnchor
                >
                  <Download />
                </IconAction>
              </li>
            ))}
          </ul>
        ) : (
          <ListState variant="empty">No bundled files.</ListState>
        )}

        {frontmatter.length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">Frontmatter</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm">
              {frontmatter.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt className="font-mono text-muted-foreground">{key}</dt>
                  <dd className="min-w-0 break-words">{formatValue(value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {skill.sourceType === "github" && importAllowed && !readOnly ? (
          <SkillGithubUpdate
            skillUrl={skillUrl}
            skill={skill}
            onUpdated={onReplaced}
          >
            {actions}
          </SkillGithubUpdate>
        ) : (
          <div className="flex flex-wrap gap-2">{actions}</div>
        )}
      </CardContent>
    </Card>
  );
}
