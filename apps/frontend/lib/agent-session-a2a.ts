export const A2A_CLIENT_FALLBACK = "A2A client";

export function a2aClientOf(session: {
  a2aClientName?: string | null;
}): string | null {
  return session.a2aClientName === undefined
    ? null
    : (session.a2aClientName ?? A2A_CLIENT_FALLBACK);
}
