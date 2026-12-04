# Architecture Decision Records

Each records one decision, why it was made, and what was rejected.

## When a decision is worth an ADR

All three must hold: it is **hard to reverse**, it would be **surprising without context** (a reader would otherwise "fix" it), and it was **a real trade-off** between genuine alternatives. Architectural shape, integration patterns, lock-in technology, scope boundaries and deliberate deviations from the obvious path usually qualify.

## Format

`NNNN-kebab-slug.md`, numbered one past the highest existing file. Frontmatter `status` from the vocabulary below, then a `# Title` and as little as records the decision and why: a single paragraph is fine. Add considered options or consequences only when they are not obvious.

## Status vocabulary

| Status                            | Means                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------- |
| `accepted`                        | Decided, **and the code matches**. The default, and where an ADR should end up.   |
| `accepted-pending-implementation` | Decided, but not built yet. The ADR describes a target, not the current codebase. |
| `superseded-by-NNNN`              | A later ADR replaced this decision.                                               |
| `deprecated`                      | No longer applies, and nothing replaced it.                                       |

`accepted-pending-implementation` exists because an ADR and its change often land in separate PRs. Without it, a reader goes looking for code that does not exist and assumes the ADR is stale. An ADR in that state also carries a short admonition immediately under the title saying what the code does **today**, so nobody has to diff the ADR against the repo.

**Flipping it to `accepted` is part of the implementing PR**, alongside the code, so the implementing ticket carries it as an acceptance criterion. An ADR left pending after its change has shipped is worse than one that never had the status.

## Amending an existing ADR

Never rewrite an accepted ADR's history: a reader needs to see what was decided at the time. Append an `## Amended by ADR-NNNN` section to the older ADR stating which of its claims are narrowed or withdrawn, and let the newer ADR carry the reasoning. Same for a full supersede: the old ADR keeps its text and gains a pointer.
