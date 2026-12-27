## Project

Platypus builds and manages AI agents with tool support across model providers. Domain hierarchy: **Organization → Workspace → Session / Agent / MCP / Provider**.

- `packages/schemas` (`@platypus/schemas`): shared Zod schemas, all exported from `index.ts`. Each domain model has full / create / update variants.
- `apps/website/public/install.sh` is the one-line installer served at the permanent public URL `https://platypus.chat/install.sh`; the only copy.

## Working locally

- First run: copy `apps/frontend/.example.env` and `apps/backend/.example.env` to `.env` beside them.
- Default admin: `admin@example.com` / `admin123`.
- Postgres 18 is not supported (Drizzle ORM incompatibility).
- Run `pnpm typecheck` before pushing: ESLint does not catch type errors.
- For a `[orgId]`-style path, pass vitest a bracket-free substring filter.
- Check UI changes in a browser before reporting them, including layout mid-animation. Don't leave the user a check you could run.

## Documentation

Docs live in `apps/docs/content` and ship **in the same PR as the code**, never as a follow-up.

Check the table below against the paths in your own diff. If they intersect, the docs edit is part of this change:

| You changed                                              | Update                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------- |
| any `.example.env`                                       | `reference/backend-configuration.mdx` / `frontend-configuration.mdx` |
| a user-facing `min`/`max`/`z.enum` in `packages/schemas` | the matching `building-with-platypus/*.mdx` page                     |
| `apps/backend/src/plugins/**`                            | `extending/index.mdx`, `self-hosting/configuration.mdx`              |
| a visible label, field, or nav item in `apps/frontend`   | the `building-with-platypus/*.mdx` page for that feature             |

Write for self-hosters and Workspace Owners: the task, not the implementation. House style is `apps/docs/VOICE.md`.

`docs-contract.test.ts` cannot see UI labels; for those, ask the user to run `/docs-audit` (user-invoked, so you cannot start it).

## Git

Commits and PR titles are [Conventional Commits](https://www.conventionalcommits.org/) with only `feat`, `fix` or `chore`, optional scope in parens. The PR title becomes the squash commit on `main`.

Branches are prefixed `feature/`, `fix/` or `chore/`. CI rejects any other (fork branches are exempt), and a PR's branch cannot be renamed, so name it right before opening the PR.

For a fix of a few lines, offer a direct push to the target branch as well as a PR.

## Agent Skills

- **Issue tracker** — GitHub issues on `willdady/platypus` via `gh`. See `docs/agents/issue-tracker.md`.
- **Triage labels** — `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.
- **Domain docs** — `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
