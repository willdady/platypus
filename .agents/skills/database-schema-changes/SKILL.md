---
name: database-schema-changes
description: Platypus database schema changes with Drizzle — editing src/db/schema.ts, pushing to dev, generating the migration that ships, hand-written backfills dev never runs, migration-number collisions, regenerating the better-auth schema. Load before touching apps/backend/src/db or apps/backend/drizzle.
---

# Database Schema Changes

## Steps

1. Edit the backend's Drizzle schema module.
2. `pnpm drizzle-kit-push` applies it to your own dev database (see below), never the user's unless they ask. The push talks to a live Postgres.
3. `pnpm drizzle-kit-generate` writes the migration that ships.

Done when a second `pnpm drizzle-kit-generate` reports no schema changes and the new `.sql`, snapshot and journal entry are committed.

## Your own database

With the Postgres container running, create a database for your checkout:

```bash
docker exec platypus-postgres createdb -U postgres <your-db>
docker exec platypus-postgres psql -U postgres -d <your-db> -c "CREATE EXTENSION vector"
```

Then set `DATABASE_URL` to it in your checkout's `apps/backend/.env`.

## Data changes

Generate writes DDL only. A backfill or any re-shaping of existing rows is yours to write into the generated migration by hand.

Only rows that exist in production need one. Features often land as a stack of PRs before release: if the feature whose rows you would fix has no release tag yet (`git tag --contains <its first commit>`), there are none, so ship DDL only.

Dev never runs it: push applies DDL and skips migration files, so a hand-written backfill is invisible until production. Run the file against your own database in the dev container (`apps/backend/scripts/start_postgres.sh` names it and its credentials):

```bash
docker exec -i platypus-postgres psql -U postgres -d <your-db> \
  -v ON_ERROR_STOP=1 -1 < apps/backend/drizzle/<tag>.sql
```

The PR body states that the migration carries a data step push skips, so every reviewer applies it to their own database.

## Migration number collisions

Main gained a migration with your number since you generated. Regenerate rather than hand-renumbering: take main's migrations, discard your generated `.sql`, snapshot and journal entry, and run step 3 again. Copy any hand-written data SQL into the new file, and update tests that name the migration tag.

When both migrations are unreleased and you are integrating the branches yourself, combine them into one rather than stacking two:

- one `.sql` holding both changes, statements separated by `--> statement-breakpoint`, named for both;
- the snapshot from whichever side has DDL (data-only migrations change none);
- one journal entry carrying the combined tag.

## Auth tables

better-auth owns its generated auth schema. When you change the auth configuration, regenerate it, then continue from step 2. The CLI is versioned apart from `better-auth`; pin its latest release:

```bash
pnpm --dir apps/backend dlx @better-auth/cli@1.4.21 generate \
  --config ./src/auth.ts --output ./src/db/auth-schema.ts --yes
```

The CLI rewrites the whole file and can revert unrelated defaults (seen with `role` and `updatedAt`). Diff the result and keep only the lines your change needs.
