export type UpdateVerb = "PUT" | "PATCH";

// why: list only backend PATCH update routes; backend-verb-contract.node.test.ts fails if one is missing
export const PATCH_ONLY_ENTITIES: ReadonlySet<string> = new Set([
  "triggers",
  "webhooks",
  "a2a-endpoints",
  "artifacts",
  "members",
  "user-facts",
  "sessions",
]);

// why: kanban cards and comments live under boards/:id/…, so a top-level entry cannot name them
const NESTED_PATCH_ONLY =
  /\/cards(\/[^/]+)?$|\/comments(\/[^/]+)?$|\/inbox\/[^/]+$/;

export function entityUpdateVerb(entity: string): UpdateVerb {
  const path = entity.split("?", 1)[0];
  return PATCH_ONLY_ENTITIES.has(path.split("/", 1)[0]) ||
    NESTED_PATCH_ONLY.test(path)
    ? "PATCH"
    : "PUT";
}
