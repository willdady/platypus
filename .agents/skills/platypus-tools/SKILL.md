---
name: platypus-tools
description: Platypus tools and tool sets — writing a tool, contributing a tool set from a plugin, scoping tools to a workspace, sharing a tool across sets, Session icons, and custom tool UI. Always load this skill when the user mentions tools or tool sets.
---

# Platypus Tools

Two things make a tool reachable by an Agent: the **tool** itself, and the **contribution** that grants it. A tool nobody contributes is dead code.

## 1. Write the tool

An AI SDK `tool()`, in the backend's `tools` directory beside its siblings. Prefer enums over a tool per variant (one `convertTemperature` with `from`/`to` enums, not one tool per unit pair): widen a tool's parameters before you multiply tools, since every extra name is another choice the model can get wrong.

Return `{ error: "..." }` for a failure the model can recover from rather than throwing; the model reads the result. A tool calling a service that throws the backend's typed errors wraps the call in `asToolResult` (`tools/tool-result.ts`), which turns the domain errors into `{ error }` and rethrows the rest.

## 2. Contribute the tool set

**Tool sets are plugin contributions.** Add yours to `contributes.toolSets` of a `PlatypusPlugin`; `registerToolSet` is core-internal (its one caller is the Sandbox set, a Sandbox-backend extension point). Core plugins live under the backend's `plugins` directory, split by cohesion: pure utilities in one, the domain tool sets in another. `plugins/tools-basic` is the reference.

**Data access follows origin.** A core plugin may import backend internals. A third-party plugin uses only what `@platypuschat/plugin-sdk` hands it; when it needs a value core already has, add an optional field to the SDK context rather than reaching past it (ADR-0013).

- **id** is a _stable identifier_: Agents persist granted ids, so renaming a shipped id silently strips the set from every Agent holding it.
- **category** groups the set in the Agent form. Take an existing category unless the set genuinely sits outside all of them.
- **tool names** of a third-party plugin enter the turn as `<plugin name>__<tool>`, so anything keyed on a tool's name sees the namespaced one.

Done when the set appears in the Agent form under its category and its tools run in a Session.

### Adding a new plugin

A capability earns its own plugin when an Operator would plausibly want to **deny it in isolation**: that is why egress and infra are separate plugins while utilities share one. Cohesion, not subject matter, is the test.

Register it in `BUILTIN_PLUGINS` (the core allowlist), then decide its gating: `ALWAYS_ON_PLUGINS` only for essentials no Operator would deny; otherwise it waits behind the plugins env var.

## 3. Give it a Session icon

Unmapped tools fall back to a wrench. The resolver in the frontend's `ai-elements/tool.tsx` checks per-tool overrides (keep sparse), then tool name → set id (every tool needs one unless overridden), then set id → Lucide icon (match the workspace home page's icon for the same subject).

Done when every tool name your contribution exports resolves to something other than the wrench.

## Scoping tools to a workspace

Set `tools` to a factory instead of an object and it resolves per Turn against a `ToolSetContext`. Keep the factory in the tool's own file, returning `Record<string, Tool>`. Call `ctx.registerCloser(close)` unguarded for anything needing end-of-turn teardown.

## Sharing one tool across sets

Extract it into a standalone exported factory returning a single `Tool`, called by every set that offers it. Use the **same key name** in every set and wrap the tool in `shareTool(key, tool)`: a name already held by the same shared tool is skipped as a deliberate dedup. Without `shareTool` the later set's copy wins and a collision is logged; differing keys give the Agent the same tool twice under two names.

When two _different_ tools claim one name, the later claim wins and both owners are logged; check the logs before assuming a tool is missing.

## Custom Session UI

Tools render input and output as JSON by default. For a bespoke card, read [`CUSTOM-UI.md`](CUSTOM-UI.md): the renderer contract and the double-render trap.

## When a tool doesn't appear

Resolution is **strict at boot, forgiving at runtime**: a duplicate set id, or a core set declaring a name core reserves, throws on startup, but at turn time an unresolvable id, a failing or slow factory, or an unreachable MCP server costs only its own tools and logs a warning. A silently toolless Agent is a log question, not a UI question.

Work down the chain: is the set in a plugin's `contributes.toolSets`; is a new plugin in the loader map and either always-on or named in the env var; does the Agent hold the set's id; does the backend log a resolution warning for this turn.
