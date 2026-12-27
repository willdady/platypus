import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { serverBackendUrl } from "@/lib/env";
import { joinUrl } from "@/lib/utils";
import type { Serialized } from "@/lib/api-write";
import type { Seed, SessionSeed } from "@/lib/seed";

export const SERVER_READ_TIMEOUT_MS = 10_000;

export type ServerReadResult<T> =
  | { ok: true; body: Serialized<T> }
  | { ok: false; status: number | "unreachable" };

export function backendPath(
  strings: TemplateStringsArray,
  ...values: string[]
): string {
  return strings.reduce(
    (path, part, i) =>
      path + part + (i < values.length ? encodeURIComponent(values[i]) : ""),
    "",
  );
}

// why: cache() shares one read per request; the abort signal opts out of Next's fetch dedupe
export const serverRead = cache(async function serverRead<T>(
  path: string,
): Promise<ServerReadResult<T>> {
  const url = joinUrl(serverBackendUrl(), path);
  const cookie = (await headers()).get("cookie") || "";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_READ_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { cookie },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, body: (await response.json()) as Serialized<T> };
  } catch {
    return { ok: false, status: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
});

export async function readForLabel<T>(
  path: string,
): Promise<Serialized<T> | null> {
  const result = await serverRead<T>(path);
  return result.ok ? result.body : null;
}

// why: a server read on an in-app navigation holds it up; the browser reads those itself
async function isPageLoad(): Promise<boolean> {
  return ((await headers()).get("accept") ?? "").includes("text/html");
}

export async function readSeeds(paths: string[]): Promise<Seed[]> {
  if (!(await isPageLoad())) return [];
  const reads = await Promise.all(
    paths.map((path) => serverRead<unknown>(path)),
  );
  // why: a failed read is left out, so the browser makes it and shows any error
  return reads.flatMap((read, i) =>
    read.ok ? [{ path: paths[i], data: read.body }] : [],
  );
}

export async function readSessionSeed(): Promise<SessionSeed | undefined> {
  if (!(await isPageLoad())) return undefined;
  // why: disableRefresh, or the renewed cookie lands here and never in the browser
  const read = await serverRead<{
    user: SessionSeed["user"];
    session: SessionSeed["session"] & { token?: string };
  } | null>("/auth/get-session?disableRefresh=true");
  if (!read.ok || !read.body) return undefined;
  const { token: _token, ...session } = read.body.session;
  return { user: read.body.user, session } as unknown as SessionSeed;
}
