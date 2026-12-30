---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

Call the Skill tool with "tdd" where possible, at pre-agreed seams.

Run typechecking regularly, single test files regularly, and the full test suite once at the end.

Once done, commit your work to the current branch, staging each path by name. Scratch files go in `$TMPDIR`, never the repo.

Then call the Skill tool with "code-review", fixed point `$(git merge-base origin/<target> HEAD)`, where `<target>` is the branch this work will merge into: the open PR's base, else the integration branch you started from, else `main`. Commit its fixes as follow-up commits.
