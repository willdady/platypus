---
status: accepted
---

# A Transcript summary is anchored to a message, and never rewritten

A long **Chat** re-sends its whole **Transcript** on every turn until the
Provider rejects the request and the turn fails. **Tool-result clearing** bends
that curve only for read-only tool results; a Chat that is mostly text keeps
growing. The answer is to let a model read a durable condensation of the older
Transcript in place of those messages, while the stored Transcript — every
message, every **Alternative** — stays exactly as it was, for the reasons
ADR-0026 gives for the tree and ADR-0018 gives for measuring rather than
estimating.

## Decision

A **Transcript summary** is a row saying "everything on the **Active path**
from the root through message X, condensed". X is always an assistant message,
because a summary cuts at a turn boundary, and the row carries the ids of the
live path it covered (`coveredIds`), the summary text, and the model and
token counts that produced it.

**Rows are never updated.** There is no version column and no
compare-and-swap writer. The two hazards a CAS would have solved both became
impossible by construction: a watermark moving backward on a history edit
cannot happen now that an edit or a regenerate adds an **Alternative** (a
sibling) rather than rewriting the path to an existing anchor, and two runs
racing over one Chat is prevented across instances by the one-run claim
(#1253). The remaining hazard — a **Delete** inside a summarised range — is
caught when the summary is read: a summary is usable only while its
`coveredIds` are exactly the live path from the root through its anchor. A
delete breaks that equality, the summary is skipped, and the next one up (or
none) is used. Nothing has to be invalidated, so nothing can be invalidated
wrongly.

**A stale reading is a decision to compact again, not a smaller number.** A
summary a Delete has broken makes the last occupancy reading describe a view
the next turn will not send. Each assistant message therefore records which
summary its reading was taken through, and a reading whose summary is no longer
usable makes the next turn due for the backstop.

**The summary is read at send time, never stored as a message.** It reaches the
model as a labelled leading text part of the first message kept verbatim —
always a user message, because the anchor ends a turn — never as a message of
its own (two user messages in a row break some vLLM chat templates) and never in
the **System prompt** (ADR-0020 keeps that byte-identical while a Chat is
active). Skill bodies loaded inside the summarised range are re-injected after
the summary, once per Skill, latest load, skipping any Skill the kept tail still
loads.

**Hysteresis is the rule for any context reduction**, not a detail of this one.
Compaction fires at one fraction of the declared **Context window** and leaves a
clearly smaller tail: the trigger is 0.8 and the kept tail four turns, shrinking
to one turn when the reading that triggered it already ran with a summary in
place. **Tool-result clearing** keeps its own lower trigger (0.7) so the cheaper
mechanism always gets the first try, and may adopt the same trigger/target shape
later under this ADR rather than a new one.

**Both passes are off the response path, with a backstop that is not.** After a
turn whose final **Projected occupancy** crossed the trigger, a summary is
started without blocking the reply; the next turn finds it waiting. If a turn
starts at 0.95 of the window with no usable summary — or with a stale reading —
it waits for one, joining a pass already in flight for that Chat rather than
starting a second, and emits a visible status as the turn's first Run event
(ADR-0023).

**The Chat's own model writes the summary, passed in as a parameter.** It always
has the window being protected and is always reachable. Its input is
incremental: the previous usable summary plus the messages after its anchor, so
a pass costs about one window's worth, never the whole Chat. Tool-result clearing
is applied to that input unconditionally, and an overflow retries once with an
earlier anchor. A summary failure is logged and never fatal.

## Considered options

- **The versioned CAS writer from #261** — rejected. It existed to settle a
  backward watermark and two racing runs, and neither can now occur; keeping it
  would mean maintaining a lock for a race the tree model deleted.
- **A summary column on the Chat, or a watermark index** — rejected. A Chat is a
  tree of Alternatives with different paths; a summary is a fact about a path.
  A column would have to be rewritten (and invalidated) on every branch switch.
- **Storing the summary as a `chat_message`** — rejected. It would appear as
  something the model or the User said, and would be re-sent as a message rather
  than replacing the range it condenses.
- **Summarising synchronously before every turn** — rejected. It puts a
  model call's latency in front of every turn that crosses the trigger, where a
  pass started after the previous turn costs the User nothing.
- **An estimator or tokenizer to size the tail by tokens** — rejected
  (ADR-0018). The kept tail is counted in turns, and a summary that lands large
  is correct again on the next pass.
- **A cheaper summariser model in v1** — deferred, not rejected; see below.
- **Summarising a Trigger run or a Sub-Agent run** — rejected. They start with
  no Transcript; they rely on clearing and on overflow recovery.

## Consequences

- **A Chat with no declared Context window never summarises**, exactly as it
  gets no Tool-result clearing (ADR-0018). The docs say so.
- **Cost is real and visible only to the Operator.** A pass can send a window's
  worth of input to the Chat's most capable model. Those tokens belong to no
  turn's **Token usage**; `stats` records the model and the vendor's input and
  output counts from day one.
- **Taking a summary invalidates the cached prefix once.** Hysteresis makes it
  rare, and every later turn caches against the new, shorter prefix.
- **A Delete can make a Chat momentarily larger.** Deleting inside a summarised
  range retires the summary, so the next turn sends from the next summary up, or
  from the root. The stale-reading rule makes that turn take a fresh summary
  before it calls the model, so it does not simply overflow.
- **The divider is a record, not a control.** The Chat renders it only for the
  summary it actually reads. There is no "discard this summary" control.

## Deferred, with the constraint already in place

Each of these is deliberately not built yet. The constraint that makes it cheap
later is in the code today, so the issue can be closed and the constraint
survives.

| Deferred                                              | Constraint already in place                                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A "discard this summary" control                      | It is `/compact` (#1111): a new summary supersedes the old by being newer at the same anchor. `chat_summary` needs no `discardedAt` column for it.                             |
| A cheaper summariser model, or the Workspace's one    | The summariser takes its model as a parameter and records the model id in `stats`, so switching is a resolver change, not a schema change.                                     |
| Showing what a summary cost                           | `stats` stores the model and the vendor's input and output counts from day one. Usage never recorded could never be shown.                                                     |
| A live "compacting…" trace in more places             | The backstop's status is a Run event (ADR-0023), not a one-off UI flag. A later trace is the same event rendered in more places, not a second mechanism.                       |
| The general in-call trim (R2 of #1263)                | Overflow is caught at the summary pass, which is the seam a general retry plugs into. **At most one retry per step, whichever strategy takes it** is the rule this ADR sets.   |
| Summarising older steps inside a long tool-using turn | This ADR's hysteresis rule is stated generally, so an in-turn pass adopts it under the same decision rather than a new one.                                                    |
| An ingestion cap for MCP results and `fetchUrl`       | One wording and one shape for "too large; request less" is used by the summary pass's overflow retry, so the cap and the recovery path teach the model one pattern.            |
| Batch clearing for cache hits (`clear_at_least`)      | Trigger/target hysteresis is stated here as the rule for any context reduction, so clearing can adopt it later under this ADR. **Adopted in #1731** — see the amendment below. |

## Amendment: an overflow takes a summary (#1717)

The first Consequence above — a Chat with no declared Context window never
summarises — holds for the trigger and the backstop wall, which need a window
to divide by. A turn the Provider rejects as too long is a measurement of its
own, so it makes the Chat due for a summary with or without a window: the pass
starts as the failed turn ends, and a next message waits for it at the
backstop. A Regenerate's path no longer holds the failed reply, so it reads the
summary only once the pass has landed. The R3 overflow retry (replace the last tool step's results, retry once)
is the "one retry per step" seam this ADR's deferred R2 row names.

## Amendment: clearing adopts the hysteresis rule (#1731)

The deferred `clear_at_least` row above is now built, under this ADR's rule
rather than a new decision. **Tool-result clearing** and **Tool-input clearing**
keep their 0.7 trigger. Once a pass engages it moves the survivor boundary by a
fixed batch — 4 items, shared by both mechanisms and both frontend mirrors —
rather than by one item per step. With `n` clearable items and `k` kept, the
pass clears the oldest `floor((n − k) / b) · b`. Between `k` and `k + b − 1`
items stay live, and the `b`th append moves the boundary by exactly `b`.

Every step that moves the boundary changes an earlier message, which
invalidates the Provider's cached prompt prefix from that message onward. The
batch is our stand-in for Anthropic's `clear_at_least`, which is a token amount;
a count is what can be known without the local token estimate ADR-0018 refuses.
`keepRecent` is unchanged and still protects the newest four results or writes.
The summary pass's unconditional `clearStaleToolResults` call with
`keepRecent: 0` is unchanged too: it clears everything in its input, because
its input has no window of its own to protect and a batch that left items live
would defeat the pass's bound.

Engagement is **sticky**. A pass clears a batch, the turn's last reading is
taken with that batch in place and can fall back under the trigger, so gating
only on the current reading would re-send every cleared item next turn and then
clear again the turn after — the cache cost this change exists to remove.
Clearing therefore engages when the current reading reaches the trigger **or**
any Context occupancy reading already on the **Active path**, projected with
`nextTurnOccupancy`, reached it. A Delete or a switch to an Alternative that
removes the high reading disengages it naturally; there is no stored flag. The
accepted ceiling is that after a **Transcript summary** the covered messages
stay on the Active path, so a pre-summary high reading keeps clearing engaged
even with headroom. That only drops older read-only results and successful
write inputs, which is harmless. Within a turn, the per-step reading still
drives `prepareStep` as before.

## Amendment: the divider shows what a summary cost (#1733)

The deferred row above is now built, in the place this ADR already renders a
summary: the divider's expanded panel names the model that wrote it and the
input and output tokens the pass used. **These are not part of any turn's Token
usage**, and they are not added to the response metrics panel or to any
Chat-, Workspace- or Organization-level total — those counts belong to no turn's
billed call (see Consequences), and a total would invite being read as one. A
summary with no `stats` (written before the field existed) shows nothing here. So
does a pass whose Provider reported no usage, save for the model: a recorded `0`
means "not reported", never "free". The collapsed divider is unchanged; the cost
is detail, not the first thing a User meets.

## Amendment: the task model writes the summary first (#1732)

The deferred "cheaper summariser model" row above is now built, under this
ADR's rule rather than a new decision. A pass resolves the **task model** by the
same rule Chat titling uses: the Workspace's `taskModelProviderId` Provider
when it sets one, otherwise the Chat's own Provider, with that Provider's
`taskModelId` resolved as the Scoped resource it is. The task model is a
concrete pointer setting, never an alias.

A pass tries the task model first and falls back to the Chat's own model over
the same range on any failure — context overflow, an unknown or retired model,
a Provider the Workspace cannot see, an auth error, or a blank reply. A model
fallback is its own step alongside the anchor retry: only the Chat's model
keeps the earlier-anchor retry, so a pass makes at most three model calls. Each
fallback is logged with its reason, and `stats.modelId` records the model that
actually wrote the summary.

The task model is tried first because its window is normally undeclared. A
declared-window comparison would skip it pre-emptively on a guess; its own
error is the only honest measurement, and the Chat's model remains the safe
fallback. Where the task model resolves to the same Provider and model as the
Chat, there is one model to try and no duplicate call.

## Notes

- **`/compact` (#1111) takes a summary on demand.** It is the same pass, steered
  by the User's instruction, with no turn kept verbatim: the anchor is the
  Active path's last assistant message, and the summary rides the next user
  message sent. Like an overflow (above), it needs no declared **Context
  window**. Built-in command names are reserved: a Skill may not take one.
- **One pass per Chat is enforced per instance only.** Each instance keeps its
  in-flight passes by Chat id, so a backstop joins a pass already running there
  rather than starting a second. The one-run claim (#1253) stops two runs, not
  one instance's after-turn pass racing another's backstop; that race can write
  a second row at the same anchor, which is legal, and the newest usable row
  wins when read.

## References

- #1263 (the umbrella), #1716 (this tier), #1111 (`/compact`), #1253 (one run
  per Chat).
- ADR-0018 (declared windows, Projected occupancy, clearing's Notes), ADR-0020
  (stable System prompt), ADR-0021 (read-only hint), ADR-0023 (Run timelines),
  ADR-0026 (the Chat as a tree of message rows, Delete included).

## Amendment — summary thresholds without a declared Context window (#2348)

Chats without a declared window now take a summary based on the size of the
text sent to the model. The existing trigger and backstop use a character
budget equal to four times the model's per-contribution cap. The model's own
token usage still drives those decisions when a window is declared. Stored
summaries and loaded Skill bodies are bounded when replayed.

Why: summarising was gated on a declared window, and an undeclared window is
documented as normal, so most Chats on such models could never be summarised.
The character budget is the same one ADR-0018's #2348 amendment gives clearing,
so both forms of relief engage from one number. A loaded Skill body is now
clearable too: it can be large, and the model can call `loadSkill` again if it
still needs the instructions. Restoring Skills after a summary keeps them in
force across the summary itself. Rejected: keeping summaries off for undeclared
windows, for the reason given in ADR-0018's amendment.

## Amended by ADR-0059

ADR-0059 removes the task model (#2497). The amendment above ("the task model
writes the summary first") is withdrawn: every pass uses the Agent's own model.
A context overflow still retries once from an earlier anchor; any other failure
or unusable reply proceeds without a summary. Summaries send no Job settings:
when, and only when, the Agent has Thinking explicitly turned off, they send the
same thinking-off options a turn of that Agent would send; otherwise they send
no reasoning or sampling settings.

> **Update (2026-12-27): A new summary builds only on an intact one.** The prior
> summary was picked by its anchor alone, so one that a **Delete** had made
> unusable was still handed to the next pass, and the deleted text came back in
> the new summary. The prior must now cover exactly the live path up to its
> anchor. Without it a pass may have to read more than one window, so a call that
> still overflows after the one-turn retry halves its range and folds the rest
> piece by piece, up to 12 calls. Each piece is stored as an ordinary summary, so
> a pass that is cut short still leaves a usable one.

> **Update (2026-12-30): A delegated Session takes summaries (#2710).** The
> rejected option "Summarising a Trigger run or a Sub-Agent run" now holds only
> for a **Trigger run**'s own Session. A **Sub-Agent**'s task is a Turn in a
> Session of its own (ADR-0063), so it can hold a Transcript to condense, and it
> takes a summary by the same two automatic triggers as the User's own Session.
