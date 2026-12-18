export type UpdateVerb = "PUT" | "PATCH";

// why: list only backend PATCH update routes; the contract test fails if one is missing or the card/comment rules drift
export const PATCH_ONLY_ENTITIES = {
  chat: "PATCH",
  triggers: "PATCH",
  webhooks: "PATCH",
  "a2a-endpoints": "PATCH",
  artifacts: "PATCH",
  members: "PATCH",
} as const satisfies Record<string, UpdateVerb>;

export type PatchOnlyEntity = keyof typeof PATCH_ONLY_ENTITIES;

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
  return PATCH_ONLY_ENTITIES[topLevel as PatchOnlyEntity] ?? "PUT";
}
