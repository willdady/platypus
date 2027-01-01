## Project

Platypus builds and manages AI agents with tool support across model providers. Domain hierarchy: **Organization → Workspace → Session / Agent / MCP / Provider**.

- `packages/schemas` (`@platypus/schemas`): shared Zod schemas, all exported from `index.ts`. Each domain model has full / create / update variants.
- `apps/website/public/install.sh` is the one-line installer served at the permanent public URL `https://platypus.chat/install.sh`; the only copy.

## Working locally

- First run: copy `apps/frontend/.example.env` and `apps/backend/.example.env` to `.env` beside them.
- Default admin: `admin@example.com` / `admin123`.
- Postgres 18 is not supported (Drizzle ORM incompatibility).
- Run `pnpm typecheck` before pushing: ESLint does not catch type errors.
- Run the tests for what you changed before opening a PR: CI runs tests only on `main`, after the merge.
- For a `[orgId]`-style path, pass vitest a bracket-free substring filter.
- Use your own database and ports. Unless the user asks, never migrate, seed or write to their database, and never stop or restart a server you didn't start.
- Touch only what the ticket needs; leave other agents' areas and unrelated code alone, and keep shared-file edits small.

## Design principles

- **No new knobs by default.** Don't add an env var, setting or form field unless the ticket asks for it. Pick a default and state it in the PR. If two real users need different values, propose the setting to the user first.
- **Never hide a failure.** Don't turn a caught error into an empty list, zero, default or success. Surface it, naming what failed and what the reader can do.

## Testing

- Test a run's behaviour through the real `AgentRunner` and Postgres/PGlite, stubbing only the model. Stub the runner only when testing the code that calls it. Never use a fixture the server cannot send.
- Every behaviour fix needs a test that fails without it. If no test can reproduce the real bug, say so instead of adding a shallow one.

## UI changes

- Before reporting a visible UI change, check it in a real browser at phone and desktop widths (and both themes when asked), including layout mid-animation, on your own app and database. Fix the faults your change causes. Don't leave the user a check you could run.
- Never commit screenshots or stub servers. Screenshots may go in the PR body; local paths may not.

## Documentation

Docs live in `apps/docs/content` and ship **in the same PR as the code**, never as a follow-up.

Check the table below against the paths in your own diff. If they intersect, the docs edit is part of this change:

| You changed                                              | Update                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| any `.example.env`                                       | `reference/backend-configuration.mdx` / `frontend-configuration.mdx` |
| a user-facing `min`/`max`/`z.enum` in `packages/schemas` | the matching `building-with-platypus/*.mdx` page                     |
| `apps/backend/src/plugins/**`                            | `extending/index.mdx`, `self-hosting/configuration.mdx`              |
| a visible label, field, or nav item in `apps/frontend`   | the `building-with-platypus/*.mdx` page for that feature             |

Write for self-hosters and Workspace Owners: the task, not the implementation. Use the words they see in the UI and describe current behaviour, not history. House style is `apps/docs/VOICE.md`.

Search the docs, glossary and upgrade guide for text your change makes stale.

`docs-contract.test.ts` cannot see UI labels; for those, ask the user to run `/docs-audit` (user-invoked, so you cannot start it).

## Git

Commits and PR titles are [Conventional Commits](https://www.conventionalcommits.org/) with only `feat`, `fix` or `chore`, optional scope in parens. The PR title becomes the squash commit on `main`.

Branches are prefixed `feature/`, `fix/` or `chore/`. CI rejects any other (fork branches are exempt), and a PR's branch cannot be renamed, so name it right before opening the PR.

For a fix of a few lines, offer a direct push to the target branch as well as a PR.

## Agent Skills

- **Issue tracker** — GitHub issues on `willdady/platypus` via `gh`. See `docs/agents/issue-tracker.md`.
- **Triage labels** — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.
- **Domain docs** — `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
