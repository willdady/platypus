---
status: accepted-pending-implementation
implemented-by: "#2460"
---

# Follow-up work runs only after the outermost commit

> **Not built yet.** Today `afterCommit` runs after commit only inside
> `transactionWithExecutor`. Inside a nested `withExecutor` it runs before the
> outer commit, and inside a plain `db.transaction` it runs at once. #2460
> implements this decision.

Webhook deliveries, A2A pushes and event Trigger firings are written to the
outbox in the transaction that causes them, then attempted straight after
commit. An attempt that starts before the commit cannot see its row, gives up,
and leaves the delivery to the scheduler's sweep. Pruning a Trigger's old runs
has the same rule: done early, it can delete history for an end that then rolls
back.

So one module owns a transaction that carries follow-up work:

- Work queued in the transaction runs once the outermost transaction commits.
  Code called with an existing transaction joins it and never flushes it.
- A rollback discards the queued work. Rolling back a savepoint discards only
  what was queued inside it.
- Follow-up work cannot fail the caller. The transaction has already committed,
  so an error is logged, never thrown, and does not stop the remaining work.
- The transaction is its own type and is passed explicitly. Functions that queue
  follow-up work require it, so calling one inside a plain `db.transaction` is a
  type error.

Ambient context for who caused an event (ADR-0022) is unchanged: it describes a
run, not a transaction. An A2A Task's end is still recorded in its run's
terminal transaction (ADR-0034).

## Considered Options

- **Keep the transaction ambient.** Rejected: code inside a plain
  `db.transaction` finds no ambient transaction and silently writes outside its
  own, and the type checker cannot see it.
- **Throw at runtime when there is no such transaction.** Rejected: a missed
  path would roll back a run's terminal write, which is worse than a late
  delivery.
- **Skip the immediate attempt and rely on the sweep.** Rejected: it hides the
  mistake and delays delivery.
- **Correct only the call sites that get it wrong.** Rejected: the sweep that
  introduced the outbox converted the Chat sink's fallback write and missed its
  main one. The rule has to live in the interface.
