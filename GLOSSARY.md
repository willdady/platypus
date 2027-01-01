# Platypus

Shared vocabulary for the Platypus codebase. Use these terms exactly when discussing the domain — don't drift into synonyms.

## Language

**Organization**:
The top-level tenant. Owns Workspaces, Providers, and member roles.

**Workspace**:
A scoped environment inside an Organization that contains Sessions, Agents, MCPs, and Skills, and sees the Providers an admin attaches to it. Owned by exactly one User within the Organization at a time; not shared between Users. The Organization, not the Owner, holds it: an Org Admin can read its Sessions and can hand it on through a **Workspace transfer**.

**Session**:
A persisted conversation in a Workspace, composed of its messages, which may hold **Alternatives**. It belongs to one **Agent**, set when it is created and never changed. A **Trigger run**'s Transcript is one too, bound to its run, read-only, and listed under that Agent's **Automated** tab apart from the Owner's own Sessions. Not a sign-in session, which Better Auth stores in its own table.
_Avoid_: Chat, conversation, thread.

**Session title**:
A name the Workspace Owner gave one of their own Sessions, stored on the Session and shown in place of the first line of its first message, after the date. A Session without a title keeps its first-line label, and Trigger runs, delegated tasks and A2A Sessions cannot be renamed.
_Avoid_: chat title.

**Turn**:
A single round of running the model: given the prior messages and a Workspace + Agent selection, produce the assistant's next streamed response. A Turn starts from a User message, a Tool approval answer, a Regenerate, or an **Automatic Turn** started when a background **Sub-Agent** task's result is waiting on an idle own **Session**. An Automatic Turn has no User message above its reply, records `automatic` on that reply, runs as the Workspace Owner with Memory, Context and Tools and with Web search following the Agent's switch, and is not regenerable. At most `MAX_AUTOMATIC_TURNS` Automatic Turns run in a row (10 by default; `0` turns them off); results wait after a cancelled or stopped last run, and after a failed Automatic Turn until a newer result or a User message arrives. Distinct from one-shot Provider executions like memory extraction.
_Avoid_: Chat turn, chat request.

**Turn record**:
The stored account of one **Turn** in the User's own **Session** or a delegated one: who asked (the User, an Automatic Turn, or a parent Agent's Turn), the message it answers, how it ended, its reply and error, whether it hit the **Output ceiling** or **Step ceiling**, its **Token usage**, and when it started and ended. An Automatic Turn's record names no message. A delegated Turn's record also names the **parent Session**, the Tool call that asked and the parent's own Turn record, which is empty when the parent is a **Trigger run** or A2A Session. It keeps the ordered chain of Agents and the originating **Trigger** that loop protection uses. A regenerate or a Tool approval answer is a new Turn with its own record, even though an approval answer continues the same reply. It is written only by the **Session run**: created when the run takes the Session, and ended in the same transaction that saves the reply and frees the Session. Its first recorded end stands. A run that ends without reporting, because Platypus restarted, has its record ended as failed and with no Token usage. It is deleted with its Session, not with the messages it names. A **Trigger run** and an **A2A Task** are the records of their own Turns, so those Sessions have none, and Sessions from before the record existed have none for their earlier Turns.
_Avoid_: turn log, run record, Turn history.

**Inbox**:
A Session's ordered list of saved messages waiting for its Agent. User entries come from the Workspace Owner, can be edited, removed or returned by **Stop** while waiting, and are delivered once as a user message in their own Turn; `steer` entries go before `queue` entries, and the next Turn waits while a Tool approval is unanswered or another run is live. A `task_result` entry is a background delegated task's result, saved in the same transaction that ends the delegated **Turn**, one for each Turn however often it is saved; it names that Turn, its Session and the requests it answers, each by the parent's Tool call, and waits while any of them is off the **Active path**; it is delivered like a `steer` entry or in the first model call of the next Turn, may start an **Automatic Turn** when the Session is idle and neither stopped, failed nor at the automatic limit, and never becomes a User message. A delegated Session has an Inbox too, which only its **parent Agent** writes to, by continuing the Session while the **Sub-Agent** works: each entry is a `steer` entry that also names the parent's Tool call and Turn record, the User and A2A clients can read but not add, edit or remove it, and it ends in exactly one of three ways: read into the running Turn, whose result then answers it too; the first of a Turn of its own when it is read too late; or not done, because **Stop**, a refused start or a Workspace transfer removed it. A2A and Trigger-run Sessions have no Inbox. Distinct from the model's **Context** and from a **Sandbox upload**.
_Avoid_: message queue, draft, outbox.

**Steering**:
The delivery of a waiting `steer` **Inbox** entry, or a waiting **Sub-Agent** task result, into a reply that is already running, before its next model call. The Agent reads a user entry as a User message between steps — after the current step and its Tool calls finish and before the next call — and the saved reply keeps a `steering-message` part where it was read, with its files held as the entry's storage references. A task result is saved as a `data-task-result` part at the same place instead, and converted to a labelled User-role message for the model saying it is a task result, how the task ended, that it is not from the User and approves nothing; its result is shown as that Agent's result wherever the Session is read later and never teaches a **User fact**. An entry is marked `delivered` in the same transaction that saves a reply containing its part; an entry the reply does not read starts the next **Turn**. A result is delivered only while a message on the parent's **Active path** records the delegated Session in its `delegatedSessions` metadata, or in the reply being written; otherwise it keeps waiting. The **Step ceiling** and time limits still apply. A reply that stops to wait for a Tool approval reads no entry while paused; a waiting entry joins it only once the User answers and it carries on. A failed read is logged and the reply carries on. **Stop** returns every user entry still `waiting`, even one just sent to the model, and a reply saved afterwards leaves it out; an entry already `delivered` stays in the reply. Regenerating a reply starts from the User message above it and leaves its steering messages out. Wherever a Session is read later, steering text counts as the User's words, in the place it was read: in **Session recaps** and **User facts**, in the excerpt from the Session just left, in past-Session search from recaps and their embeddings, and in the Transcript Tools (`readTranscript`, `readPastSession`, `readDelegatedTask`) and **Transcript summary**. A **Session**'s label still comes from its first User message, never from steering. In a delegated Session the text is the parent Agent's, not the User's, and reading it adds the asking Turn's chain of Agents to the running Turn's loop protection. A reply the User deletes, or one left out of Memory, takes its steering text with it. Distinct from a `queue` entry, which starts its own Turn.
_Avoid_: interruption, injection, mid-reply Turn.

