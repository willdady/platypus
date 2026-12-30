# Contributing to Platypus

Thank you for your interest in contributing to Platypus! This document provides guidelines and instructions for contributing.

## Code of Conduct

Please be respectful and constructive in all interactions. We are committed to providing a welcoming and inclusive experience for everyone.

## Getting Started

Looking for something to work on? Browse our [good first issues](https://github.com/willdady/platypus/contribute) — scoped, newcomer-friendly tasks that are a great starting point.

### Picking an issue

Issues labelled `ready-for-agent` or `ready-for-human` have an agreed approach — go ahead and start. `ready-for-agent` issues are specified closely enough for an AI agent to implement unattended; `ready-for-human` issues need someone to make judgement calls along the way. Issues labelled `deferred` have been looked at but aren't scheduled, so please don't open a pull request for them. Issues labelled `needs-triage` haven't been decided yet. Some describe a real bug but leave the fix open; drop a comment before you start and we'll help you work out the direction.

A `ready-for-agent` issue carries an agent brief, written so that one pull request can deliver all of it. Implement every acceptance criterion in a single pull request. We close pull requests that deliver only part of a brief (for example, "Part of #123", with the rest left for later PRs) without reviewing them. If you think a brief is too big for one pull request, or one of its criteria is wrong, comment on the issue before you start.

1. **Fork the repository** and clone your fork locally.
2. **Set up your development environment** by following [Local Development](#local-development) below.
3. **Create a branch** from `main` for your changes (see [Branch Naming](#branch-naming) below).

> Running a Platypus instance (rather than developing it)? See the [Self-Hosting docs](https://docs.platypus.chat/self-hosting) instead.

## Local Development

This is the from-source workflow for contributors. (To simply run Platypus, use the [Docker quick start](README.md#-quick-start-docker).)

### Prerequisites

- **Docker** (for the local Postgres database with [pgvector](https://github.com/pgvector/pgvector))
- **Node.js v26+**
- **pnpm**
- An AI Provider API Key (e.g., OpenRouter, OpenAI)

### Setup

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Configure environment** — create `.env` files for both apps:

   ```bash
   cp apps/frontend/.example.env apps/frontend/.env
   cp apps/backend/.example.env apps/backend/.env
   ```

   In `apps/backend/.env`, set at least:
   - `BETTER_AUTH_SECRET` — a secure random string (minimum 32 characters).
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` — credentials for the initial admin user.

   See the comments in each `.example.env` and the [configuration reference](https://docs.platypus.chat/reference) for all options.

3. **Start the development server** (frontend, backend, and a local Postgres container):

   ```bash
   pnpm dev
   ```

4. **Initialize the database** (with `pnpm dev` running):

   ```bash
   pnpm drizzle-kit-push
   ```

5. **Sign in** at `http://localhost:3001` using the admin credentials from your `.env`.

6. **Optionally, run the end-to-end smoke test** (with `pnpm dev` running). It signs in, opens a session, sends a message to a stub model and waits for the streamed reply, in a throwaway Organization it deletes afterwards. Install Chromium once with `pnpm exec playwright install chromium`; set `FRONTEND_URL` / `BACKEND_URL` if you don't use `localhost`.

   ```bash
   pnpm smoke
   ```

### Accessing from other devices on your network

The dev setup is `localhost`-only by default. Session cookies are scoped to the host they were set on, so to reach Platypus from a phone or another machine you must use the **same** host (your LAN IP) consistently for both apps — mixing `localhost` and the IP in one browser silently breaks sign-in.

In `apps/frontend/.env` (replace `192.168.1.10` with your machine's LAN IP):

```env
BACKEND_URL=http://192.168.1.10:4001
INTERNAL_BACKEND_URL=http://localhost:4001
ALLOWED_DEV_ORIGINS=192.168.1.10
```

In `apps/backend/.env`:

```env
ALLOWED_ORIGINS=http://localhost:3001,http://192.168.1.10:3001
```

Then access the app via `http://192.168.1.10:3001` on every device, including your desktop.

## Branch Naming

All branches must use one of the following prefixes:

- `feature/` — New features or functionality
- `fix/` — Bug fixes
- `chore/` — Maintenance tasks (dependencies, formatting, etc.)

**Examples:**

```
feature/user-authentication
fix/memory-leak-in-session
chore/update-dependencies
```

## Commit Messages

This project follows [Conventional Commits](https://www.conventionalcommits.org/). Only the following commit types are allowed:

- `feat` — New features or functionality
- `fix` — Bug fixes
- `chore` — Maintenance tasks

**Format:** `<type>[optional scope]: <description>`

**Write commit messages in English.** The subject and body must both be in
English, so that every reviewer and maintainer can read the history without
translation.

**Examples:**

```
feat: add user authentication
feat(backend): implement JWT token refresh
fix: resolve memory leak in session component
fix(frontend): correct workspace navigation
chore: update dependencies
chore(tests): add missing test coverage
```

## Submitting a Pull Request

> **Fixing a security vulnerability? Do not open a pull request.** Report it
> privately first — see [Reporting Issues](#reporting-issues) and
> [SECURITY.md](SECURITY.md). A branch name and a commit message disclose a
> vulnerability as surely as an issue does. We can share a private fork with you
> so the fix still lands as your work.

1. Ensure your code passes all tests (`pnpm test`) and is formatted (`pnpm format`; CI runs `pnpm format:check`).
   `pnpm test` needs no database. The tests that need a real Postgres run separately —
   `pnpm --filter @platypus/backend test:pg` — against a server it may create a scratch
   database on (the local dev container counts), and CI supplies one.
2. Write clear, descriptive commit messages in English, following the conventions above.
3. Update the docs in `apps/docs/content` in the same PR, not a follow-up one.
   If you changed an `.example.env`, a user-facing limit or enum in
   `packages/schemas`, anything under `apps/backend/src/plugins`, or a visible
   label or field in the frontend, a page needs editing. `pnpm test` fails when
   the reference tables, webhook events, core plugin names, field limits, or
   internal links no longer match the code.
4. Open a pull request against the `main` branch.
5. **Title the pull request as a Conventional Commit**, using the same types as above —
   for example `feat: add user authentication`. Pull requests are squash-merged and the
   title becomes the commit message on `main`, so it is the title, not your individual
   commit messages, that ends up in the history and in the release changelog. A title
   without a `feat`/`fix`/`chore` prefix means your change is missing from the changelog
   and from the version bump.
6. Provide a clear description of the changes and the motivation behind them.
7. Link any related issues in your PR description.

## Project Structure

Platypus is a monorepo managed by [Turborepo](https://turbo.build/) with the following packages:

| Package                   | Description                                      |
| ------------------------- | ------------------------------------------------ |
| `apps/frontend`           | Next.js web application                          |
| `apps/backend`            | Hono.js REST API server                          |
| `apps/docs`               | Documentation site (docs.platypus.chat)          |
| `apps/website`            | Marketing site (platypus.chat)                   |
| `packages/schemas`        | Shared Zod schemas for end-to-end type safety    |
| `packages/plugin-sdk`     | Published plugin contract                        |
| `packages/example-plugin` | Reference implementation for the plugin contract |

## Reporting Issues

If you find a bug or have a feature request, please [open an issue](https://github.com/willdady/platypus/issues) with a clear description and, if applicable, steps to reproduce.

**Security vulnerabilities are the exception — do not open an issue or a pull request.** [Report it privately](https://github.com/willdady/platypus/security/advisories/new) instead. Until a release exists, a public report tells every deployment that has not upgraded exactly where the hole is, and offers them nothing to upgrade to. See [SECURITY.md](SECURITY.md) for what to include and what happens next.

## License

By contributing to Platypus, you agree that your contributions will be licensed under the [MIT License](LICENSE).
