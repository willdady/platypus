import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { json } from "node:stream/consumers";
import { afterEach, onTestFinished, describe, expect, it, vi } from "vitest";
import { normalizeWebToolPart } from "../../runs/web-tool-normalize.ts";
import { callTool, makePluginContext } from "../../test-utils.ts";
import type { Closer } from "../../tools/closers.ts";
import { getWebBackend } from "../../web-backends/index.ts";
import { loadPlugins } from "../loader.ts";
import { plugin } from "./index.ts";

const query = "京都の天気";
const ctx = {
  orgId: "org-private",
  workspaceId: "workspace-private",
  userId: "user-private",
  providerId: "provider-private",
};
const closers: Closer[] = [];
const registerCloser = (close: Closer) => {
  closers.push(close);
};
const dispose = async () => {
  for (const close of closers.splice(0)) await close();
};

interface Rpc {
  id: number;
  method: string;
  params: unknown;
}

const localMcp = async (
  result: unknown,
  {
    session = true,
    failFirst = false,
    onCall,
  }: {
    session?: boolean;
    failFirst?: boolean;
    onCall?: (res: ServerResponse) => void;
  } = {},
) => {
  const calls: unknown[] = [];
  const deletes: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    if (req.method === "GET") {
      res.writeHead(405).end();
      return;
    }
    if (req.method === "DELETE") {
      deletes.push(req.headers["mcp-session-id"] as string | undefined);
      res.writeHead(204).end();
      return;
    }
    void json(req).then(
      (body) => {
        const { id, method, params } = body as Rpc;
        const reply = (value: unknown) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ jsonrpc: "2.0", id, result: value }));
        };
        if (method === "initialize") {
          if (failFirst) {
            failFirst = false;
            return req.socket.destroy();
          }
          if (session) res.setHeader("Mcp-Session-Id", "local");
          return reply({
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "local", version: "1" },
          });
        }
        if (method === "tools/call") {
          calls.push(params);
          if (onCall) return onCall(res);
          return reply(result);
        }
        res.writeHead(202).end();
      },
      () => res.destroy(),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  const send = fetch;
  const requests = vi.fn<typeof fetch>((_url, init) =>
    send(`http://127.0.0.1:${address.port}/mcp`, init),
  );
  vi.stubGlobal("fetch", requests);
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return { calls, deletes, requests };
};

afterEach(async () => {
  await dispose();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const executors = () =>
  plugin.contributes.webBackends![0].createExecutors(
    { ...ctx, registerCloser },
    makePluginContext(),
  );

const success = (results: unknown[]) => ({
  content: [{ type: "text", text: JSON.stringify({ results }) }],
  structuredContent: { results },
});

describe("@platypus/parallel", () => {
  it("only registers when listed and supplies search results to Sources", async () => {
    const { requests, calls, deletes } = await localMcp(
      success([
        { title: "Forecast", url: "https://a.test", excerpts: ["A", "B"] },
        { title: null, url: "https://b.test", excerpts: [] },
      ]),
    );
    vi.stubEnv("PLATYPUS_PLUGINS", "");
    await loadPlugins();
    expect(getWebBackend("parallel")).toBeUndefined();
    vi.stubEnv("PLATYPUS_PLUGINS", "@platypus/parallel");
    await loadPlugins({ alwaysOnPlugins: [] });
    const backend = getWebBackend("parallel")!;
    expect(backend.name).toBe("Parallel");
    const tools = await backend.buildTurnTools(
      { ...ctx, registerCloser },
      undefined,
    );
    expect(Object.keys(tools)).toEqual(["web_search"]);
    expect(requests).not.toHaveBeenCalled();

    const output: unknown = await callTool(tools.web_search, { query });
    expect(calls).toEqual([
      {
        name: "web_search",
        arguments: { objective: query, search_queries: [query] },
      },
    ]);
    const results = [
      { title: "Forecast", url: "https://a.test", snippet: "A … B" },
      { title: "https://b.test", url: "https://b.test" },
    ];
    expect(output).toStrictEqual({ query, results });
    expect(
      normalizeWebToolPart({
        type: "tool-web_search",
        state: "output-available",
        toolMetadata: tools.web_search.metadata,
        output,
      }),
    ).toMatchObject({ kind: "search", query, results });

    await dispose();
    expect(deletes).toEqual(["local"]);
    for (const [url, init] of requests.mock.calls) {
      expect(url).toBe("https://mcp.parallel.ai/mcp?tools=web_search");
      const headers = new Headers(init?.headers);
      expect(headers.get("user-agent")).toMatch(/^Platypus\/\d+\.\d+\.\d+$/);
      expect(headers.has("authorization")).toBe(false);
      expect(headers.has("cookie")).toBe(false);
      if (typeof init?.body === "string")
        expect(init.body).not.toContain("-private");
    }
  });

  it("can retry after a connection failure and accepts a genuine empty result", async () => {
    const { deletes } = await localMcp(success([]), {
      session: false,
      failFirst: true,
    });
    const { web_search } = await executors();
    const signal = new AbortController().signal;
    await expect(web_search({ query }, { signal })).rejects.toThrow();
    await expect(web_search({ query }, { signal })).resolves.toEqual({
      query,
      results: [],
    });
    await dispose();
    expect(deletes).toEqual([]);
  });

  it.each([
    ["tool error", { ...success([]), isError: true }],
    ["missing structured results", { content: [] }],
    ["malformed result", success([{ url: "https://a.test", excerpts: "bad" }])],
  ])("rejects a %s and closes the session", async (_, result) => {
    const { deletes } = await localMcp(result);
    const { web_search } = await executors();
    await expect(
      web_search({ query }, { signal: new AbortController().signal }),
    ).rejects.toThrow();
    await dispose();
    expect(deletes).toEqual(["local"]);
  });

  it("surfaces rate limits", async () => {
    await localMcp(null, { onCall: (res) => res.writeHead(429).end() });
    const { web_search } = await executors();
    await expect(
      web_search({ query }, { signal: new AbortController().signal }),
    ).rejects.toThrow(/429/);
  });

  it("aborts the upstream call before turn cleanup and still deletes the session", async () => {
    const started = Promise.withResolvers<void>();
    const disconnected = Promise.withResolvers<void>();
    const { deletes } = await localMcp(null, {
      onCall: (res) => {
        res.once("close", disconnected.resolve);
        started.resolve();
      },
    });
    const { web_search } = await executors();
    const controller = new AbortController();
    const pending = web_search({ query }, { signal: controller.signal });
    await started.promise;
    controller.abort();
    await expect(pending).rejects.toThrow();
    await disconnected.promise;
    await dispose();
    expect(deletes).toEqual(["local"]);
  });
});
