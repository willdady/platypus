import { ValidationError } from "../errors.ts";

const SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/;

const MAX_KEY_LENGTH = 1024;

export function isValidStorageKey(key: string): boolean {
  if (!key || key.length > MAX_KEY_LENGTH) {
    return false;
  }

  return key
    .split("/")
    .every(
      (segment) =>
        segment !== "." && segment !== ".." && SEGMENT_PATTERN.test(segment),
    );
}

export function assertValidStorageKey(key: string): void {
  if (!isValidStorageKey(key)) {
    throw new ValidationError("Invalid file key");
  }
}

export function assertValidStoragePrefix(prefix: string): void {
  if (!prefix.endsWith("/") || !isValidStorageKey(prefix.slice(0, -1))) {
    throw new ValidationError("Invalid storage prefix");
  }
}

export interface OrganizationKeyScope {
  orgId: string;
}

export interface WorkspaceKeyScope extends OrganizationKeyScope {
  workspaceId: string;
}

export interface AgentSessionKeyScope extends WorkspaceKeyScope {
  agentSessionId: string;
}

export function organizationStorageKeyPrefix(
  scope: OrganizationKeyScope,
): string {
  return `${scope.orgId}/`;
}

export function workspaceStorageKeyPrefix(scope: WorkspaceKeyScope): string {
  return `${organizationStorageKeyPrefix(scope)}${scope.workspaceId}/`;
}

export function agentSessionStorageKeyPrefix(
  scope: AgentSessionKeyScope,
): string {
  return `${workspaceStorageKeyPrefix(scope)}${scope.agentSessionId}/`;
}

export interface SkillKeyScope extends OrganizationKeyScope {
  skillId: string;
}

export const SKILL_KEY_SEGMENT = "skills";

export function isSkillStorageKey(key: string): boolean {
  return key.split("/")[1]?.toLowerCase() === SKILL_KEY_SEGMENT;
}

export function skillStorageKeyPrefix(scope: SkillKeyScope): string {
  return `${organizationStorageKeyPrefix(scope)}${SKILL_KEY_SEGMENT}/${scope.skillId}/`;
}

export const AGENT_KEY_SEGMENT = "agents";

const AGENT_AVATAR_FILE_PREFIX = "avatar-";

export function agentAvatarStorageKey(agentId: string, suffix: string): string {
  return `${AGENT_KEY_SEGMENT}/${agentId}/${AGENT_AVATAR_FILE_PREFIX}${suffix}.webp`;
}

export function isAgentStorageKey(key: string): boolean {
  return key.split("/")[0] === AGENT_KEY_SEGMENT;
}

// why: only avatars live under `agents/`; anything else there is not served
export function agentIdOfAvatarKey(key: string): string | null {
  const [segment, agentId, file, ...rest] = key.split("/");
  if (
    segment !== AGENT_KEY_SEGMENT ||
    !agentId ||
    !file?.startsWith(AGENT_AVATAR_FILE_PREFIX) ||
    rest.length > 0
  ) {
    return null;
  }
  return agentId;
}

// why: `.model-v1` is a version, so a cap change waits for a new name, not a stale cache hit
const REDUCED_IMAGE_KEY_SUFFIX = ".model-v1";

// why: beside the original, so deleting the original's Session prefix deletes both
export function reducedImageStorageKey(key: string): string {
  const slash = key.lastIndexOf("/");
  const dot = key.lastIndexOf(".");
  const withoutExtension = dot > slash ? key.slice(0, dot) : key;
  const reduced = `${withoutExtension}${REDUCED_IMAGE_KEY_SUFFIX}`;
  assertValidStorageKey(reduced);
  return reduced;
}
