---
status: accepted
---

# Job settings live on the Provider beside memory extraction

A Provider's memory extraction job calls the model directly and sent no
Reasoning controls or sampling parameters, so a thinking model always thought
at its server default (#1922). We store **Job settings** on the Provider, in one
block beside `memoryExtractionModelId`, with the same fields and resolution as
ADR-0040 (an empty field sends nothing; a set value beats the job's built-in
default; Thinking, Effort and Thinking budget follow the chosen model's
Reasoning map). The pointer must name a declared Model entry, so a Reasoning map
is always reachable.

## History

Until 5.0 a second block sat beside `taskModelId` for the task model, which
wrote Transcript summaries. #2497 removed the task model; Transcript summaries
now use the Agent's own model and send no Job settings.

## Considered Options

- **Settings on the Model entry, as defaults for everything.** Rejected. An entry
  is one per concrete model id, so it cannot say "thinking on for Chats, off for
  extraction" on the same model, which is the motivating case. It would also add
  a layer under Agents and Chats and change ADR-0040's resolution rules.

## Consequences

- Reasoning resolves only once a Reasoning control the model offers is set. A
  block with none set — empty, sampling alone, or only a value kept from a model
  that offered a control this one does not — sends no fragment, not even the
  Reasoning map's `always` and `default` a turn would get, so a Provider nobody
  has touched sends its job as before. A kept value stays stored, as on an
  Agent, and applies again on a model that offers its control. Once an offered
  control is set, the block resolves exactly as ADR-0040.
- A job's built-in default, such as extraction's `temperature: 0.3`, counts as
  set sampling: it is removed from the map's fragment, so only a Temperature in
  the block replaces it.
- Output caps stay internal.
- Existing Providers whose pointer is not a declared entry keep working; the
  form flags the stale id.

## Notes

Settled while building #1922:

- The declared-entry rule is held by the form, which offers only declared Model
  entries. The API does not enforce it, because a pointer saved before this
  change must keep saving.
- A Thinking budget that is actually sent is added to the job's internal output
  cap. On OpenAI-compatible servers thinking counts toward `max_tokens`, so a
  budget at or above the cap would use up the reply. That sum is held to the job
  model's declared Max output tokens, so a job never asks for more than its
  Model entry allows; where none is declared the sum is sent as it is, and the
  vendor is left to reject it.
