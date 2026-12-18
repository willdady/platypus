export type UpdateVerb = "PUT" | "PATCH";

export const ENTITY_UPDATE_VERB = {
  chat: "PATCH",
  triggers: "PATCH",
  webhooks: "PATCH",
  "a2a-endpoints": "PATCH",
  artifacts: "PATCH",
  members: "PATCH",
  agents: "PUT",
  workspaces: "PUT",
  organizations: "PUT",
  providers: "PUT",
  mcps: "PUT",
  skills: "PUT",
  blueprints: "PUT",
  boards: "PUT",
  sandbox: "PUT",
  contexts: "PUT",
} as const satisfies Record<string, UpdateVerb>;

export type PatchOnlyEntity = {
  [K in keyof typeof ENTITY_UPDATE_VERB]: (typeof ENTITY_UPDATE_VERB)[K] extends "PATCH"
    ? K
    : never;
}[keyof typeof ENTITY_UPDATE_VERB];

export function entityUpdateVerb(entity: string): UpdateVerb {
  const path = entity.split("?", 1)[0];
  if (
    path.endsWith("/cards") ||
    /\/cards\/[^/]+$/.test(path) ||
    path.includes("/comments")
  ) {
    return "PATCH";
  }
  const topLevel = path.split("/", 1)[0];
  return ENTITY_UPDATE_VERB[topLevel as keyof typeof ENTITY_UPDATE_VERB] ?? "PUT";
}

export function verbMatchesEntity(entity: string, verb: UpdateVerb): boolean {
  return entityUpdateVerb(entity) === verb;
}
