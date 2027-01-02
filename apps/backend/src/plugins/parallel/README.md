# @platypus/parallel

This bundled Web-search backend lets Agents search through
[Parallel's hosted Search MCP](https://docs.parallel.ai/integrations/mcp/quickstart).
It is off by default and supplies search only. It cannot open a page by URL.

## Enable it

1. Add `@platypus/parallel` to `PLATYPUS_PLUGINS` in the backend's `.env`.
   Keep any Plugins you already list. For example, if you use Web Fetch, set

   ```
   PLATYPUS_PLUGINS=@platypus/web-fetch,@platypus/parallel
   ```

2. Restart the backend. No API key or other configuration is required.
3. As an Org Admin, open a Provider's **Advanced settings**, set **Web search**
   to **Parallel** and save.
4. Turn on **Web search** for each Agent that should search. Results appear in
   **Sources** above the reply.

Parallel receives the model's search query, even when the model runs locally.
Search without a key is free and has lower rate limits. The User-Agent includes
the Platypus name and version so Parallel can measure aggregate usage. The
Plugin sends no Organization, Workspace, User or Session IDs.

To disable it, switch the Provider back to its previous setting, remove
`@platypus/parallel` from the list and restart the backend.

See [Configuration → Web search](https://docs.platypus.chat/self-hosting/configuration#web-search).
