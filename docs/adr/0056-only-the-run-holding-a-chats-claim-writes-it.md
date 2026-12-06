---
status: accepted
---

# Only the run holding a Chat's claim writes it

A Chat turn claims its Chat by setting it `running`, and a claim also succeeds
over a `running` Chat whose run heartbeat is stale; the recovery sweep marks
such a Chat `failed`. A stale heartbeat does not prove the run is dead: a
process paused or blocked past the stale window carries on afterwards. If its
writes named only the Chat, the old run would end a Chat another run now holds,
keep that run's claim looking live with its heartbeat, or flip a Chat recovery
had already reported failed back to `succeeded`.

So each claim stamps the Chat with a fresh claim token (`run_claim`), and every
write the run makes after the claim (heartbeat, progress flush, terminal write,
status-only fallback) is conditional on the Chat still carrying it. A claim over
a stale run replaces the token; the recovery sweep clears it in the statement
that sets `failed`. A write that finds another token, or none, changes nothing,
including the reply message written in the same transaction.

A run that finds it has lost the claim stops: it cancels itself through the run
registry, writes nothing further and reports no end, so no `onEnding`, no
`onEnded`, no titling and no Transcript summary. It logs once at warn level. A
database error is not a lost claim and keeps its existing handling. Its A2A Task
is settled as a crashed run's is.

## Considered Options

- **Fence on the turn id.** Rejected: a regenerate reuses its turn id, so two
  runs of one turn could not be told apart.
- **Cancel the old run by `NOTIFY` when it loses the claim.** Rejected: the run
  already knows from its own write; a `NOTIFY` on the Chat's run id would also
  reach the run that now holds it.