**Artifact**:
A standalone, versioned piece of content in a Workspace — markdown, code, a Mermaid diagram, an HTML page or an SVG image — created and changed by an Agent's Artifacts Tool set and kept apart from the Session that made it. Its versions are append-only and each stores the whole content, so the latest version is its current content and any older one is readable on its own; each version records whether an Agent or the User wrote it. It records the Agent whose Tool call created it for good — unchanged by later rewrites or edits — and keeps that Agent's name even while the Agent is archived or detached. The source Session is optional: deleting that Session keeps the Artifact. Deleting the Workspace deletes its Artifacts. Not the A2A protocol's "artifact", which is a part of a Task's output and never a stored, versioned resource in a Workspace.
_Avoid_: document (that names one type), output (that names a turn's by-product), A2A artifact.

**Artifact frame**:
The sandboxed `iframe` in which an HTML or SVG Artifact runs, fed by `srcDoc` under `sandbox="allow-scripts"` with an injected Content-Security-Policy that allows only the library origins the Operator approved. It has an opaque origin, so it cannot read the User's session or reach the Platypus page, and it cannot send data anywhere. The frame is a boundary, not a place content is stored: no Artifact is ever served from a URL on the app or API origin.
_Avoid_: preview (that names the tab, not the boundary), embed.

**File part**:
A file a User attached to a message in a Session, carried alongside the message's text and persisted as a storage reference. On every Turn each File part is resolved to bytes and routed by the target model's declared capability. An image over the fixed model image cap is downscaled and re-encoded on its way to the model, with the stored original left untouched; the reduced variant is cached beside the original for later turns.
_Avoid_: attachment (an **Attachment** is the Shared-resource reference), upload (a file placed in the Sandbox is a **Sandbox upload**).

**Sandbox upload**:
A file a User placed in the Workspace's Sandbox from the **Message composer**, recorded as a part of the message. The model sees its path and size, never its bytes. Distinct from a **File part**, which is routed to the model.
_Avoid_: attachment, File part.

**Passthrough file type**:
A media type the target `(Provider, model)` pair ingests **natively**, declared per model by the Operator. Never inferred from the Provider type: models behind one Provider differ, and no vendor or proxy offers a dependable way to look a model's capabilities up. A model with none declared ingests nothing natively. A capability router, not a security allow-list: a File part outside the set is converted to text where possible, never blocked for safety.

**Extracted text**:
The plain text pulled out of a binary document (PDF, DOCX) that the target model can't ingest natively, injected in place of the File part and annotated as extracted so the loss is visible. Lossy — layout, tables and images don't survive. Distinct from an inlined text file, whose bytes are already text and are sent as-is up to the model's per-file text cap.
_Avoid_: parsed text, converted file, OCR (Platypus does not OCR).

**File-text cap**:
The most text one **File part** may add to a **Turn**, per `(Provider, model)` and set by the Operator. A file whose text runs past it reaches the model as its first part only, with a notice telling the model it was cut. Reaching it is not a refusal: a natively ingested file, an image, or a file at or under the cap is sent whole. The cut is recomputed per turn and never stored on the File part; the reply the turn produced records each cut file with its included and total character counts, and the Session renders that under the reply.

**Agent**:
A configurable preset that pins a Provider, model, Instructions, generation parameters, Tools, Skills, and Sub-Agents. A Turn runs against one Agent.

**Archived Agent**:
An Agent whose `archived_at` is set, so it is left out of the sidebar, lists, pickers and shared resolvers, and cannot start or change a Session, while its Sessions, settings, pins, avatar, Sub-Agent links, A2A endpoints and tokens stay stored. A Workspace Agent is archived and restored by the Workspace Owner; a Shared Agent by an Org Admin, only once it is detached from every Workspace and removed from every Blueprint. Archiving is refused while a Trigger uses it, while it is replying in any Session, including while it works on a delegated task, or while a task it delegated is still running. A waiting **Inbox** entry does not block archiving and starts nothing while the Agent is archived. An archived Agent still counts as using its Provider and keeps its name reserved. Archiving is "kept and hidden", not "deleted": restoring brings it back, and there is no permanent single-Agent delete.

**Detached Agent**:
A Shared Agent of an Organization that is not attached to a Workspace where it has at least one interactive, A2A or delegated Session. It appears in that Workspace's `GET …/agents?archived=true` with reason `detached`, even if the Agent is also archived, and its History stays open, while its settings appear in no Workspace response. Its Sessions there can be read, stopped and deleted, but every other write is refused. A Trigger run alone does not make it detached. Detaching is refused while the Agent is replying there or while a task it delegated is still running there; a waiting **Inbox** entry does not block it and starts nothing while detached. Attaching the Shared Agent again ends the state and makes its Sessions continuable.

**Fallback model**:
An optional second Provider and model on an **Agent**, which may name one of that Provider's **Model aliases**. Only a **Trigger run** uses it (including a **Sub-Agent** run inside one, which uses the Sub-Agent's own fallback), and only when the primary Provider cannot serve the request: it is unreachable, times out, rate-limits, errors on its own side, or refuses the credentials. It is never used for a request the primary rejected as invalid. A run that switches stays on the fallback until it ends, and every new run tries the primary first. A Turn, A2A included, never uses it, because someone is there to retry or pick another model, and switching mid-conversation would throw away the prompt cache.
_Avoid_: backup model, secondary model, failover model.

**Pinned Agent**:
An **Agent** the **Workspace Owner** has pinned in one Workspace, listed before the rest wherever that Workspace lists its Agents: marked with a pin icon in the one list on the Workspace home and in the sidebar, and under its own heading in the command menu. A pin belongs to the Workspace, not to a User: only the Owner can set or clear it, everyone with access sees it, and a Shared Agent pinned in one Workspace is not pinned in another. Detaching a Shared Agent clears its pin there. Display only; it changes nothing about how the Agent runs.
_Avoid_: favourite Agent, starred Agent (a pin is not per-User).

**Hidden Agent**:
An **Agent** the **Workspace Owner** has hidden in one Workspace, moving it from the sidebar's main list into a collapsed **Hidden** section below it. A hidden mark belongs to the Workspace, not to a User: only the Owner can set or clear it, everyone with access sees the section, and a Shared Agent hidden in one Workspace is not hidden in another. Hiding a **Pinned Agent** clears its pin, and pinning a hidden Agent clears its hidden mark. Detaching a Shared Agent clears its hidden mark there, while archiving keeps it. Unlike an archived Agent, it still works everywhere: in its Sessions, Trigger runs, delegation and A2A endpoints. Display only; it changes nothing about how the Agent runs.
_Avoid_: archived Agent, private Agent (hiding is neither archiving nor restricting access).

**A2A endpoint**:
An **Agent** made reachable to outside agents and chat platforms over A2A from one Workspace, under its own unguessable URL. Each endpoint has its own public name and description, which may differ from the Agent's own description, its own tokens (one per client), its own memory settings and a Web search limit. An Agent can have several endpoints. Every conversation through an endpoint is an ordinary **Session** the Owner can read, stop and delete, but not add to: it belongs to the client that started it, stays read-only to the Owner even after its endpoint or token is deleted, and only the client continues it. The run acts as the Workspace Owner, so a token is only as safe as the Agent's tools are narrow. Reachable only while the Organization's gate admits its Workspace and the Workspace has an Owner who is still a member.
_Avoid_: published Agent (an endpoint is not public), A2A exposure, API key (a token reaches one endpoint, not the API).

**A2A Task**:
One client message's turn in an A2A Session, as the client sees it: submitted → working → completed/failed/canceled. Its first recorded end stands, whatever later happens to its reply.
_Avoid_: job, run (a Task's run is the Session's).

**Sub-Agent**:
An Agent referenced by a parent Agent, advertised to it in a catalogue and reachable by name through the parent's one delegation Tool. Each delegated task is saved as its own **Session** of the Sub-Agent, with the **parent Session** as its parent, from the moment it starts; it holds the task and the reply, and any later request the same parent Session sends it with its reply, stores a Memory snapshot of the User facts it was given, if any, may take a **Transcript summary** once it holds enough Turns, and is read-only to the User. A parent **continues** a delegated Session by naming its id when it delegates: the request becomes the next Turn there, with that Session's history and the Sub-Agent's current settings, or, while the Sub-Agent works, waits in that Session's **Inbox** to be read into the running Turn. Only the Session that started it can, while the Sub-Agent is still assigned, and while every request made to it is on the parent's **Active path**; otherwise the parent is told why and what to do instead. An archived Sub-Agent keeps its stored link but is silently left out of the catalogue; archiving is refused while it works on a delegated task. Delegating sends the task to that Session as a message and runs a normal **Turn** there (ADR-0063), bounded by its own step ceiling and by the per-step and per-run timeouts of whoever began the chain, whose run id is its Session id. In the User's own Session the task starts in the background, not tied to the parent's abort signal or **Tool session**, keeps its **Token usage** on its own Session, and saves its result to the parent's **Inbox** in the same transaction that ends it; the parent returns at once with `started: true` and receives a result for each of that Session's Turns later as a message from Platypus, shown in the reply as that Agent's result rather than as a User message. The parent Agent is told the Session's id when the task starts and with its result; the User gets **Open session** instead. The Workspace Owner can stop one task from its row or, in their own Session with at least two running, stop every running task of the Session from the running tasks line, each without stopping the reply; the requests it had not read are named as not done in its one result. A Task cut off by a backend stop or crash ends failed rather than cancelled, saves one result with the text written so far saying it was cut off because Platypus restarted, and leaves it for the parent's next Turn; a Task the User stopped still ends cancelled. In a **Trigger run** or A2A Session the parent waits for the task and cancels it with the parent, and the parent's Token usage includes it; under a Trigger run it may also switch to its own **Fallback model**, and its work is persisted as **Run events** nested beneath the parent's delegation.

**Turn resolution**:
The phase of a **Turn** before the model request is sent: the **Tool session** is opened, Skills, Memories and **Context** are loaded, **File parts** are resolved to bytes or **Extracted text**, and the **System prompt** is rendered. Ends where the **Drive** begins, so the two are sequential and together are the whole of what a User waits for. Surfaced to Users as "Preparation".
_Avoid_: setup, initialisation, warmup, preflight.

**Drive**:
Running a resolved turn's model loop inside a registered run, through to a terminal status. Takes one of two shapes: a streamed **Turn**, which a delegated **Sub-Agent** task also is, or a headless **Trigger run**. Whichever shape, the drive owns the model invocation and its stop conditions, the succeeded / failed / cancelled decision, and recording that a run was cut short — either at the **Output ceiling** or by the **Step ceiling** stopping a loop the model meant to continue; the entry point that asked for it keeps only the result shape it hands back to its own caller.
_Avoid_: driver, run executor, generation loop.

