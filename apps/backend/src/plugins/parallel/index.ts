import { createMCPClient } from "@ai-sdk/mcp";
import {
  PLUGIN_API_VERSION,
  type PlatypusPlugin,
  type WebBackendContribution,
} from "@platypuschat/plugin-sdk";
import { z } from "zod";
import pkg from "../../../../../package.json" with { type: "json" };

const searchResponse = z.object({
  results: z.array(
    z.object({
      url: z.httpUrl(),
      title: z.string().nullish(),
      excerpts: z.array(z.string()),
    }),
  ),
});

const parallelBackend: WebBackendContribution = {
  backend: "parallel",
  name: "Parallel",
  createExecutors: ({ registerCloser }) => ({
    web_search: async ({ query }, { signal }) => {
      const client = await createMCPClient({
        clientName: "Platypus",
        version: pkg.version,
        protocolVersionDiscovery: false,
        transport: {
          type: "http",
          url: "https://mcp.parallel.ai/mcp?tools=web_search",
          fetch: (input, init) => {
            // why: the SDK appends runtime details after merging transport headers
            const headers = new Headers(init?.headers);
            headers.set("User-Agent", `Platypus/${pkg.version}`);
            // why: cancel the handshake too, but let the SDK delete an issued session
            const requestSignal =
              init?.method === "DELETE"
                ? AbortSignal.timeout(5_000)
                : init?.signal
                  ? AbortSignal.any([init.signal, signal])
                  : signal;
            return fetch(input, { ...init, headers, signal: requestSignal });
          },
        },
      });
      registerCloser(() => client.close());

      const response = await client.callTool({
        name: "web_search",
        arguments: { objective: query, search_queries: [query] },
        options: { signal },
      });
      if (response.isError) {
        throw new Error("Parallel web_search failed");
      }
      const { results } = searchResponse.parse(response.structuredContent);
      return {
        query,
        results: results.map(({ title, url, excerpts }) => ({
          title: title?.trim() ? title : url,
          url,
          ...(excerpts.length ? { snippet: excerpts.join(" … ") } : {}),
        })),
      };
    },
  }),
};

export const plugin: PlatypusPlugin = {
  name: "@platypus/parallel",
  version: "0.1.0",
  apiVersion: PLUGIN_API_VERSION,
  contributes: { webBackends: [parallelBackend] },
};
