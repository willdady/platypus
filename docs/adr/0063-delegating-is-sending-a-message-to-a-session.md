---
status: accepted
---

# Delegating is sending a message to a Session

A Sub-Agent used to have its own way of running: its own preparation of Tools, Skills and System prompt, and its own model loop beside the one a **Turn** uses. Each rule for a Turn had to be written twice, and the copies drifted. Now delegating a task creates a **Session** of the Sub-Agent, saves the task as its first message and runs a normal **Turn** there. Who asked decides only the limits of that Turn, how its end is reported and whether anyone waits for it.

- **Each Turn has its own record.** A **Turn record** in the User's own Session or a delegated one says who asked, what it answered and how it ended. A Session's status says only whether it is busy and how its last Turn went, so it cannot answer that for one Turn.
- **Limits come from whoever began the chain.** A delegated Turn reads them from stored data: the Trigger's timeouts and **Fallback model**, the A2A endpoint's web search and Memory switches, or the User's. It is always unattended and cannot delegate.
- **The kind of parent decides whether it waits.** The User's own Session never waits: the result arrives through its **Inbox**. A **Trigger run** and an A2A Session wait, show the task's activity, add its **Token usage** to their own and cancel it when they are cancelled. Neither has an Inbox to receive a later result.

## Considered Options

- **Keep a separate, lighter path for tasks a parent waits for.** Rejected: waiting is the only real difference, and it needs a signal and a promise, not a second model loop.
- **Let waiting parents read a finished task's result from an Inbox.** Rejected for now: a Trigger run and an A2A Task have one end each, and nothing would start another Turn after it.
- **Give Trigger runs and A2A Tasks Turn records too.** Rejected for now: each already is the record of its own Turn, and has readers of its own.

## Consequences

- A task sees its Agent's settings, Tools and User facts as they are when it starts, not as they were when the parent's Turn began.
- `${SESSION_ID}` in a Provider's custom header is the delegated Session's id during a task, not the parent's.
- A delegated Session holds one task and one Turn. It has no Inbox, takes no further message and writes no **Transcript summary**.

> **Update (2026-12-30): A delegated Session can take a Transcript summary
> (#2710).** The last Consequence above no longer holds for summaries: a
> delegated Session takes one by the same two automatic triggers as the User's
> own Session, after a Turn that reaches the threshold and before one at the
> backstop. Its model tokens stay on the summary and are not added to the
> parent's **Token usage**. A summary taken before a Turn is part of that Turn, so
> the parent's cancellation and the chain's timeouts end it. One taken after a
> Turn holds no parent and has only its own time limit. A **Trigger run**'s own
> Session still takes none.

> **Update (2026-12-30): A parent can continue a delegated Session (#2712).**
> The last Consequence above no longer holds for further messages either: a
> delegated Session holds as many Turns as its **parent Session** asks for, one
> at a time. The parent names the Session when it delegates, and its message
> becomes the next Turn there. The id comes from a model, so only stored data
> allows it: the same Workspace and parent Session, the named and still usable
> Sub-Agent, and every earlier request on the parent's **Active path**. Those are
> checked again under the claim's locks. Limits, Memory and loop protection are
> read afresh for each Turn. It still has no Inbox, and the User and A2A clients
> still cannot write to it.

> **Update (2026-12-30): A parent can correct a Sub-Agent while it works
> (#2713).** A delegated Session now has an **Inbox**, so the last Consequence
> above no longer holds at all. A request sent to a working Session is refused
> for the same reasons as one to an idle Session, checked under the same locks,
> and is then saved there. It ends in exactly one way: covered by the running
> Turn's result, a Turn of its own, or not done. A **Trigger run** or A2A Session
> has nobody to start a late request once it has ended, so its own Tool call
> waits for the request, starts its Turn if it was read too late, and removes it
> when the parent is cancelled; one left behind by a crash is removed, never
> started. A late Turn takes its limits, Memory, loop chain and originating
> Trigger from the stored parent, as every delegated Turn does. The User and A2A
> clients still cannot write to it.

> **Update (2026-12-31): A parent Session has at most 10 unfinished delegated
> tasks.** Without a limit, one reply could start hundreds of Turns at once and
> overload the backend for everyone. A task over the limit is refused, not
> queued: the parent is told to wait for a result, and nothing new has to be
> stored or restarted. The claim counts under the parent's lock, so parallel
> calls can't pass together. A Session with a waiting request counts as
> unfinished, and a request already accepted into its Inbox is never refused for
> the limit. It is per parent Session, not for the whole server.