**Session run**:
One run's hold on a **Session**, from taking it to its recorded end. At most one run holds a Session at a time, and no other run writes to it meanwhile. An interactive **Turn**, a **Trigger run** and a delegated **Sub-Agent** task each hold their own Session this way. A Session run ends once: by its own **Drive** finishing, by recovery when the run has gone silent, or, for a delegated task, by a **Workspace transfer**. In the User's own Session and a delegated one, each Session run keeps one **Turn record**. A run that has lost its hold writes nothing more and reports no end.
_Avoid_: Session lock, active run, chat run.

**Instructions**:
The free-text behaviour brief a User writes on an Agent. One input to the System prompt rather than the whole of it: it renders as the first fragment and cannot suppress the Platypus-owned fragments that follow.
_Avoid_: system prompt (that names the composed artefact), prompt, persona.

**System prompt**:
The single string Platypus composes per Turn and sends to the model, assembled from an ordered set of fragments that Platypus owns. Instructions render first and the Provider's security guardrails last; the fragments in between carry Organization, Workspace, User and Agent state. A User authors only the Instructions fragment and cannot suppress the others (ADR-0016). `FRAGMENTS` in `apps/backend/src/system-prompt.ts` is the authority on the order; `apps/docs/content/concepts/system-prompt.mdx` documents it for Users. A delegated Sub-Agent uses the same fragment list for the Agent doing the delegated task: its own Instructions (with none, Platypus tells it to complete the task it is given) and Agent identity, Organization and Workspace context, the User line saying who the run is for, the delegating run's User Context, User timezone and User facts (only when that run was given Memory, with no recaps), its own Skills catalogue, Sandbox orientation only with the Sandbox Tools, no Sub-Agent catalogue, and the Handover line straight before its Provider's guardrails last (ADR-0016, ADR-0059).
_Avoid_: prompt, preamble, prompt template.

**Provider**:
A configured connection to an AI vendor (OpenAI, OpenRouter, Bedrock, Anthropic, Google, …). Carries credentials, base URL, the enabled `modelIds`, and pointer-settings for memory extraction and embeddings. Always belongs to an Organization; a Workspace can use it only while an Org Admin has attached it, and only Org Admins create, edit, test, delete, attach or detach one.

**Header placeholder**:
A token in a Provider's custom header value that is replaced, on every request to the vendor, with a value from the work being done. The only one is `${SESSION_ID}`: the Session's id for anything done within a Session (its turns, Sub-Agents, Memories and **Transcript summary**), or the **Trigger run**'s id for a headless run — so a Session keeps one session upstream, and each Trigger run starts its own. Every request has one, so the header is always sent.
_Avoid_: header variable, header template, session header.

**Model entry**:
One model a Provider exposes, identified by the concrete model id sent to the vendor, with its optional **Model alias**, **Context window**, native file types, extracted-text cap, **Output ceiling** and **Reasoning map**. A Provider's model entries are the list Agents choose from.
_Avoid_: model row, model config.

**Model alias**:
A stable name a Provider assigns to one of its enabled models, which an Agent may select in place of a concrete model id. Repointing the alias at a different model upgrades every Agent using it at once. Provider-scoped: an alias never spans Providers, and the Provider's own pointer-settings (`memoryExtractionModelId`, `embeddingModelId`) always name a concrete model, never an alias.
_Avoid_: model alias name, model shortcut.

**Context window**:
The total token capacity of a `(Provider, model)` pair, declared by an Org Admin on the Provider's **Model entry**. Asserted, never discovered: no vendor exposes it through the model API and no standard exists, so Platypus cannot query it — and a model reached through a proxy may not have the capacity its name implies. Optional; a model without one runs normally, but its **Context occupancy** cannot be judged against anything. Unrelated to **Context** (User Context) despite the shared word.
_Avoid_: context size, token limit, max tokens (that names an output cap).

**Context occupancy**:
How full a model's **Context window** was on a single model call — the input-token count the vendor reported for it, inclusive of cached tokens. Read per **Turn** as that turn's last call, and within a **Drive** as the step just completed; either way a last value, not a running total, because the **Transcript** is re-sent in full on every call and so occupancy replaces rather than accumulates. Unknown where the Provider reports no token usage, in which case Platypus estimates nothing. Distinct from **Token usage**, which is the count of tokens billed across a turn or run and legitimately is a sum, and from **Projected occupancy**, which looks forward instead of back.
_Avoid_: context size, context usage, tokens used, running total.

**Projected occupancy**:
Where the next model call starts from: the last call's **Context occupancy** plus the output-token count the vendor reported for that same call, since the reply it produced joins the **Transcript** and is re-sent with it. Both figures are the vendor's; an unsent draft is never counted, because tokenising locally is the estimate Platypus refuses. Close to the next call's real input but not identical to it: it reads high on a turn whose reasoning tokens were billed as output and then not re-sent, and low by whatever the next message turns out to be. Shown wherever a reader is about to send — the message composer's meter — and used to gate **Tool-result clearing** on a turn's first call, before that turn has reported anything of its own. A retrospective display of a finished run shows plain **Context occupancy** instead, which is why a **Trigger** run's stats and the composer meter legitimately differ.
_Avoid_: estimated occupancy, projected usage, next-turn tokens.

**Transcript**:
The **Active path** of a **Session**, held as its record and re-sent to the model in full on every **Turn** and on every step within one. Distinct from what a single model call receives, which may be narrower — see **Tool-result clearing** and **Transcript summary** — and from the **System prompt**, which is composed per turn rather than accumulated.
_Avoid_: history, conversation, message log, context (which already carries three other meanings).

**Transcript summary**:
A durable condensation of a **Session**'s older **Transcript**, written by the Agent's own model and stored against the message that ends the stretch it covers, so a model call can receive it in place of those messages. The stored **Transcript** never changes and no message is written or removed: the summary is applied when a turn is sent, as a labelled leading part of the first message kept verbatim, and never as a message of its own or in the **System prompt**. Action that produces one: **compaction**. A summary is usable only while the stretch it covered is still exactly what the **Active path** holds — a Delete inside that range makes it unusable and the next one up, or none, is used instead. Taken after a turn finishes once **Projected occupancy** reaches the trigger, or before one starts at the backstop; models with no declared **Context window** use a character budget — except after a turn the vendor refused as too long, which takes one whatever the window — or on demand when the User sends `/compact`, which keeps no turn verbatim and needs no window; and only for **Turns** — a **Trigger run** keeps a Transcript but never takes a summary. A delegated Session takes one by the same two automatic triggers, but not by `/compact`, because it is read-only. Its divider's expanded panel shows the model that wrote the summary and the input and output tokens the pass used; those belong to no turn's **Token usage**.
_Avoid_: compaction (name the action, not the artifact), context summary, memory (that is the **Memory** feature), pruning, truncation.

**Active path**:
The one line of messages through a **Session**, from its first message to the one currently selected, choosing a single **Alternative** wherever a message has several and leaving out any message the User deleted. What a User reads, what a **Turn** continues, and what every background reader of a Session — its label, its **Memories** — works from.
_Avoid_: branch, thread, current conversation.

**Alternative**:
One of the messages that follow the same message in a **Session**, or that all open it — a different message from the User at that point, made by editing, or a different response from the assistant, made by regenerating. Never destroyed by the edit or regenerate that supersedes it; the User moves between Alternatives, and the one they land on becomes part of the **Active path**.
_Avoid_: version (reads as a release), branch, sibling, variant, revision, draft.

**Tool-result clearing**:
Replacing the content of an older tool result in what a model call receives, leaving the tool call itself and the stored **Transcript** untouched. Bounds what one model call receives by retention rather than by condensation, so a cleared result is plainly absent to the model instead of silently condensed — and it is the cheap first try, taken at a lower **Projected occupancy** than a **Transcript summary**. Engages based on the declared **Context window** or a character budget if none is declared. Only results eligible for clearing are removed — a core tool core knows to be read-only, or an MCP tool carrying a **Read-only hint**. A tool that has said nothing about itself is treated as one that writes. Once engaged it moves the survivor boundary in fixed batches rather than by one result on every step, and stays engaged while a reading that crossed the trigger remains on the **Active path**, because changing an earlier message discards the Provider's cached prompt prefix from that message onward.
_Avoid_: pruning, compaction (that names taking a **Transcript summary**), context editing, truncation (that names a per-call bound on a single result or reply).

