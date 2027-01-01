---
status: accepted-pending-implementation
implemented-by: "#2240"
---

# A Session can change its Agent's Effort, and nothing else

> **Not built yet.** Today every Reasoning control comes from the Agent, and a
> Session cannot change any of them.

The same Agent is used for a quick question and for hours of work, and how hard
it should think depends on the task, not the Agent. Until now the only way to
change **Effort** was to edit the Agent for every Session, or keep a copy of it
for each step. The User can now choose Effort in the message composer. The Agent still
decides everything else: what it can do, which model runs and how it behaves.

## The rules

- **The choice belongs to the Session** and applies to its next Turns. Until the User makes one, the Session follows its Agent, including later edits to it.
- **Only steps the model offers are shown,** by ADR-0040's rules. There is no control when the model has none or the Agent turns Thinking off.
- **Only the User's own Sessions have it.** Trigger runs, A2A Sessions and delegated tasks use their Agent's Effort.

## Considered Options

- **Keep refusing, as ADR-0040 did.** Rejected: its reason was that an Agent resolves the whole of a Turn. That still holds for what an Agent is, but Effort only sets how long it spends.
- **Let a Session change the model too.** Rejected: the model decides what the Agent can do, what its Instructions were written for and what it costs. See [`.out-of-scope/per-chat-model-override.md`](../../.out-of-scope/per-chat-model-override.md).
- **Include the Thinking switch and Thinking budget.** Rejected: Effort covers the need with one control.
- **A setting on the Agent that allows or blocks the change.** Rejected: it makes a change no cheaper, and the person who sets up an Agent is usually the one talking to it.
- **Allow the choice only before the first message.** Rejected: agreeing a goal at low Effort and then raising it for a long run is a main use.

## Consequences

- An Agent no longer fully determines a Turn. Effort is the one exception, and another needs its own ADR.
- Changing Effort partway through a Session can lose the Provider's prompt cache, so the next Turn re-reads the conversation at full price. It happens once per change, and ADR-0020 already accepts that for a change a person makes. The cost has not been measured.
