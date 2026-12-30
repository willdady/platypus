---
status: accepted
---

# A Session's Inbox is the source of truth for waiting messages

A User can send their own Session a message while its Agent is replying. Saving
that message only in memory or only on the request that carried it would lose
it when the reply ends, the process restarts, or a second backend instance takes
the next Turn. So each waiting message is one row in the Session's **Inbox**,
and that table is the source of truth: the next Turn is chosen from it, never
from a request that happened to stay connected.

Each entry is delivered once. Starting its Turn claims the Session and inserts
the User message in the same transaction that marks the entry `delivered`, so
two backend instances racing for the same Session produce one reply and one
User message; the loser leaves the row waiting and logs no error. A Turn is
refused while a Tool approval is waiting for an answer or another run is live, and the entry
waits until that run has ended. `steer` entries go before `queue` entries, and
within each the lowest position goes first.

There is no Postgres `NOTIFY` for the Inbox. A Turn that ends re-reads the
Session's Inbox for the next entry, and the scheduler sweeps every Session that
still has waiting entries after a restart or crash, so a lost in-process wake-up
loses nothing. A Stop removes every waiting entry and returns it to the caller;
a Workspace transfer removes the previous Owner's waiting entries rather than
sending them for the new Owner.

Steering reads the Inbox only for a run of an own Session: once just before the
model loop starts and once at the end of every step, inside the step-end
callback the SDK awaits before it decides whether another step runs. In one
statement it claims every waiting `steer` entry that is not taken by setting
`taken_by` to the run's claim, in position order, and hands each to the AI SDK's
steering object with the entry's id after converting its parts like a User
message's. A delivered entry gains a `steering-message` part inside the
assistant message where the Agent read it; the reply is saved straight away and
the entry is marked `delivered` in the same transaction that saves a reply
holding that part. Stored parts carry the storage reference the Inbox entry
already had, and a later Turn reads those files in again and counts them as
used. An entry the SDK reports not delivered for any reason has `taken_by`
cleared and then follows the existing next-Turn rules. A reply that ends at the
Step ceiling delivers nothing and starts its next Turn once; a reply that stops
to wait for a Tool approval reads nothing either, so the entry waits until the
User answers and then joins the reply that carries on. A failed read is logged
without failing the reply. Before any
entry is delivered, a saved message that already holds a `steering-message` part
with its id means the entry is only marked `delivered`. No `NOTIFY` and no timer
wake steering.

## Considered Options

- **Postgres `NOTIFY` to wake the next Turn.** Rejected: a missed notification
  during a restart would strand the entry, and the run-end read plus the
  scheduler sweep already cover both the normal and the recovery path.
- **Starting a Turn directly from the request that added the entry.** Rejected:
  the request ends before the current reply does, and two requests would race
  to claim the Session from outside the transaction that writes the message.

> **Update (2026-12-26): A Task's result is an Inbox entry.** A background Task
> in the User's own Session saves one `task_result` entry to its parent's Inbox
> in the same transaction that saves the delegated Session's end, unique per
> delegated Session. It is delivered at the same moments as a `steer` entry and
> in position order with them, or joins the first model call of the User's next
> Turn, but never starts a Turn and never becomes a User message. The reply saves
> it as a `data-task-result` part in place, converted to a labelled User-role
> message for the model and shown as that Agent's result wherever the Session is
> read later; Memory never learns a User fact from it. A result is deliverable
> only while a message on the parent's Active path records the delegated Session
> in its `delegatedSessions` metadata, or in the reply being written; otherwise
> it waits for the User to switch back. Its text is cut to the parent's text
> budget when delivered, with today's notice.

> **Update (2026-12-26): An idle Session starts an Automatic Turn from a Task
> result.** The next-Turn reader extends from User entries to Task results. When
> no User entry waits, a run is not live, no Tool approval is unanswered and the
> last run was not cancelled, a waiting `task_result` whose delegated Session is
> on the Active path and whose outcome is not `stopped` starts a Turn of its own
> with no User message. Its reply is a new assistant message under the Active
> leaf, carries `metadata.automatic`, begins with the waiting results as
> `data-task-result` parts, and runs as the Workspace Owner with Memory, Contexts
> and Tools and with Web search off. All waiting deliverable results, including
> stopped ones, join that Turn; a result arriving while it runs joins between
> steps. After `MAX_AUTOMATIC_TURNS` automatic assistant messages in a row (10 by
> default; `0` turns them off), counted back from the leaf to the nearest User
> message or steering part, results wait for the User; they also wait after a
> cancelled last run and, after a failed last run, until a result is created
> after the Session's `lastTurnAt`. The Session read reports
> `automaticRepliesPaused` as `limit` or `stopped` only while a deliverable
> result waits for that reason. The result is still saved in the transaction
> that ends the Task, and its automatic Turn starts only after that transaction
> commits and never while the backend is shutting down. The scheduler recovers
> Task results and starts eligible automatic Turns like any other result saved.

> **Update (2026-12-27): An Automatic Turn with no output ends `failed`.** A
> rejected model call, a stream error or an empty completion used to end the run
> `succeeded`. Its reply is not saved, so the results stayed waiting, no
> automatic message was counted towards `MAX_AUTOMATIC_TURNS`, and the Turn
> started again at once, without limit. The rule for a failed last run now covers
> it.

> **Update (2026-12-30): Each delegated Turn saves its own result.** Where this
> ADR says a `task_result` entry is unique per delegated Session, read: unique per
> Turn, since a delegated Session can hold more than one. The entry names its
> Turn, its Session and the list of requests it answers, each identified by the
> parent's Tool call, and it is deliverable only while every one of them is on
> the parent's Active path. A result saved before this names only its Session and
> follows the earlier rule. The model is told the Session id and what the result
> answers, because results can arrive in any order.

> **Update (2026-12-30): A delegated Session has an Inbox (#2713).** Where this
> ADR says only the Workspace Owner's own Session has one, read: a delegated
> Session has one too, and only its parent Agent writes to it. Its entries are
> `steer` entries that also name the parent's Tool call and Turn. The running
> Turn reads them as it reads the User's; one that is read too late opens the
> next Turn. The entry is the only record of a request that joined a running
> Turn, and `taken_by` stays on it to say which Turn read it, or was stopped
> before it did. **Stop** removes the waiting entries before it ends the Turn and
> returns none of them to a composer; the Turn's result lists them as not done.
> `MAX_AUTOMATIC_TURNS` and the rules that pause results after a stopped or
> failed run do not apply: each entry starts one Turn at most, and only the
> parent's own reply, which those rules do limit, can send one.

> **Update (2026-12-30): a message is in the reply or returned by Stop, never
> both.** The entry's state decides. **Stop** returns an entry still `waiting`,
> even one the model was just sent, and a reply saved after that leaves its
> `steering-message` part out. An entry a saved reply already marked `delivered`
> is not returned.
