---
name: pre-release-check
description: The final gate before a release is cut — go green, reconcile the release PR against what actually landed, sweep what CI can't see, check the roadmap and ADR statuses, optionally deep-review, then return a ship-or-hold verdict.
disable-model-invocation: true
---

# Pre-release check

**The last check before a release; nothing downstream catches what you miss.**

release-please keeps a PR `chore(main): release <version>` open against `main`. Merging it tags, publishes images and cuts the GitHub release, with no undo. The changelog and bump come **only** from Conventional Commit subjects on `main`; a wrong subject can't be rewritten (no force-push), only corrected by a follow-up commit.

You end on **ship** or **hold**. A hedge is a hold, and so is a skipped step: run them all.

## Step 1 — Go green

Be on `main`, synced with `origin/main`, tree clean:

```bash
git fetch --tags && git fetch origin main
git status --short && git log --oneline origin/main..HEAD
```

CI already ran lint, typecheck and tests on the tip; don't re-run them, but read the result:

```bash
git rev-parse origin/main
gh run list --branch main --workflow ci.yml --limit 1 \
  --json headSha,status,conclusion,url --jq '.[0]'
```

`headSha` must equal `origin/main` and the conclusion must be `success`. Each of these is a hold:

- **Newest run is for an older commit.** The tip is unverified, likely a push that bypassed a PR (how a private-advisory security fix lands). Wait for or trigger its run.
- **No run, or still running.** Absent is not passing.
- **A failing run.** Stop.

The release PR's own green check proves nothing: CI skips `release-please--` branches.

Then run what CI doesn't, from the repo root:

```bash
pnpm build
```

The **image build** isn't covered either: `build-and-push.yml` runs only after the release exists, and its `pnpm install` sees only what each Dockerfile copies in. That's how 3.19.0's build failed: the root `package.json` required a `patches/` directory the frontend image never copied. If the range touches root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`, `patches/` or a `Dockerfile`, build the install stages (a minute or two each):

```bash
docker build --target deps -f apps/frontend/Dockerfile .
docker build --target prod-deps -f apps/backend/Dockerfile .
```

Report the CI run and each local check as pass or fail, with failing output. **Green = CI success on this exact commit plus every local check passing on an unmodified tree.** Anything red is a hold: say so and stop.

## Step 2 — Reconcile the release

The range is the previous release tag to `origin/main`:

```bash
git tag --sort=-v:refname | head -1        # previous release
gh release view <prev-tag>                 # what it told self-hosters
gh pr list --state open --head release-please--branches--main--components--platypus --json number,title,body
git log <prev-tag>..origin/main --oneline
git diff <prev-tag>..origin/main --stat
```

Read the previous release notes first: they carry breaking-change commentary (migration steps, deprecations naming their removal release, caveats self-hosters acted on), which this range can complete, contradict or strand. Then the release PR's changelog, then the range, opening every file the stat flags as substantial. **Never reconcile from subjects alone**; the subject is under suspicion.

Account for every commit: in the changelog, or named with what it changed. Hunt for subjects that aren't `feat`/`fix`/`chore`; release-please can't see them.

Report:

- Commits missing from the changelog, with what each changed.
- Whether the bump matches the largest change. A `feat` with a patch bump is a **hold**.
- Breaking changes: removed or renamed env var, changed default, API or schema shift. Breaking work in a non-major is a **hold**.
- The next major's milestone (`v<N>.0.0`, e.g. `gh issue list --milestone v4.0.0 --state all`), one issue per planned break, each deprecated during the current major.
  - **Major release:** list every open issue; holding versus moving it to the next milestone is the user's call.
  - **Otherwise:** a milestone issue closed in the range is a break shipping early, a **hold**.
  - A deprecation introduced in the range with no removal issue on the milestone: name it.
- Previous-notes commentary this range settles, contradicts or strands: a deprecation it removes, a migration step it invalidates, a "lands next release" it delivers or skips.
- User-facing changes the changelog lists but doesn't convey.

A mismatched bump's remedy is the user's call: surface it and stop.

## Step 3 — Sweep what CI can't see

Each of these holds the release without turning anything red:

- **Docs.** Apply the `CLAUDE.md` § Documentation table to the range's paths; a mapped path changed with no `apps/docs/content` edit ships a docs lie. For UI labels, ask the user to run `/docs-audit`.
- **Plugin SDK version.** If the range touches `packages/plugin-sdk`, its `package.json` version must already be bumped by hand. `publish-sdk.yml` publishes only a version not yet on npm, so an unbumped SDK never reaches consumers.

## Step 4 — Check the roadmap

`ROADMAP.md` groups work as **Now**, **Shipped**, **Later / Exploring** and **Non-goals**, and promises a returning reader is never told something is unbuilt when it's in production. Against the range:

- Does it complete a **Now** item, which moves to **Shipped** with the version (`### Item — 2.11.0`)?
- Does it deliver part of a **Later / Exploring** item, or settle a design called unsettled there?
- Does it contradict a **Non-goal**, or make a **Vision** claim newly true or false?
- Does any "Contributions welcome" note point at work now done?

## Step 5 — Check ADR statuses

Each ADR's `status` claims where its decision stands against the code; a release is when that goes stale.

```bash
grep -H "^status:\|^implemented-by:" docs/adr/*.md
```

- **`accepted-pending-implementation`:** if its `implemented-by` number is in the range, or the code otherwise makes it true, the flip to `accepted` should have landed with that PR. Propose `status: accepted`, drop `implemented-by`, and remove the now-false "In the code today" admonition.
- **`accepted` but not implemented** in the range or `main`: the same lie reversed. Confirm against the code before proposing a downgrade.
- **Overturned decisions:** an accepted ADR the range changes needs `superseded-by-NNNN` or `deprecated`. An architectural change with no ADR recording it: the missing ADR is the finding.
- Amend per `docs/adr/README.md` § Amending an existing ADR; never rewrite accepted text.

Stale roadmap entries and ADR statuses are edits, not holds. If nothing shifted, say so. Otherwise propose each change as a concrete diff and leave the file unwritten until the user accepts.

## Step 6 — Offer the deep review

Ask whether the user wants a deep review of the range; recommend it, saying why, if Step 2 or 3 found anything. If yes, run the `code-review` skill with the previous release tag as its fixed point (it owns the criteria). Then work the findings with the user in severity order: propose each fix and let them decide whether it lands before or after the release.

## Step 7 — Return the verdict

- **SHIP**: Steps 1–3 all passed, the bump matches the range, and roadmap or ADR edits are agreed. Name the version and the PR number to merge.
- **HOLD**: every blocker, with the step that found it and what would clear it.

State it plainly. Don't soften a hold into observations or upgrade it because the blockers look small; overriding is the user's decision, and they can only make it if you called it.
