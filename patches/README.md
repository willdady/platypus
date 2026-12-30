# Patches

Dependency patches applied by `pnpm install` (registered under
`patchedDependencies` in `pnpm-workspace.yaml`). Each entry says why the
patch exists and when to drop it.

## `drizzle-kit@0.31.11.patch`

**Fixes:** `pnpm drizzle-kit-push` asking "Do you want to truncate <table>?" on
every run, and silently dropping and re-adding `NULLS NOT DISTINCT` unique
constraints, against a database that already matches the schema.

**Cause:** drizzle-kit's Postgres push introspection reads constraint columns
from `information_schema.constraint_column_usage`, which has no column order,
so a multi-column `unique()` reads back in a different order than the schema
declares it and looks changed. The same code hardcodes
`nullsNotDistinct: false`. The patch orders columns by
`key_column_usage.ordinal_position` and reads `pg_index.indnullsnotdistinct`.

Only `push` is affected; `generate` and production migrations don't introspect.

**Upstream:** [drizzle-orm#5955](https://github.com/drizzle-team/drizzle-orm/issues/5955)
(truncate prompt), [#5879](https://github.com/drizzle-team/drizzle-orm/issues/5879)
(`NULLS NOT DISTINCT`), [#6193](https://github.com/drizzle-team/drizzle-orm/issues/6193)
(same bug for composite primary keys; maintainers say it's fixed in the v1
release candidate). No fixed `0.31.x` release exists.

**Drop when:** upgrading drizzle-kit (the patch is pinned to `0.31.11` and won't
apply to another version). After upgrading, run `pnpm drizzle-kit-push` twice
against an up-to-date database; the second run must print "No changes
detected". If it doesn't, re-create the patch for the new version.

## `streamdown@2.7.1.patch`

**Fixes:** scrolling over a Mermaid diagram zooming far too fast, especially
on a trackpad.

**Cause:** Streamdown's wheel handler adds or removes a fixed 10 points of zoom
per wheel event, ignoring how far the wheel moved, and a trackpad sends dozens
of events a second. It has no setting for this. The patch scales the zoom by
the distance scrolled: about 16% per mouse wheel notch (100 px), with a
stronger factor for a pinch, which browsers report as much smaller distances.

**Upstream:** not reported. `2.8.4` still uses the fixed step.

**Drop when:** a Streamdown release zooms by scroll distance. The patch is
pinned to `2.7.1` and won't apply to another version, so re-create it on
upgrade; "zooms a diagram by how far the wheel moves" in
`apps/frontend/components/ai-elements/message.test.tsx` fails without it.
