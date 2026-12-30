---
status: accepted
---

# Trigger runs are bounded by an Operator-set run-rate breaker, counted per entity

The debounce folds a rapid burst of events into one run, but nothing else stops
a slow loop: two Event Triggers can hand a record back and forth, each event
arriving after the run that caused it finished, and the self-actor guard only
blocks an Agent's own writes. Each lap costs a full Drive. So every Event and
Inbound Trigger firing passes a breaker: at most `TRIGGER_BREAKER_MAX_RUNS` runs
per Trigger per entity in a rolling `TRIGGER_BREAKER_WINDOW_SECONDS`. A firing
past the ceiling is recorded as a `suppressed` run, which is how the trip shows
on the runs page, and no Agent starts.

- **The ceiling is the Operator's, in the environment, not a Trigger field.** A
  limit the Workspace Owner can raise is not a ceiling. A malformed value fails
  startup rather than falling back to a default nobody chose.
- **It counts per entity.** A busy Card must not hold back a Trigger's work on
  another. A firing that names no single entity (a bulk event) is exempt:
  counting it would trip a Trigger after N unrelated deletions.
- **Suppressed rows do not count.** Counting them would hold a Trigger down for
  as long as events keep arriving, instead of letting the window roll.
- **It is checked when the run would start, after the debounce.** A burst then
  folds into one firing before the count, so it cannot manufacture suppressed
  rows. An inbound call is counted when it is accepted, because its response
  owes the verdict.
- **Retention keeps every run inside the window.** A Trigger keeps its newest
  `maxRunsToKeep` runs plus every run started within the window, so pruning can
  never delete the rows the count reads; at `maxRunsToKeep: 1` the ceiling could
  otherwise never trip. Suppressed rows have their own retention budget, so a
  runaway's suppressions do not evict the runs that explain it. A window longer
  than the default is logged at boot, since it grows run history for its whole
  length.

## Considered options

- **A per-Trigger limit set by the Workspace Owner.** Rejected: it is a tunable,
  not a safety property, and `maxRunsToKeep` already shows the harm of letting a
  retention setting govern run-rate behaviour.

## Update (2026-12-17): multi-process scope

The debounce is an in-process `Map` keyed by Trigger and entity, so the fold is
per process: with several backend processes behind a load balancer, a burst
whose events reach different processes is folded separately and can start one
run per process. The breaker is not per process: it counts run rows in the
shared database, so its ceiling applies to the whole deployment. For Event
Triggers the count is read and the run inserted without a lock; if `N` processes
all read `count = max - 1`, every one passes the `>=` check and `N - 1` runs
overshoot the ceiling (the operator guide states the looser, safe bound of at
most one extra run per process firing together). Inbound Triggers do not race:
the acceptance check runs in a transaction that holds `pg_advisory_xact_lock`
keyed by Trigger and entity (see
[ADR-0030](0030-inbound-triggers-are-fired-by-a-per-trigger-bearer-token.md)).
A single process is exact for both. A shared Postgres debounce row or an atomic
advisory-lock claim remains the fix if exactly one run per burst must hold
across processes.

## Update (2026-12-25): shared debounce

The debounce is shared across processes, replacing what the 2026-12-17 update
says about folding. A waiting event is now a row in the Postgres outbox,
unique per Trigger and record while it is pending and locked while another
event is folded in. A burst therefore folds into one run whichever process
receives each event, and a waiting event survives a restart.

The breaker part of the 2026-12-17 update still holds. Event Trigger firings
are counted without a lock, so concurrent firings can slightly exceed the
ceiling — at most one extra run per process firing together remains the safe
bound — while Inbound Triggers stay exact under their advisory lock.

## Update (2026-12-29): fixed window and suppressed-row retention

The rolling window and the suppressed-row budget are no longer Operator
settings: they are fixed at 3600 seconds and 20 rows per Trigger.
`TRIGGER_BREAKER_WINDOW_SECONDS` and
`TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP` are ignored when set, each logging one
boot warning. Only `TRIGGER_BREAKER_MAX_RUNS` remains an environment variable.
This narrows the earlier claims: the window is no longer configurable, and
because it cannot be longer than the default, the boot-time warning about a
longer window is gone. The rest of the decision still holds: the ceiling is
still the Operator's, counted per entity, and the fixed window still sets the
retention floor.
