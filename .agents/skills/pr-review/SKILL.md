---
name: pr-review
description: "Review a GitHub PR by number: sets up the PR head, runs code-review against the issue plus prior maintainer reviews, ends on a verdict."
disable-model-invocation: true
---

Review PR `N` on `willdady/platypus`. This skill wraps the vendored `code-review` skill: it prepares the PR, hands `code-review` a spec and reviewer notes, then adds a verdict. Every scratch file goes in `$TMPDIR`.

## 1. Gather

```sh
gh pr view N --json title,body,author,headRefName,isCrossRepository,closingIssuesReferences,reviews,comments,statusCheckRollup
```

Note the CI state now. A fork's runs can sit at `action_required` until approved; record that as "CI not run", never as green.

## 2. Check out the PR head

```sh
git fetch origin main pull/N/head:refs/pr/N
git worktree add --detach "$TMPDIR/pr-N" refs/pr/N
pnpm -C "$TMPDIR/pr-N" install --frozen-lockfile --prefer-offline
```

The rest of the review runs inside this worktree, so `code-review`'s `HEAD` is the PR head. The sub-agents share it; they do not build their own.

## 3. Write the spec file

Write `$TMPDIR/pr-N-spec.md` with, in order:

1. Each linked issue, fetched per `docs/agents/issue-tracker.md`. No linked issue: the PR body is the spec.
2. The latest review or comment from `willdady` that requests changes, verbatim, headed "Maintainer review: overrides the issue where they conflict". A design the maintainer asked for is in scope.

## 4. Run code-review

Call the Skill tool with `code-review`, args: `fixed point origin/main; spec $TMPDIR/pr-N-spec.md (use this file, it already holds the issue)`.

When its step 4 builds the sub-agent prompts, add these lines to both:

- Diff and tests run in `$TMPDIR/pr-N`. Read-only: write nothing inside a checkout; scratch and probe tests go in `$TMPDIR/pr-N-probes/`, kept, with their paths in the report.
- Cite every rule as `file:line`.
- Fork branch names are exempt from the branch-prefix rule (`isCrossRepository` = true here: <value>).

Brief the sub-agents with the diff and spec only, never your own hypothesis about the change. Sub-agents notify on completion: wait for that, with no wakeups or monitors.

Before reporting a Spec "(c) looks wrong" finding as a bug, confirm it with a failing probe test, or label it "unconfirmed".

## 5. Verdict

After `code-review`'s two sections, end with one line: **Approve**, **Request changes**, or **Comment**, then the blockers (per axis) and the nits. Approve only when CI is green.

Say whether the requested changes are minor.

## 6. Post (only when the user asks)

Write the body to `$TMPDIR/pr-N-review.md`, then `gh pr review N --approve|--request-changes|--comment --body-file $TMPDIR/pr-N-review.md`. `gh` runs as `willdady`, so it cannot approve his own PRs; say so and leave approval to him.

Close the review with one question:

- **Approve**: approve (skip on the user's own PRs), squash-merge and remove the worktree? If there are nits, offer to fix them first.
- **Minor changes**: offer first to fix them yourself, push to the PR branch and merge, with "request changes" as the alternative.
- **A redesign or product decision**: offer only "request changes".

## 7. Clean up

`git worktree remove --force "$TMPDIR/pr-N"` once the user has the verdict, unless they want to keep testing.
