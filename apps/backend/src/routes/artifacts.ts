import { Hono } from "hono";
import {
  artifactCreateSchema,
  artifactListQuerySchema,
  artifactListSchema,
  artifactReadSchema,
  artifactSchema,
  artifactUpdateSchema,
  artifactVersionListSchema,
  artifactVersionQuerySchema,
} from "@platypus/schemas";
import { validate } from "../validate.ts";
import { db } from "../index.ts";
import { respond } from "../respond.ts";
import { requireAuth } from "../middleware/authentication.ts";
import {
  requireOrgAccess,
  requireWorkspaceAccess,
  requireWorkspaceOwner,
  workspaceScopeOf,
} from "../middleware/authorization.ts";
import { env } from "../env.ts";
import { storagePublicBaseUrl } from "../storage/file-reference.ts";
import {
  createUploadedArtifact,
  deleteArtifact,
  getArtifactWithVersion,
  listArtifacts,
  listArtifactVersions,
  renameArtifact,
} from "../services/artifact.ts";
import type { Variables } from "../server.ts";

const artifacts = new Hono<{ Variables: Variables }>();

const readers = [
  requireAuth,
  requireOrgAccess(),
  requireWorkspaceAccess,
] as const;
const owner = [...readers, requireWorkspaceOwner] as const;

function withoutSourceChat<T extends { sourceChatId: unknown }>(row: T) {
  const { sourceChatId: _sourceChatId, ...artifact } = row;
  return artifact;
}

function withViewerSettings(
  read: Awaited<ReturnType<typeof getArtifactWithVersion>>,
) {
  return {
    ...read,
    artifact: withoutSourceChat(read.artifact),
    scriptOrigins: env().ARTIFACT_SCRIPT_ORIGINS,
    storageBaseUrl: storagePublicBaseUrl(),
  };
}

artifacts.get(
  "/",
  ...readers,
  validate("query", artifactListQuerySchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const { limit, offset, search, type, sourceChatId } = c.req.valid("query");

    const listed = await listArtifacts(
      db,
      { workspaceId },
      { limit, offset, search, type, sourceChatId },
    );

    return respond(c, artifactListSchema, {
      results: listed.results.map(withoutSourceChat),
      totalCount: listed.totalCount,
    });
  },
);

artifacts.post(
  "/",
  ...owner,
  validate("json", artifactCreateSchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);

    const { artifact } = await createUploadedArtifact(
      db,
      { workspaceId },
      c.req.valid("json"),
    );

    return respond(c, artifactSchema, withoutSourceChat(artifact), 201);
  },
);

artifacts.get("/:artifactId/versions", ...readers, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);

  return respond(c, artifactVersionListSchema, {
    results: await listArtifactVersions(
      db,
      { workspaceId },
      c.req.param("artifactId"),
    ),
  });
});

artifacts.get(
  "/:artifactId",
  ...readers,
  validate("query", artifactVersionQuerySchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const { version } = c.req.valid("query");

    return respond(
      c,
      artifactReadSchema,
      withViewerSettings(
        await getArtifactWithVersion(
          db,
          { workspaceId },
          c.req.param("artifactId"),
          version,
        ),
      ),
    );
  },
);

artifacts.patch(
  "/:artifactId",
  ...owner,
  validate("json", artifactUpdateSchema),
  async (c) => {
    const { workspaceId } = workspaceScopeOf(c);
    const { title } = c.req.valid("json");

    return respond(
      c,
      artifactSchema,
      withoutSourceChat(
        await renameArtifact(
          db,
          { workspaceId },
          c.req.param("artifactId"),
          title,
        ),
      ),
    );
  },
);

artifacts.delete("/:artifactId", ...owner, async (c) => {
  const { workspaceId } = workspaceScopeOf(c);

  await deleteArtifact(db, { workspaceId }, c.req.param("artifactId"));

  return c.json({ message: "Artifact deleted" });
});

export { artifacts };
