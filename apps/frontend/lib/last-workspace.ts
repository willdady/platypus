const KEY_PREFIX = "last-workspace:";

function keyFor(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function rememberWorkspace(userId: string, workspaceId: string): void {
  try {
    localStorage.setItem(keyFor(userId), workspaceId);
  } catch {
    // why: a storage failure must not block using the app
  }
}

export function rememberedWorkspace(userId: string): string | null {
  try {
    return localStorage.getItem(keyFor(userId));
  } catch {
    return null;
  }
}
