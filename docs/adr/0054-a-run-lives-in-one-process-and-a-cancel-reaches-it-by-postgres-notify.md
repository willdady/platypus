---
status: accepted
---

# A run lives in one process, and a cancel reaches it by Postgres NOTIFY, at most once

A run's abort controller and its step and run timers live in the run registry
of the process that claimed it, and nowhere else. The registry refuses a second
claim on a run id only within that process. What the deployment shares lives in
Postgres: a Chat's one-run lock is its row's `running` status, and a cancel is
passed between instances on the `run_cancel` channel.

A cancel first tries the local registry. Only when this process does not hold
the run does it send a `NOTIFY`, which every instance's listener receives and
the one holding the run acts on. A cancel carries the moment it was decided, so
it stops only a run claimed before then and never the Chat's next turn.

Delivery is at most once. A cancel sent while an instance's listener is
reconnecting is missed, and nothing retries it. That is accepted because the
run's per-run timeout still bounds it, and an A2A Task's cancel is also written
to its Task row, which that instance's sweep finds (ADR-0032).

The payload is read strictly. A cancel carrying any key `cancelRun` does not
write, such as a field from a newer version during a rolling deploy, is logged
and dropped rather than half-read. A payload that does not parse never throws,
because the handler runs on the shared listener connection, and one bad
notification must not take the channel down for every other cancel.

## Amended by ADR-0052

The claim that a cancel carries the moment it was decided, and so stops only a
run claimed before then, is withdrawn. A cancel now carries the turn it means
to stop, and the sweep over canceled Tasks matches turns rather than clock
stamps, so instances never compare clocks to choose a run. The rest of this ADR
stands: one process holds the run, the cancel reaches it by `NOTIFY` at most
once, and the payload is read strictly.

## Amended by ADR-0056

A Chat's one-run lock is no longer its `running` status alone. Each claim also
stamps a claim token, and a run writes the Chat only while the token is still
its own, so a run whose stale claim was taken over, or failed by recovery,
stops instead of writing. The rest of this ADR stands.
