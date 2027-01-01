---
status: accepted
---

# Users talk to Agents, and a Session belongs to one Agent

> **Update (2026-12-28): an Artifact links to its Session again.** Where the
> consequences say an Artifact no longer links to its source conversation, read:
> the Artifacts list and detail page offer **Open session**. Sessions can be
> continued, so the link leads back to a conversation the User can pick up.

> **Update (2026-12-25): Sessions can be continued.** After
> [feedback on #2490](https://github.com/willdady/platypus/issues/2490), the rule
> of one live Session per Agent is dropped, before any of it was built. It would
> have stopped a User talking to an Agent busy with a long task.
>
> - A User can have any number of Sessions with an Agent and continue any of them. There is no closed state. **New session** starts another and changes nothing else.
> - Opening an Agent shows its most recently active Session. A switcher on the Agent's screen reaches the recent ones, and History lists them all.
> - On upgrade, Chats that have an Agent become Sessions that can be continued.
> - An Agent can be hidden, which moves it to a collapsed section of the sidebar. It works as before, unlike an archived one.
>
> This reverses the rejection of resuming a Session below. Parallel conversations
> are acceptable when they sit under their Agent, and a recap is rewritten when a
> Session moves on (ADR-0060). The rest stands: the sidebar lists Agents and never
> Sessions, every Session belongs to one Agent for good, and there is no
> conversation without an Agent.

A Chat list asks the User to manage conversations they rarely come back to, and
makes the Agent a setting on a Chat rather than the thing they talk to. From 5.0
the Agent comes first: the sidebar lists Agents, opening one opens its live
conversation, and a model is reachable only through an Agent. The conversation
stays as the record underneath, renamed from Chat to **Session**, and each
Session belongs to one Agent for good. This was decided on the maintainer's own
use and on how comparable products work, not on usage data, which a self-hosted
project does not have.

## The rules

- **One live Session per Agent for the User in a Workspace.** Starting a new one closes the last. A closed Session can be read and deleted, never continued. Sessions opened by a Trigger run, an A2A client or a delegation are separate and do not count towards the one.
- **No switching Agent.** To involve another Agent, the User opens it or the current Agent delegates. A switch changes the Instructions, tools and often the model, which discards the Provider's cached prefix (ADR-0020).
- **Each delegated task gets its own Session on the target Agent.** It never touches that Agent's live Session with the User. The User can open it, watch it work and stop it, but not reply: a redirected task would hand the parent an answer to a question it did not ask.
- **A delegated Agent runs with its Skills.** Delegation stays one level deep.
- **An Agent recalls only its own Sessions.** It can also read the Sessions of work it delegated. Reading any others takes the Chats Tool set, granted per Agent as now.
- **An A2A client's Session is read-only to the Owner,** as a Trigger run's Chat already is (ADR-0046). Today the Owner can continue one from the app; the client keeps continuing it over A2A.
- **Agents are archived, not deleted,** so their Sessions stay reachable.

## Considered Options

- **Keep Chats and only group them by Agent.** Rejected: the User still manages a list, and a Chat with no Agent has nowhere to go.
- **One endless Session per Agent, never closed.** Rejected: unrelated topics share one Transcript, and every turn re-sends it. Compaction limits the size but not the mixing.
- **Let the User resume a closed Session.** Rejected: it brings back parallel conversations to manage, and a Session's final summary could go stale.
- **Close a Session automatically after a time.** Rejected: it discards context the User may still want. Platypus keeps compacting, and suggests a new Session on return to a long one.
- **Deliver delegated work into the target Agent's live Session.** Rejected: it mixes another Agent's task into the User's conversation, and collides with a turn already running there.
- **Keep model-only Chats as readable orphans.** Rejected: they would hold private content with no Agent to find or delete them under.

## Consequences

- **The name is `agent_session` in the database and `AgentSession` in code.** Better Auth already owns a `session` table. "Session" is the word in the docs and glossary. The rename lands on its own, with no behaviour change.
- **Upgrading to 5.0 deletes Chats that have no Agent,** including those whose Agent was deleted, along with their stored files, which a database migration cannot reach. A 4.x release warns first. Other Chats become closed Sessions of the Agent they last used.
- **Generated titles go.** History labels a Session by its date and the first line of the User's first message.
- **The task model goes,** with its Job settings and the Workspace's task model Provider. Titles were one of its two uses; **Transcript summaries**, the other, use the Agent's own model, which is already their fallback. This will narrow ADR-0045 to memory extraction. The cost is that an Agent on an expensive model pays that model's price for its summaries.
- **An Artifact names the Agent that made it** and no longer links to its source conversation. The source reference stays for the backend's own lookups.
- **Creating an Agent becomes the first step for a new User,** so it has to be nearly free of friction once a Provider exists.
- **Alternatives stay** in the live Session.

## Not decided here

- **How Sessions are remembered.** The intent is a summary per Session, private to its Agent, plus User facts shared across the Workspace, replacing daily summaries. That needs its own design and ADR.
- **Background delegation** ([#1109](https://github.com/willdady/platypus/issues/1109)). A parent still waits for its delegate in 5.0.

> **Update (2026-12-26): Delegation in the User's own Session runs in the background.**
> Where this ADR says a parent still waits for its delegate, read: in the User's
> own Session, delegating starts the Task in its own lifetime and the parent
> carries on at once; the Task's result is saved to the parent's Inbox and joins
> the running reply or the User's next Turn. Trigger runs and A2A Sessions still
> wait for their Tasks and cancel them with the parent. The Session's kind
> decides, never the model or a setting (#2598).

> **Update (2026-12-30): A delegated task is a normal Turn.** Delegating sends a
> message to a new Session of the Sub-Agent and runs a Turn there, whoever asked,
> and that Turn has its own record. Whether the parent waits is unchanged. See
> [ADR-0063](0063-delegating-is-sending-a-message-to-a-session.md).

> **Update (2026-12-30): A parent can continue a delegated Session (#2712).**
> Where this ADR says each delegated task gets its own Session, read: each new
> task does. A follow-up or correction to the same work can go to the Session
> that did it. The User still cannot reply there. See
> [ADR-0063](0063-delegating-is-sending-a-message-to-a-session.md).

> **Update (2026-12-30): built, with these differences.** Checked against the
> code for 5.0. Everything above holds as its updates amend it, except:
>
> - There is no **History** page and no short list of recent Sessions. **Sessions with this agent**, a tray beside the conversation, lists every Session: the User's own under **Sessions**; Trigger runs, delegated tasks and A2A Sessions under **Automated**.
> - The Tool set for reading any other Session is named **Sessions**, not Chats.
> - A Session's label cannot be edited. A Trigger run's Session is labelled with its Trigger and start time instead of a first message.
> - The suggestion to start a new Session appears after an hour of quiet, once the conversation fills half the model's context window, or half the text budget when the window is unknown.
> - An archived Agent can be restored. Deleting its Workspace or Organization still deletes it.

## Amended by ADR-0064

ADR-0064 brings back generated titles and lets the User rename and search their
own Sessions. Withdrawn: "Generated titles go" and its first-message label, and
the built note that a Session's label cannot be edited. Home also lists recent
Sessions, so an Agent's screen is no longer the only way to reach one. The
sidebar still lists Agents and never Sessions.

Opening an Agent no longer always shows its most recently active Session: one that
needs the User comes first.