**Tool-input clearing**:
**Tool-result clearing**'s sibling for writes: replacing the bulky input of an older tool call — what a file write or file edit wrote — in what a model call receives, keeping the fields that say what was written where. Same threshold, same batched boundary, same sticky engagement and the same send-time-only rule as **Tool-result clearing**, with its own count of recent calls kept. Only for a call that succeeded, since what it wrote can be read back, and only for core write tools named for it; a failed call keeps its input so the model can retry it, and no **MCP** or plugin tool's input is ever cleared.
_Avoid_: Tier 2 (that names Blueprint pointer-settings, ADR-0008), pruning, compaction.

**Tool-result truncation**:
Bounding each tool result to the text budget of the resolved model and including a notice when content is cut, as it comes back from any tool — core, plugin or **MCP**. The model-facing budget also applies when the **Transcript** is replayed. A truncated result may still be cleared later.
_Avoid_: clearing (send-time, never stored), compaction.

**Token usage**:
The tokens a **Turn** or run was billed for — the vendor's reported input and output counts folded across every model call the turn made. A sum, and legitimately one: each call is billed separately. It spans the run's delegated **Sub-Agent** runs too in a **Trigger run** or A2A Session, which may be on other models; a background task delegated from the User's own Session keeps its Token usage on its own delegated Session and does not add it to the parent reply. Distinct from **Context occupancy**, which is a single call's input count and never accumulates — on a long tool-using turn the two differ by roughly an order of magnitude. Counts only: no Provider declares what a model costs per token, so Platypus states no monetary figure anywhere.
_Avoid_: tokens used (ambiguous between this and **Context occupancy** — name which one), cost, spend, context usage.

**Output ceiling**:
The most a `(Provider, model)` pair may produce in a single reply, declared by an Org Admin on the Provider's **Model entry** and surfaced as **Max output tokens**. Unlike the **Context window** it is enforced: it is sent as the output limit on every **Turn** and delegated **Sub-Agent** run against that model. Memory extraction, the Provider's own one-shot execution against its pointer-settings, is held to that model's ceiling too: any Job settings Thinking budget is added to the job's cap before the ceiling applies. A **Transcript summary** written by the Agent's own model is held to that model's ceiling. Optional; a model without one is sent no limit at all, leaving the vendor's own default in force, which on Bedrock is far below the model's real capability. Bounds a reply, never the conversation. A cutoff is recorded and told to the reader, not treated as a failure — except on a **Trigger run** cut before it wrote any answer, which ends _failed_ since nobody is watching to notice the empty reply.
_Avoid_: max tokens, token limit, context window (that names the total capacity), output budget.

**Reasoning controls**:
The three settings that steer how much a reasoning model thinks before it answers: a **Thinking** switch, an **Effort** step and a **Thinking budget**. Carried on an Agent and on a Provider's **Job settings**, beside the sampling parameters and resolved the same way — an Agent's values apply wherever it runs. Effort uses the AI SDK's fixed scale, `minimal · low · medium · high · xhigh · max`, so a step means the same thing on every model. Each control appears only where the selected model's **Reasoning map** declares it; a model with no map shows none and is sent nothing (ADR-0040).
_Avoid_: reasoning settings, thinking mode, reasoning level.

**Job settings**:
The **Reasoning controls** and sampling parameters a Provider applies when its **Memory extraction model** runs the memory extraction job. An empty field sends nothing; a set value beats the job's built-in default. Never layered with an Agent's settings (ADR-0045).
_Avoid_: task settings, advanced settings.

**Reasoning map**:
The optional JSON an Org Admin writes on a **Model entry** that says which **Reasoning controls** the model has and what each one becomes on the wire. It maps the Thinking switch's two states and each declared Effort step to a request-body fragment, names the field a **Thinking budget** is sent under, carries an always-sent fragment for per-model extras, and gives the defaults a turn starts from when nobody chose. Only an OpenAI-type Provider in chat mode can carry one, because only that path passes raw fields through to the server; native Providers translate the same controls through the SDK instead. Platypus sends what the map says and nothing it does not say — it cannot verify that the model obeys.
_Avoid_: reasoning config, model config, extra body, template kwargs.

**Thinking budget**:
The most reasoning tokens a model may spend on one reply before it is made to answer, one of the **Reasoning controls**. An integer the model's **Reasoning map** names the wire field for; absent that field it is neither shown nor sent. Bounds thinking only — the **Output ceiling** bounds the whole reply — and Platypus does not check one against the other, since how a server counts the two is its own affair.
_Avoid_: reasoning budget, thinking tokens, budget tokens.

**Step ceiling**:
The most model calls one turn's loop may make before it is stopped, counting every round trip a tool call costs rather than the size of any one reply. Set as an Agent's **Max steps**, defaulted where none is given. Enforced as a stop condition, not an error: the run is recorded as succeeded because it did the work it was allowed to do. The last call it allows is an answer step: the model is told, in that request only, that the turn ends after it and that it must answer from what it has already gathered, naming anything it could not finish. That step counts inside the ceiling — a ceiling of one puts the instruction on the only call — so a turn still makes at most **Max steps** calls, and the instruction is never persisted or shown to later turns. Distinct from the **Output ceiling**: this one bounds the loop, that one bounds a single reply, and a "cut short" notice names which of the two it means.
_Avoid_: max steps (that names the Agent field, not the concept), iteration cap, loop limit. "Step limit" is the User-facing wording — it is what the notices say and what the docs call it — and the code names the stop after it (`stoppedAtStepLimit`), mirroring the **Output ceiling**'s own `truncatedByTokenLimit`; prefer this term when writing about the mechanism.

**Unavailable capability**:
Something a **Turn** was asked to run with and **Turn resolution** could not supply, where the turn proceeds without it rather than failing. Web search is the case that exists: the Agent's Web search is on, the Provider names a search backend that is no longer installed or that fails to start, and the reply is written with no search at all. The model is never told — telling it would have it explain an outage it cannot see — so the turn is reported to the User instead, as a notice under the reply. Reported on the outcome, not the cause: whatever the reason no tools were served, the User is told the same thing, and the Operator's log carries the specific fault. A capability the turn never asked for is not one of these, and neither is a Tool the model called and got an error back from.
_Avoid_: degraded capability, disabled capability, failed tool.

**Tool set**:
A named bundle of Tools an Agent can be granted. Either contributed by a Plugin (registered in code) or backed by an MCP server.

**Tool session**:
One Agent's Tool sets, resolved for one Turn, together with the connections opened to serve them. A delegated task's Tools are loaded once for that task under the delegated Session's id. That Tool session is independent of the parent's and closes when the task ends, even if the parent's Turn has already ended. A Tool set or Web-search backend that opens something with a lifetime registers its own close into that same one thing. A Tool set that cannot serve the turn — a factory that throws or does not return in time, an unreachable or unanswering MCP with no **Last-known tool listing** to fall back on, an MCP that rejects its credentials — costs its own Tools and no more.
_Avoid_: tool context (that is the scope handed to a Tool set factory), tool loader.

**Web tool block**:
The one presentation a reader sees for a native Provider search, a Web-search backend's `web_search` or `read_url`, and `@platypus/web-fetch`'s `fetchUrl` alike — a reader cannot tell which of them ran. Backed by a normalized result the backend computes once, server-side, discriminated by `kind: "search" | "page" | "find"` rather than by which tool produced it; the frontend renders only that shape and carries no vendor knowledge of its own. A tool the backend does not recognise as one of these — an MCP server's own `web_search`, a native search whose vendor payload it cannot read — keeps the generic Tool renderer, on the same "never guess a tool's identity from its payload" rule the block itself is built on.
_Avoid_: web search card, search result block (both name only the search case; the block also covers a page read).

**Tool call group**:
Adjacent tool calls in one Session message, shown as a single collapsible row that expands to each call in its own right. Any other part between two calls — text, reasoning, or a Sub-Agent delegation, which has interactive UI of its own — ends the group. A file the Agent offers for download is not a call row at all; it shows in a tray under the finished reply. A stored Artifact in a finished reply is not a call row either: while the reply is still being written the card shows where the call happened, and once the reply finishes the Artifact joins that tray. A failed, denied or rejected offer or Artifact write stays a call row. Display only; the **Transcript** keeps every call as it was.
_Avoid_: tool group (reads as a **Tool set**), tool run (a run is something else), batch, roll-up.

