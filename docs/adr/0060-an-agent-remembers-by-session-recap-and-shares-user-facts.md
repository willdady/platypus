---
status: accepted
---

# An Agent remembers by Session recap, and Agents share User facts

> **Update (2026-12-25): Sessions no longer close.** ADR-0059 now lets a User
> continue any Session. Where this ADR says a recap is written when a Session
> closes, read: when the User starts a new Session with the same Agent. The
> hour-of-quiet rule is unchanged, and a Session continued later is recapped again.
> An Agent's last five recaps are those of its five most recently active Sessions
> with the User, leaving out the current one.

> **Update (2026-12-30): User facts start empty after the upgrade.** Facts are
> learned only from messages sent after it; recaps are still written for the old
> Sessions the consequences describe. A 4.x transfer left no reliable record, so
> older messages could be a previous Owner's words, saved as facts about the new one.

ADR-0059 makes starting a new **Session** the normal way to change topic, so an
Agent has to remember across Sessions or every new one feels like amnesia. A
daily summary cannot do that: it mixes every Agent together and cannot lead back
to the conversation it came from. From 5.0, Memory is two things. A **Session
recap** is a short account of one Session, private to its Agent. A **User fact**
is one statement about the User or their ongoing work, shared by every Agent in
the Workspace. Together they replace daily summaries.

The names avoid two existing terms. A **Transcript summary** condenses part of a
live conversation for the model, and **User Context** is what the User writes
about themselves. Where User Context and a User fact disagree, User Context wins.

## Session recaps

- **Contents.** Up to about 300 words: topic, decisions, outcome, open items, and the names and identifiers a later search would need. A Session with no reply from the Agent gets none.
- **When.** After about an hour of quiet, and again when the Session closes, so one that is never closed is still remembered. The memory extraction model writes it, and the same call proposes User facts.
- **Use.** A new Session starts with its Agent's last five recaps, within a size limit. Every Agent can search its older ones and open the Session behind a match. This needs no Tool set, so the Memory Tool set goes.
- **A new Session does not wait long.** Closing a Session starts its final recap, and the first message of the next one waits up to five seconds for it. After that it uses the last recap written, or an excerpt from the end of the old Session.
- **Lifetime.** A recap lives and dies with its Session.

## User facts

- **Shape.** Separate entries of a sentence or two, at most 100 per Workspace. All of them go into every Agent's System prompt, so knowledge only one Agent needs belongs in its recaps.
- **Who writes them.** The background job, an Agent when the User says "remember this", and the User on a Memory page. The job and Agents may change only facts they wrote; one the User wrote or edited is theirs alone.
- **When they take effect.** For other Agents, in the next Session or after an hour of quiet, which is ADR-0020's existing rule.
- **Forgetting.** The Agent deletes the fact and names its past Sessions that still mention it. It must not claim to have forgotten something still stored.

## Which runs take part

| Run                      | Is given                       | Creates                     |
| ------------------------ | ------------------------------ | --------------------------- |
| The User's own Session   | User facts, the Agent's recaps | Recap and User facts        |
| Delegated Session        | User facts                     | Nothing                     |
| Trigger run, A2A Session | Both, if its setting is on     | Recap, if its setting is on |

A Trigger run or A2A client never creates a User fact. An outside caller must not
be able to plant something every Agent then believes.

## Search

Search covers recaps, not whole Transcripts, by meaning and by keyword. Without
an embedding model it is keyword only. Each embedding records the Provider,
model and dimensions that made it, and search by meaning uses only those matching
the Workspace's current settings. After a change the background job re-embeds the
rest, and keyword search still finds them meanwhile.

## Considered Options

- **Keep daily summaries beside recaps.** Rejected: two overlapping records of the same conversations, and the daily one cannot be traced or privately owned.
- **One User facts document the job rewrites.** Rejected: one bad reply could lose everything, and the User could not remove a single entry safely.
- **Let the job edit User Context.** Rejected: an automatic process should not rewrite the User's own words.
- **Fall back to the Agent's own model when no memory model is set.** Rejected: it would spend money on, and summarise, conversations nobody opted in. Setup encourages choosing one instead.
- **Convert daily summaries into User facts on upgrade.** Rejected: the old table would have to outlive 5.0 for anyone jumping straight to a later major.

## Consequences

- **Upgrading drops daily summaries.** The job then builds Memory from at most five Sessions per Agent, active in the last 30 days. Memories of Chats already deleted are lost.
- **The Workspace's limit on daily summaries goes.**
- **The memory extraction model stays optional on a Provider,** as it is today. A Provider without one still cannot be chosen for a Workspace's Memory.
- **Turning Memory off stops reading and writing it but keeps what is stored.** The Memory page stays, with a way to delete everything. Org Admins can view that page, and only the Workspace Owner can change it.
- **A Workspace transfer always deletes User facts,** because they describe the previous Owner. Recaps follow their Sessions. This will narrow ADR-0035, which moves all Memories when history is kept.
- **A Shared Agent's Memory never crosses Workspaces.**
- **Letting an A2A endpoint use Memory exposes it.** Its setting has to warn that an outside client could draw User facts and recaps out of the Agent.

> **Note (2026-12-27):** the same fact is stored once. A save that differs from a
> stored fact only in capitals, spacing, quotes or sentence punctuation updates
> that fact, or leaves it alone when the User wrote it. Rewordings are left to the
> model, which is shown facts changed since its prompt was written before it can
> add one. Comparing facts by embedding was rejected: a correction ("has three
> cats") looks almost the same as the fact it corrects ("has two cats"), and it
> would work only where an embedding Provider is set.

> **Update (2026-12-29):** the **Embedding dimensions** setting is gone from
> Providers, the API and the database. Each embedding still records the Provider
> and model that made it; search by meaning also requires the stored vector's
> actual length to match the query's. Stored embeddings are kept, and none is
> cleared or re-embedded because of this change.

> **Update (2026-12-30): built, with these differences.** Checked against the
> code for 5.0. Everything above holds as its updates amend it, except:
>
> - **Who can change a fact.** The job and Agents may change or delete any fact the User did not write, including each other's. Whichever changes it becomes its author.
> - **Forgetting.** An Agent cannot delete a fact the User wrote or edited; it says so and points to the Memory page. It finds past Sessions by keyword in their recaps, up to ten, so a Session whose recap words it differently is not named.
> - **Which recaps a run is given.** The last five are always from the User's own Sessions, including for a Trigger run or A2A Session. Recaps of Trigger runs and A2A Sessions are found only by search.
> - **Who can search.** A delegated Session cannot search. An A2A Session can, but cannot open the Session behind a match, and never sees another client's recaps.
> - **Delegated Sessions** are given User facts only when the run that began the chain has Memory.
> - **Five Sessions per Agent, active in the last 30 days,** is also the limit each time Memory is turned on, not only on upgrade.
> - **Lifetime.** A recap can also go before its Session: **Delete all** on the Memory page removes every User fact and recap and keeps the Sessions.
> - **Embeddings.** The note above says stored embeddings are kept. None from 4.x is: they belonged to the daily summaries, which the upgrade drops. Recaps are embedded afresh, and again after the embedding Provider or model changes.
