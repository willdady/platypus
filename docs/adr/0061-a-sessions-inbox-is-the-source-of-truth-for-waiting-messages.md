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

## Considered Options

- **Postgres `NOTIFY` to wake the next Turn.** Rejected: a missed notification
  during a restart would strand the entry, and the run-end read plus the
  scheduler sweep already cover both the normal and the recovery path.
- **Starting a Turn directly from the request that added the entry.** Rejected:
  the request ends before the current reply does, and two requests would race
  to claim the Session from outside the transaction that writes the message.