**MCP**:
A Model Context Protocol server registered at Workspace scope, or — as a Shared resource — at Organization scope. Resolves to a Tool set at Turn time.

**Last-known tool listing**:
An **MCP**'s tool definitions as its server last listed them, kept on the MCP itself and served when a **Turn** fails to reach the server — for up to a day after that last successful fetch. Keeps the tool list the model is sent unchanged across a blip, so the cached prompt survives it; a Tool served this way connects when called, and fails as unreachable if the server is still down. Not served when the server rejects the MCP's credentials: that is no blip, and needs re-authorising or new client credentials. Cleared when the MCP's URL, auth or headers are edited. For a minute after a fetch fails it is served at once, without trying the server again.
_Avoid_: tool cache (it is not consulted when the server is up), stale tools.

**Read-only hint**:
An **MCP** server's own declaration that one of its tools does not change anything — it only reads. Self-reported and unverified, which is what "hint" is doing in the name: the protocol states plainly that it may not describe a tool faithfully. Trusted in proportion to what acting on it costs, and decided per consumer rather than once for all of them (ADR-0021): enough to let **Tool-result clearing** drop a result, never enough to skip something a User would want to have been asked about. A tool that declares nothing is treated as one that writes.
_Avoid_: read-only flag, safe tool, tool safety (all three claim a verification nobody performed), annotation (that names the protocol's whole carrier, of which this is one field).

**Tool gate**:
An Extension point whose Contributions see a tool call before it runs and return a **Verdict** on it, and may also see its result before the model does and withhold that result with a **Result Verdict** (ADR-0033). A gate only gates: it never changes a call's arguments and never rewrites, redacts or annotates a result. Gates apply deployment-wide to every tool call the backend executes, in every Turn, Trigger run, A2A call and Sub-Agent run, including the delegation tool's own result. A tool the Provider executes itself never reaches a gate. A gate that throws or times out has said `ask` before a call, and has withheld the result after one, never `allow`.
_Avoid_: tool-call middleware (middleware can also transform; a gate cannot), guardrail (that names the Provider's system-prompt text), approval (that names the User's answer to an `ask`).

**Verdict**:
A **Tool gate**'s answer about one stage: on a call, `allow`, `ask` or `deny`, optionally with a reason; on a result, a **Result Verdict** of `allow` or `deny`, optionally with a reason. Several gates combine to the most restrictive answer. On a call, `deny` is final, and `ask` puts the call to the User only in a top-level Turn — it is `deny` in a Trigger run, an A2A call or a Sub-Agent run, because there is no one there to answer. A denied call reaches the model as a tool error carrying the reason, and the run continues. On a result there is no `ask`, because the tool already ran: a denial withholds the result entirely, so the model, the Session and the Run timeline see only a tool error carrying the reason, while the call's side effects stand.
_Avoid_: score, confidence (a decision model's output, which a gate turns into a Verdict; core never sees it), decision.

**Skill**:
A named capability with a description, attached to an Agent. A Skill is a bundle: its instructions plus any reference files, scripts and assets that travel with them. Its instructions are loaded on demand rather than carried in the prompt, by either of two routes: the model requests it through the `loadSkill` Tool, or a User names it with a **Slash command**. Its other files are read on demand too, or, where the Agent has a **Sandbox**, copied into it so scripts can run. A Skill marked user-invocable only is left out of the catalogue the model is shown and stays reachable by the second route alone. A Skill may be installed from a GitHub repository, which records where it came from so it can be checked for updates. Lives at Workspace scope, or — as a Shared resource — at Organization scope.

**Message composer**:
Where the User writes a message to an Agent in a Session. It holds the text, files and slash commands. ADR-0064 also puts one on Home and ADR-0065 adds the Session's Effort; neither is built yet.
_Avoid_: message box, chat input.

**Slash command**:
A User naming a **Skill** from the Session input: a message whose first text part opens with `/<skill-name>`, at position 0, which is what makes one command per message a property of the grammar rather than a rule. The token stays in the message text and that text is its only carrier — no structured part rides alongside it — so the Transcript shows what was typed and an edit round-trips it. Resolution appends a `loadSkill` call and its result as a trailing assistant message, so the body reaches the model as Tool content with a Tool's provenance, never as words the User said. A name that resolves to no Skill is ordinary text, not an error.
_Avoid_: slash skill, command part (there is no part), trigger (that names the scheduled/event kind).

**Sandbox**:
A configured, isolated execution environment registered in a Workspace, providing shell and filesystem tools that operate inside it. Resolves to a Tool set at Turn time. The Sandbox interface is an Extension point: different backends (local container, remote VM, hosted sandbox-as-a-service, …) are contributed by Plugins. A Sandbox also carries workspace-default environment variables that are merged into every shell execution without transiting the model. A User can upload a file into a Sandbox from the **Message composer** (a **Sandbox upload**), or download one out of it through the Agent, without the bytes passing through the model; bytes move unaltered, up to a fixed size. The exception is `fsView`, which sends a file to the model for one turn so it can see an image or document it made; only the file's path, size and media type are kept.

**Board**:
A Kanban board scoped to a Workspace: ordered **Columns**, **Cards**, and Board-level colour-coded Labels. A shared working surface — Users and Agents read and update the same Board, Agents through the Kanban Cards and Kanban Boards Tool sets. Board activity is the source of the `card.*` **Webhook events**. Deleting a Label removes it from every Card using it; everything else on the Card survives.
_Avoid_: kanban (that names the Tool sets' category), task list, project.

**Column**:
A named stage on a **Board**; a **Card** sits in exactly one Column at a time, ordered by position within it. Crossing Columns is what `card.moved` means — a reorder within one Column fires only `card.updated`.
_Avoid_: lane, swimlane, list, stage.

**Card**:
The unit of work on a **Board**: title, Markdown body, Labels, due date, priority (none/low/medium/high/urgent), a single Assignee, and threaded Comments. Every write records who made it — a User _or_ an Agent — and an Assignee may be either. An Agent is held to the same rules as a person: only Labels the Board actually has, only Assignees who can work in the Workspace.
_Avoid_: ticket, issue, item, task.

**Card history**:
The record of how a **Card** reached its current state: an ordered, capped series of **history entries**, each naming what changed, when, and who did it — the User or Agent that made the write itself, at whatever delegation depth. Scoped to field writes addressed to one Card: a Board-level write that reshapes many Cards at once (deleting a Label) is in none of their histories, and a Comment is its own durable record rather than a history entry. Working context for whoever acts on the Card next, not an audit trail: entries roll off, and the history dies with the Card. Durable, exportable board activity is what the `card.*` **Webhook events** are for.
_Avoid_: event log, audit log, audit trail, card timeline, activity feed.

**Trigger**:
A saved automation that runs an Agent unattended against a fixed Instruction — nobody watching, and no interactive Session of the User's own, though each run keeps one as its **Transcript**. One of three shapes: a **Cron Trigger**, firing on a schedule evaluated in the Trigger's own timezone and never overlapping itself — a run that comes due while its last run is still live is skipped, not queued; an **Event Trigger**, firing when a subscribed **Webhook event** occurs in the Workspace, debounced so a burst coalesces into one run, and capped per entity so no Event Trigger runs without bound against one Card or Notification; or an **Inbound Trigger**, fired by an external caller. The event's payload, or the inbound call's **Trigger inputs**, arrive above the Instruction, so the Instruction can point at them. An Agent's own writes never fire that Agent's own Event Trigger — including writes made on its behalf by a Sub-Agent, at any depth.
_Avoid_: automation, job, scheduler, webhook (that delivers events out; it runs nothing).

**One-off Trigger**:
A **Cron Trigger** that fires once and is then spent: hidden from the Workspace's Trigger lists unless asked for, never re-armed, and expiring together with its single **Trigger run** a fixed time after that run ends — whether it succeeded or not. To run it again is to create a new one. Agents and Owners create the same kind; a Workspace holds only a bounded number that have yet to fire.
_Avoid_: reminder (that is one use of it), scheduled run, ephemeral trigger.

**Inbound Trigger**:
A **Trigger** an external system fires by calling it with that Trigger's bearer token — never a **Webhook event**, and never a session. The token grants exactly "run this Agent with this Instruction", is shown to the Workspace Owner once, and always expires; only the Owner creates, edits or deletes one, in the UI, and an Agent's Trigger tools can do none of those nor read its token. The run acts as the Workspace Owner like every Trigger run, so the token is only as safe as the Agent's tools are narrow. Reachable only while the Organization's gate admits its Workspace.
_Avoid_: webhook trigger (a Webhook delivers events out), API key (the token reaches one Trigger, not the API).

**Trigger input**:
A named string an **Inbound Trigger** declares — required or optional, with a description — and a call supplies as `{ "inputs": { … } }`. A call missing a required input, naming an undeclared one or sending a non-string is refused whole; nothing is truncated or coerced. The Agent sees them with their descriptions in a labelled block above the Instruction, which refers to them by name — there is no templating.
_Avoid_: parameter, argument, payload (an Event Trigger's payload is a Webhook event's data).

**Record key**:
The one required **Trigger input** an **Inbound Trigger** may mark as identifying the record a call is about, such as an issue key. The run-rate breaker counts per value of it — with none marked it counts the whole Trigger, so no inbound run is exempt — and a call for a record that already has a `pending` or `running` run gets that run's id back, marked deduplicated, instead of starting a second Agent on it.
_Avoid_: entity id, correlation id.

**Trigger run**:
One execution of a **Trigger** — the headless shape of a **Drive**. Keeps its **Transcript** as a **Session** bound to the run, listed under the Agent's **Automated** tab, read-only apart from cancelling its run, and deleted with the run together with the files its messages stored, and is recorded under its own status vocabulary (`pending` / `running` / `success` / `failed` / `cancelled` / `suppressed` — not the Turn words), with its own stats, its own **Run timeline** and its own retention: Max runs to keep bounds the history, everything inside the run-rate breaker's window is kept so its count stays countable, and _suppressed_ rows have a budget of their own. A _suppressed_ Trigger run is a firing the run-rate breaker dropped before the Agent started, so it never ran; the row is the visible trace of the breaker tripping. Bounded by the same **Output ceiling** and **Step ceiling** as any Drive, plus the unattended-only no-progress stop: repeating the same tool call and getting the same result several times in a row ends the run as _failed_, naming the tool — distinct from a step-limit stop, which still ends _success_. A run cut at the **Output ceiling** ends _success_ if it wrote a partial answer and _failed_ if it wrote none. A run also records which of the Agent's Tool sets and MCPs loaded no tools, and why, and how many of its tool calls failed — warnings shown beside its status, never changing it: a run that went without its tools can still end _success_.
_Avoid_: trigger execution, scheduled run (ambiguous between the Trigger shapes).

**Run event**:
A durable, timestamped record of one thing that happened during a **Trigger run** — a tool call, the model streaming a tool call's arguments before it runs, a stretch of reasoning, a stretch of generated text, a delegation to a **Sub-Agent**, or a switch to the Agent's **Fallback model**. Carries what kind of thing it was, when it started, how long it took and how it ended; never what it said. No tool inputs, no tool outputs, no reasoning or message content (ADR-0023). A failed event carries a capped error string (a model-switch event carries the primary's), and nothing else carries content at all.
_Avoid_: span, trace, log entry — the first two drag OpenTelemetry's model in and these are not OTel spans; the third implies free-text and unbounded.

**Run timeline**:
The ordered sequence of a **Trigger run**'s **Run events**, nested where a **Sub-Agent** delegation opened its own run beneath the parent's. Ordered by start time, so tool calls issued in parallel read as overlapping rather than one after another. Answers where a single run's time went, and only that — comparing runs to each other is outside it by ADR-0023.
_Avoid_: trace, run log, run history.

**Webhook**:
An outbound subscription that delivers Workspace **Webhook events** to an external HTTPS URL. The action that produced the event records the owed delivery in the outbox in the same transaction, then delivery is tried right away — so a slow or failing endpoint never blocks the action. Each delivery carries an envelope (event name, timestamp, org and workspace ids, the event's `data`) and is signed with the Webhook's signing secret (HMAC-SHA256 over the raw body). Failed attempts back off and are retried by the scheduler sweep until delivered or past a maximum age of 24 hours, when the delivery is marked dropped and logged, never sent. Consumes the same event stream as an **Event Trigger** but sends it out rather than running an Agent — and is the only consumer of the `trigger_run.*` events.
_Avoid_: callback, integration, outgoing hook.

**Webhook event**:
One of the enumerated Workspace occurrences a **Webhook** subscribes to and an **Event Trigger** fires on — `card.*` and `notification.*`, one shared stream with two consumers. The `trigger_run.*` events are Webhook-only: one per **Trigger run** reaching a terminal status (`succeeded`, `failed`, `cancelled`, `suppressed`), carrying the run's outcome and never its output. An Event Trigger never sees them, so a run ending cannot start another. Like every Webhook event, delivery is owed: recorded with the state change, retried with backoff, and dropped once past its 24-hour maximum age. Payload shape varies per event: some carry the full record, others only the IDs of what changed, and a few carry both shapes (`notification.read` has a singular and a bulk form). `card.deleted` announces a **Card** deleted on its own: deleting a **Column** or **Board** removes its Cards silently, with no `card.deleted` for each.
_Avoid_: domain event, platform event; "notification" (reserved for the Notification itself).

**Notification**:
A short message an Agent posts to a Workspace's feed — the reply an unattended run leaves when there was no Session anyone was watching. In-app only: nothing is emailed or pushed. Read-state tracked per User; an Agent can edit and dismiss only the Notifications it posted itself. Posting one is granted per-Agent through the Notifications Tool set.
_Avoid_: alert, push, mention, message (that names a Session's unit).

**Plugin**:
A distributable bundle — one package, one version, one config namespace, one enable/disable switch — that the Operator installs at deploy time to extend Platypus without maintaining a fork. Runs in-process (no isolation); the trust boundary is the deployment, not an in-app install step. A Plugin makes one or more Contributions to Extension points, possibly across several points sharing one config namespace (e.g. a Sandbox backend and a Tool set on one credential block). Core Plugins ship pre-bundled; third-party Plugins are installed alongside them and loaded identically. Not hot-loaded; not a marketplace.
_Avoid_: extension (reserve for Extension point), add-on, module.

**Extension point**:
A typed slot, defined and owned by core, that a Plugin fills. The set is fixed — Plugins cannot define new ones, though core may add points (each is a purely additive, minor API bump). The Extension points are Sandbox backends, Tool sets, Web-search backends (ADR-0014) and **Tool gates** (ADR-0033); the first two shipped with the Plugin system, the other two followed it.
_Avoid_: hook, slot.

**Contribution**:
A single filling of one Extension point by one Plugin — one Sandbox backend, one Tool set, one Web-search backend, or one Tool gate. Each Contribution has a globally unique id: a core Plugin's ids stand alone; a third-party Plugin's ids are qualified by the Plugin name. A Plugin may make several Contributions.
_Avoid_: registration, extension.

**Plugin config**:
Deployment-wide configuration and credentials for a Plugin, set by the Operator at deploy time and shared across all of that Plugin's Contributions and all tenants. Distinct from per-Workspace resource settings (e.g. a Sandbox's per-Workspace config and credentials), which remain Org-Admin- and Workspace-Owner-governed.

**Session recap**:
A short plain-text account of one **Session** — its topic, decisions, outcome and open items, with names, identifiers, file names and error codes kept exact and at most about 300 words. The Memory extraction job writes one after the Session has been quiet for an hour, or at once when the Workspace Owner presses **New session** to leave it (which skips the hour rule but keeps the other rules), reading only message text on the **Active path** that is not deleted or excluded, with **Steering** text inside a reply counted as the User's words in its place and a delegated task result shown as that Agent's result, and folds a continued Session's new messages into the recap already written. If anything already read was edited, deleted or switched away from, the recap is rebuilt from the first message without it. A Session with no text reply from the Agent gets none. One per Session, stored with it and deleted with it, or deleted with every other recap in the Workspace by the Owner's **Delete all** on the **Memory** page; the same call also proposes **User facts**. Shown collapsed at the end of an open Session's **Transcript** as plain text, with no actions, and hidden once a later **Turn** starts until it is written again; it is not a message in that Session, and continuing the Session does not send it. A **Workspace transfer** keeps recaps with their kept Sessions and deletes them with cleared Sessions. The first message of a new Session of the User's own with Memory on waits up to five seconds for the previous Session's live recap to finish, and uses an excerpt from the end of that Session when it has no recap yet.
_Avoid_: memory summary, Transcript summary (that condenses part of a live conversation for the model).

**Memory**:
What an Agent remembers of prior activity across **Sessions**. It is two kinds: **User facts**, shared by every Agent in the Workspace, and **Session recaps**, private to the Agent that held the Session. While the Workspace has a memory-extraction Provider set (Memory is on) and the run qualifies, the **System prompt**'s `<memories>` block holds the Workspace's User facts and the Agent's last five recaps of the User's own Sessions in that Workspace, newest first, excluding the current Session and any Trigger run or A2A Session; for a new Session's first message, the previous Session without a recap contributes an excerpt from its end instead. It is not gated on the Agent's Tool sets. A **Session** qualifies; a **Trigger** run or **A2A** Session does so only with `includeMemories` on (default false) and gets nothing with Memory off; a delegated Sub-Agent qualifies when the run that delegated to it was given Memory and receives only the User facts — the Workspace's current ones for a background task, otherwise those that run used — fitted to its own text budget, with no recaps and no past-Session Tools. Present on every Turn but not retrieved on every Turn: a **Session** stores the content as JSON and reuses it, re-taking it only once the gap since the Session was last active — the later of the previous turn's start and that run's last heartbeat — passes the re-pin horizon, so the **System prompt** stays byte-identical while the Session is active and the Provider's cached prefix survives the **Transcript** behind it (ADR-0020). Rendering the snapshot for the model's text budget is a pure function: facts first, then recaps newest to oldest, never cutting an item, stopping at the first that does not fit, and ending with a line counting what was left out. A Trigger has no stored snapshot and reads the current content. The default off is because a firing's System prompt must not drift with interactive Session activity unrelated to it. When Memory is on, every **Agent** can search its own Agent's recaps in the same **Workspace** with `searchPastSessions` — by keyword, and by meaning when the Workspace has a **Memory embedding Provider**, with **Steering** text included in a recap and its embedding — and open the Session behind a match with `readPastSession`, except that an **A2A** Session gets only `searchPastSessions` and may reach only the User's Sessions, Trigger runs and its own token's A2A Sessions, and a delegated Sub-Agent gets neither tool. Changing the embedding model clears nothing; search uses keywords until the background job catches up. In the User's own Session with Memory on, the Agent also gets `rememberFact`, which saves a **User fact** authored `agent` with that Session's id (or replaces one authored `agent` or `job`), and `forgetFact`, which deletes named facts authored `agent` or `job`, never one the User wrote or edited, and marks every message in the current Session read in the same transaction so the job cannot learn the deleted fact again from it. Both are absent in Trigger runs, A2A Sessions, delegated Sub-Agent tasks and with Memory off. The Workspace Owner can delete every User fact and Session recap in the Workspace at once from the **Memory** page; Sessions and their messages stay, earlier messages are not read again, and a recap already being written is not saved afterwards.
_Avoid_: memory retrieval per turn (in a Session the fragment renders every turn; the retrieval does not).

**User fact**:
One short statement about the User or their ongoing work, belonging to one Workspace. Text is trimmed to 1–500 characters and at most 100 facts belong to a Workspace, whoever wrote them. A fact that differs from a stored one only in capitals, spacing, quotes or sentence punctuation is never stored twice: the stored one takes the new wording and author, except that one the User wrote stays as it is. Before adding a fact, `rememberFact` first shows the Agent the facts changed since its **System prompt** was written, and the job asks its model again when facts changed during the call. Each fact records its author — `user`, `agent` or `job` — and optionally the **Session** that produced it; deleting that Session keeps the fact and clears the link. The Workspace Owner can see, add, edit and delete facts on the **Memory** page, and editing one makes the Owner its author; an edit that matches another fact in the Workspace is refused and changes neither, while an edit that changes only its own capitals or spacing is allowed. An Org Admin who does not own the Workspace can only view them. Every Agent in the Workspace is given its User facts in the System prompt while Memory is on. The Memory extraction job learns them from unread messages the User wrote on the **Active path** of the User's own Sessions, including **Steering** text saved inside a reply (read once, with `memory_facts_read_at` marked on the message holding it), in the same call that writes a **Session recap**; a delegated task result is never a User message and never teaches one; Trigger runs and A2A Sessions never create, change or remove one. In the User's own Session with Memory on, the Agent can also save or replace a fact with `rememberFact` and delete facts with `forgetFact`; both touch only facts authored `agent` or `job`, never one the User wrote or edited. The job may change only facts authored by `agent` or `job`, never one the User wrote or edited, and stops adding at the Workspace limit; `rememberFact` at the limit refuses and lists facts authored `agent` or `job` it could replace instead. Deleting a fact marks every message in its linked Session read in the same transaction, so a later recap rebuild does not bring it back; `forgetFact` also marks every message in the current Session read. The Workspace Owner can also delete every User fact and Session recap in the Workspace at once from the **Memory** page; Sessions and their messages stay, earlier messages are not read again, and only messages sent afterwards are remembered. A **Workspace transfer** deletes every User fact, whether or not history is kept (ADR-0060 narrows ADR-0035). Distinct from **User Context**, which the User writes about themselves; where a User fact and User Context disagree, User Context wins.
_Avoid_: memory item, user memory, fact (unqualified).

**Context** (User Context):
Free-text notes a User attaches on their profile as **About me**, rendered into the system prompt. The Workspace's own text is its **About this Workspace** field and the Organization's is its **About this Organization** field. Nothing to do with the model's **Context window** — the word carries both meanings and they are never interchangeable.

**User timezone**:
The IANA zone a User sets on their profile, which Agents and Triggers read on that User's behalf — the Owner's on a headless or A2A run. Set, it is stated in the **System prompt** and is the zone the time Tools report in and an Agent-created Trigger is scheduled in. Unset, the model is not told a zone and those Tools fall back to the deployment default (`TIMEZONE`, else `UTC`).

**Operator**:
The actor who controls a Platypus deployment — process environment, compose files, and infrastructure. Equivalent to the platform super-admin (`user.role = "admin"`), who has Org Admin rights in every Organization but cannot act as Workspace Owner in a Workspace someone else owns. Installs and enables Plugins and sets their deploy-time Plugin config, and declares deployment-time allowlists (e.g. the eligible Docker Sandbox networks) that bound what an Org Admin can configure in-app.
In the app, the Operator manages deployment-wide user accounts under **Instance administration**.
_Avoid_: sysadmin, root, host owner.

**Org Admin**:
A User with the `admin` role in an Organization. Configures credential- and reach-bearing resources (Providers, Sandboxes, MCPs) and may grant a Workspace Owner self-management of MCP servers only.
_Avoid_: organization owner.

**Workspace Owner**:
The single User who owns a Workspace. Always manages composition (Agents, Skills, Sessions); manages the credential- and reach-bearing resources an Org Admin has delegated to it — Owner-managed MCP servers — and can never add, edit or delete a Provider. Assigned by an Org Admin at creation and changed only by a **Workspace transfer**.
_Avoid_: workspace user, member.

**Workspace transfer**:
The Org-Admin action that makes another member of the Organization the **Workspace Owner**, with or without the Workspace's history. Nothing that acts as the Owner carries across: Triggers are switched off and tokens revoked.
_Avoid_: handover, reassignment, ownership change.

**Scoped resource**:
An Agent, Skill, or MCP whose row lives at exactly one scope — a Workspace _or_ the Organization, mutually exclusive (the dual-scope shape). Resolved relative to a Workspace it yields a `(row, scope)` pair: Workspace-scoped rows are visible directly; Organization-scoped rows are visible only where an **Attachment** exists, and are locked against Workspace-surface mutation. A **Provider** is always Organization-scoped, so it is visible in a Workspace only through an Attachment; the **Shared resource** is the Organization-scoped case of a Scoped resource.
_Avoid_: dual-scope entity, polymorphic resource.

**Shared resource**:
An Agent, Skill, MCP, or Provider defined once at Organization scope and _referenced_ (not copied) by Workspaces. A single source of truth: edited only by Org Admins, surfaced as locked to Workspace Owners. A Shared resource may only reference other Shared resources — sharing is always explicit and per-resource, never implicit. When an attach would also attach what an Agent needs, the Org Admin sees the list before confirming, and a Blueprint lists those extras under **Also attaches**.
_Avoid_: org agent, global agent.

**Attachment**:
The explicit reference that makes a Shared resource appear inside a Workspace. A Shared resource shows up in a Workspace's lists only where attached; an Org Admin manages every Shared resource regardless of Attachment via the Organization surface. Attaching a Shared Agent also attaches what it needs — its Provider, its Fallback model's Provider, its Skills, MCP servers and Sub-Agents, plus everything those Sub-Agents need — after showing the list and confirming it; applying a Blueprint attaches its Agents' needs at that moment, with the form listing the extras under **Also attaches**. Detaching the Agent later leaves those Attachments in place.

**Promote**:
The Org-Admin action that re-scopes a Workspace-private resource to Organization scope, turning it into a Shared resource and auto-attaching its origin Workspace. The resource becomes Org-Admin-governed.

**Detach**:
Removing a Shared resource's Attachment from one Workspace. The Shared resource itself, and its Attachments to other Workspaces, are untouched. Detaching a Shared Agent keeps its Sessions in that Workspace read-only, clears its pin and A2A endpoints there, and is refused while it is replying in that Workspace.
_Avoid_: delete, unshare, remove (for a Shared resource).

**Clone**:
Making an independent, Workspace-owned copy of an Agent or a Trigger, with no link back to the original. A Shared Agent can be cloned into a Workspace; the copy leaves out any Sub-Agents, Skills and Tool sets not attached there. A cloned Trigger starts disabled, and a cloned Inbound Trigger has no token until the Owner issues one.
_Avoid_: duplicate, copy, fork.

**Blueprint**:
A named, Organization-scoped macro that, applied to a Workspace, both creates the Attachments for a chosen set of Shared resources (Tier 1) and sets the Workspace's pointer-settings — memory Providers and a default Context (Tier 2) — in one step. Run once at provisioning (or re-run on demand), never a live link. A Tier 2 Provider must also be one the Blueprint attaches. Editing a Blueprint affects only later applications; already-provisioned Workspaces are unchanged. The primary tool for provisioning a ready-to-use Workspace during onboarding.
_Avoid_: template, policy, group.

**Invitation**:
An Organization's record of the decision that one named person may hold an account and join it, carrying an optional Workspace name and an ordered set of Blueprints. Redeemable exactly once, before it expires; redemption or acceptance joins the person to the Organization and provisions their Workspace.
_Avoid_: invite request, membership request, allowlist entry.

**Invitation link**:
The single-use URL that redeems an Invitation, bearing a token minted with it. Held by whoever the Invitation's sender passes it to — the link, not the address on the Invitation, is what binds a redemption to it.
_Avoid_: magic link, signup link, activation link.

**Sign-up**:
Creating an account through the public form, reached from the sign-in page's **Sign up** link — as opposed to redeeming an Invitation link. Open by default; the Operator closes it deployment-wide with `REQUIRE_INVITATION_TO_SIGN_UP`, after which an Invitation link is the only way an account comes into existence.
_Avoid_: registration, self-registration.

## Relationships

- An **Organization** has many **Workspaces**.
- A **Workspace** has many **Sessions**, **Agents**, **MCPs**, **Skills**, **Boards**, **Artifacts**, **Triggers**, **Webhooks**, **User facts**, and **Notifications**, and zero-or-one **Sandbox**.
- A **Session** is produced by a sequence of **Turns**.
- A **Session**'s messages form a tree: each message follows exactly one parent, or opens the Session, and messages following the same parent — or all opening it — are **Alternatives**. Exactly one path through it is the **Active path**, and that path is the **Transcript**.
- A **Turn** runs in two sequential phases: **Turn resolution** assembles what the turn needs, then the **Drive** runs the model loop. A slow turn is slow in one phase or the other, and they are attributed separately.
- A **Turn** in the User's own **Session** or a delegated one has one **Turn record**.
- A **Turn** uses an **Agent**.
- A **Turn** renders one **System prompt**, whose first fragment is the **Instructions** of the selected **Agent**.
- An **Agent** references one **Provider**, zero-or-more **Tool sets** (static or **MCP**-backed), zero-or-more **Skills**, and zero-or-more **Sub-Agents**.
- A **Provider** belongs to an **Organization**, and a Workspace can use it only while attached.
- Each model a **Provider** exposes may declare a **Context window**. A **Turn** against that model yields a **Context occupancy**, measured from the tokens the vendor reports and meaningful only where a **Context window** was declared.
- A **Turn** also yields a **Token usage**, folded across its model calls. Both come from the same vendor-reported figures and neither substitutes for the other: occupancy answers how full the window got, usage answers how much the turn was billed.
- A **Turn**'s **Context occupancy** and its reply's tokens together give the next turn's **Projected occupancy**, which is what a reader is shown before they send.
- A **Turn** sends its **Transcript**, narrowed in two ways that never alter what is stored: **Tool-result clearing** drops older clearable tool results, and a **Transcript summary** stands in for the older messages it covers. What a User reads and what the model was given can therefore legitimately differ; both are driven by **Projected occupancy** when a **Context window** is declared and a character budget otherwise, save that a turn the vendor refused as too long makes the next one take a **Transcript summary** regardless.
- A **Session** may hold several **Transcript summaries**, each anchored to an assistant message and each covering the stretch of **Active path** that ended at its anchor. The one a turn uses is the deepest whose covered stretch the **Active path** still holds exactly; a Delete inside that stretch retires it.
- Before either, **Tool-result truncation** bounds each tool result the model sees, both on delivery and replay.
- Each model a **Provider** exposes may also declare an **Output ceiling**, which a **Turn** — or a **Sub-Agent** run — against that model is generated under. Independent of the **Context window**: one bounds the reply and is enforced, the other describes the whole capacity and is not.
- Every **Turn**, **Sub-Agent** run and **Trigger** run also drives under a **Step ceiling**, which bounds the loop rather than any one reply. Both ceilings can cut a turn short, and each records which one did, so the notice a reader sees names the limit that applied.
- A **Board** owns its ordered **Columns**; a **Card** lives in exactly one **Column** at a time. Moving a Card between Columns is what `card.moved` names — a reorder within one Column fires only `card.updated`.
- A **Board** write and a **Notification** post emit **Webhook events**. The stream has two consumers: an **Event Trigger** runs an Agent inside Platypus in response, a **Webhook** delivers the event to an external URL — and neither consumer affects the other. A **Trigger run** reaching a terminal status emits a `trigger_run.*` **Webhook event**, which has one consumer: only a **Webhook** receives it.
- An **Inbound Trigger** is the stream's opposite direction without being part of it: an external call arrives under the Trigger's token, not as a **Webhook event**, so nothing it carries reaches a Webhook subscriber or an Event Trigger's debounce.
- A **Trigger** is the headless shape of a **Drive**: its Agent runs unattended as a **Trigger run**, and a **Notification** is the reply it leaves behind when there was no Session anyone was watching.
- A **Turn** may also record an **Unavailable capability** — something it was asked to run with that **Turn resolution** could not supply. Like the **Output ceiling** cutoff it is a per-turn outcome told to the User under the reply, and unlike it, it is known before the model is ever called.
- An **Agent**, **Skill**, or **MCP** is a **Scoped resource**: its row carries either an `organizationId` or a `workspaceId`, never both. A **Provider** is always Organization-scoped. Resolved relative to a **Workspace**, an Organization-scoped resource is a **Shared resource**, visible only through an **Attachment**; a Sandbox-backed **Tool set** instead rebinds to the invoking **Workspace**'s **Sandbox** at Turn time.
- A **Blueprint** names a set of **Shared resources** and, applied to a **Workspace**, creates their **Attachments** in one step.
- **Workspaces** are created only by **Org Admins** — directly, or auto-provisioned for a member when they accept an invitation. An invitation carries an ordered set of zero-or-more **Blueprints**; on accept they are applied to the new Workspace in order (Attachments union; later Blueprints win on any single-valued pointer-setting). Members do not create their own Workspaces.
- An **Invitation** is redeemed through its **Invitation link**, which creates the account and joins the Organization in one act; a person who already holds an account signs in and accepts through the same link. Only the **Operator** can also accept one in-app. Where the Operator requires invitations, redemption is the only way an account comes into existence — admission is the **Operator**'s to constrain, never an **Org Admin**'s to widen.
- Authority over configuration runs **Operator** → **Org Admin** → **Workspace Owner**; each tier is bounded by the tier above it.

## Example dialogue

> **Dev:** "When the user sends a message with an **Agent** selected, what runs?"
> **Domain expert:** "A **Turn**. The turn resolves the **Agent**'s **Provider** and model, loads its **Tool sets**, **Skills**, and **Sub-Agents**, renders the system prompt with any **Memories** and **Context**, and streams the model's reply."
> **Dev:** "And where does a **Session**'s label come from?"
> **Domain expert:** "Nowhere stored: it is worked out from the date the **Session** was last active, or the date it was created if it has had no **Turn**, and the first line of the User's first message on its **Active path**, with the first file's name when there is no text."
