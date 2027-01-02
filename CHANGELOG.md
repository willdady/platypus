# Changelog

## [5.2.0](https://github.com/willdady/platypus/compare/v5.1.0...v5.2.0) (2027-01-02)


### Features

* **frontend:** redesign the Skill and Trigger cards ([#2781](https://github.com/willdady/platypus/issues/2781)) ([2830cc3](https://github.com/willdady/platypus/commit/2830cc399aa03ce815996106e74b0ddf74ae9167))
* **frontend:** show an Agent's Sub-Agents as avatars ([#2777](https://github.com/willdady/platypus/issues/2777)) ([8547db1](https://github.com/willdady/platypus/commit/8547db1814c751d8fb9a6f4b81beef4d8dc3909d))
* **frontend:** show the model on Agent cards and polish Agent avatars ([#2780](https://github.com/willdady/platypus/issues/2780)) ([b701f97](https://github.com/willdady/platypus/commit/b701f971be33a68e69148361676813760e942fa5))
* give each Agent a default avatar colour ([#2766](https://github.com/willdady/platypus/issues/2766)) ([6ce317d](https://github.com/willdady/platypus/commit/6ce317d09222727aa061cb0a986d2506e89041af)), refs [#2762](https://github.com/willdady/platypus/issues/2762)
* open the last-used Workspace and switch across Organizations ([#2778](https://github.com/willdady/platypus/issues/2778)) ([782e8f7](https://github.com/willdady/platypus/commit/782e8f72c9335c206d02ed98692aa118cf03adca))
* rename a Session ([#2768](https://github.com/willdady/platypus/issues/2768)) ([2dcb151](https://github.com/willdady/platypus/commit/2dcb151e44057e0425764df761696c241dd80150)), refs [#2754](https://github.com/willdady/platypus/issues/2754)


### Bug Fixes

* **backend:** check the caller's role in the same transaction as a member change ([ba63d25](https://github.com/willdady/platypus/commit/ba63d2519d772abe89c8c872f1af28c5c57c0307))
* **backend:** keep a tool's read-only label with the tool it describes ([c502e5f](https://github.com/willdady/platypus/commit/c502e5fb4a9d9f18f3ab568fe8d79b551bb7d7f1))
* **backend:** read files and Sandbox uploads in transcript summaries ([#2776](https://github.com/willdady/platypus/issues/2776)) ([158f250](https://github.com/willdady/platypus/commit/158f250fda4b7924a92e3f83f3e83f1905a0623c))
* **backend:** save Triggers and A2A endpoints under the Workspace lock ([68f66ec](https://github.com/willdady/platypus/commit/68f66ecfa35501f8415742e7357cf76a0c90e06f))
* **frontend:** keep a card's name visible beside its badges on a phone ([#2782](https://github.com/willdady/platypus/issues/2782)) ([abb4c0b](https://github.com/willdady/platypus/commit/abb4c0b26ed4768ad16ea77fe2f21035c675fdd2))
* **frontend:** show a new Session in the tray once its reply streams ([#2775](https://github.com/willdady/platypus/issues/2775)) ([b30eb37](https://github.com/willdady/platypus/commit/b30eb37f797f68ffee34b8de2efab1afcb7910cb))
* **frontend:** show images in Markdown and diagrams only from Platypus's own storage ([9e27031](https://github.com/willdady/platypus/commit/9e2703175b6dc6942216669a84f1c5844e9cfb83))
* let drizzle-kit prompts take keyboard input ([152f528](https://github.com/willdady/platypus/commit/152f5281d554868376b8a99aff77b5a2a06d2588))

## [5.1.0](https://github.com/willdady/platypus/compare/v5.0.0...v5.1.0) (2027-01-01)


### Features

* **frontend:** use the reference picker for Skill Agents ([#2748](https://github.com/willdady/platypus/issues/2748)) ([db7d610](https://github.com/willdady/platypus/commit/db7d6109bf707a6e59a36cea63a2ee1c62023136))


### Bug Fixes

* **backend:** accept an invitation only through its own link ([113a840](https://github.com/willdady/platypus/commit/113a840da55c38474e27d3ea9cd876b943e923c8))
* **frontend:** add missing icon button tooltips and unify hover delay ([#2746](https://github.com/willdady/platypus/issues/2746)) ([5e33886](https://github.com/willdady/platypus/commit/5e338867d34c26a3377c3ee915755641ec9f127d))
* **frontend:** fix Session tray border, counts, and phone top bar and focus ([#2745](https://github.com/willdady/platypus/issues/2745)) ([095230f](https://github.com/willdady/platypus/commit/095230fd40753a6262b5be7d6e1f18c1b481ad74))
* **frontend:** name the Agent in the message composer's placeholder ([#2765](https://github.com/willdady/platypus/issues/2765)) ([2687d2a](https://github.com/willdady/platypus/commit/2687d2adaf7e62036a784e72023eaa19f7f30e59))
* **frontend:** omit duplicate thinking header for a single thought ([#2742](https://github.com/willdady/platypus/issues/2742)) ([dc901e7](https://github.com/willdady/platypus/commit/dc901e76d8775fa9c9a26db4cf4d09f4c9abb04d))
* **frontend:** uncover the drag handle, widen the agents sidebar, and keep tooltips static ([#2747](https://github.com/willdady/platypus/issues/2747)) ([e671b9a](https://github.com/willdady/platypus/commit/e671b9a76959dd0179f8e6d1c15c613974dc7c04))

## [5.0.0](https://github.com/willdady/platypus/compare/v4.13.0...v5.0.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* Back up the database and stored files, then read the upgrade guide before upgrading: https://docs.platypus.chat/self-hosting/upgrading. Restoring the previous image tag does not undo the upgrade. Upgrading permanently deletes every Chat that has no Agent, or whose Agent was deleted, with its messages and stored files. Conversations run only against an Agent: the message box has no model or Agent picker, and a request that sends providerId, modelId or per-Chat model settings is refused.
* A Session cannot switch Agent; a Turn that names another Agent is refused with 409. Existing conversations stay with the Agent they last used.
* Chat titles, renaming, title search and Chat pins are gone, and every stored title is dropped. Pin Agents instead.
* The /chat API paths are now /sessions, chatId is now agentSessionId, sourceChatId is now sourceAgentSessionId, and the chats Tool set and listChats Tool are now sessions and listSessions. The tables chat, chat_message and chat_summary are now agent_session, agent_session_message and agent_session_summary. Old app links redirect; nothing else is aliased, so update scripts, log searches and Instructions that use the old names.
* Every Workspace Provider becomes an Organization Provider that Org Admins control, and Workspace Owners can no longer add, edit, test or delete Providers. Any Organization member can read a Provider's name and non-secret settings through the API. To keep a personal key out of the Organization, move everything that uses it to another Provider, delete it before upgrading and revoke the key with the vendor.
* DELETE on an Agent is removed from the API; use PUT and DELETE on its /archive path to archive and restore it. The archiveAgent Tool replaces deleteAgent. Only the Workspace Owner can archive a Workspace's Agents; an Org Admin who doesn't own the Workspace can no longer remove them. An A2A endpoint whose Agent is archived answers 404 until the Agent is restored.
* Upgrading deletes daily Memory summaries, with their embeddings, without converting them. User facts start empty and are learned only from messages sent after the upgrade; recent Sessions still get a recap. The Memory Tool set and Memory Summary Retention are gone; Agents get past-Session search on their own while Memory is on.
* Delegating no longer holds up the parent Agent's reply. When a task ends, the Agent can write an automatic reply, billed like any other Turn. It writes at most 10 in a row; set MAX_AUTOMATIC_TURNS to change that, or to 0 to turn automatic replies off.
* The Search toggle in the message box and the Web search switch on Triggers are gone. An Agent starts with Web search on only if it has Triggers and all of them had it on, so some Triggers and A2A endpoints stop searching until you turn it on for their Agent. The upgrade guide has a query that lists the affected Triggers; run it before upgrading.
* Every Agent now sends Tools, so its model or server must accept them; vLLM needs its tool-calling flags and Ollama needs a model with tool support. The Math Conversions and Identifiers Tool sets are removed with no replacement.
* The Task Model, its Job settings and the Task Model Provider are gone. Summaries are billed to the Agent's own model.
* Upgrading deletes every User's per-Workspace context. Copy any you want to keep before upgrading. Global contexts are kept.
* The Workspace Owner can read, stop and delete a Session that an A2A client started, but can no longer continue or change it; the API refuses it with 409.
* An Agent's Input placeholder is removed and saved text is lost. A request that sends inputPlaceholder is refused.
* A Provider request that sends embeddingDimensions is refused.
* MEMORY_EXTRACTION_INTERVAL_MS, SCHEDULE_SCHEDULER_INTERVAL_MS, TRIGGER_BREAKER_WINDOW_SECONDS, TRIGGER_BREAKER_SUPPRESSED_RUNS_TO_KEEP, INBOUND_TRIGGER_MAX_BODY_BYTES, A2A_MAX_BODY_BYTES and A2A_MAX_CONCURRENT_STREAMS no longer have any effect and are fixed at their former defaults.
* Detaching a Shared Agent from a Workspace is refused with 409 while the Agent is replying there, a task it delegated there is running, or a Trigger in that Workspace uses it.

### Features

* archive Agents instead of deleting them ([#2539](https://github.com/willdady/platypus/issues/2539)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* ask for a Context window when adding a model ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* attach what a Shared Agent needs along with it ([#2695](https://github.com/willdady/platypus/issues/2695)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* **backend:** limit a Session to 10 unfinished delegated tasks ([#2732](https://github.com/willdady/platypus/issues/2732)) ([59fc750](https://github.com/willdady/platypus/commit/59fc750bb5f7aa5efaf5c3546c3b93941414c24a))
* **frontend:** explain what deleting memory does to existing Sessions ([#2733](https://github.com/willdady/platypus/issues/2733)) ([feb95a0](https://github.com/willdady/platypus/commit/feb95a04f15e36ad5c9795b989755e47515a4667))
* **frontend:** list pinned Agents first in one list, each marked with a pin ([#2729](https://github.com/willdady/platypus/issues/2729)) ([a3392cd](https://github.com/willdady/platypus/commit/a3392cd69bf3bbb15073d8fb084e3282c3524295))
* **frontend:** move the Board switcher and Board settings into the top bar ([#2728](https://github.com/willdady/platypus/issues/2728)) ([c02f91a](https://github.com/willdady/platypus/commit/c02f91aa4dc68390b063fe44981e3ade22a2ecb1))
* **frontend:** show each page's icon before the Boards, Artifacts and Memory headings ([#2730](https://github.com/willdady/platypus/issues/2730)) ([0dfe6a5](https://github.com/willdady/platypus/commit/0dfe6a5a900f1bb7fd9510bc4541ae01e4b5a69c))
* give delegated Agents their own Skills and full context ([#2582](https://github.com/willdady/platypus/issues/2582)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* give every Agent the time without a Tool set ([#2690](https://github.com/willdady/platypus/issues/2690)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* hide Agents from the sidebar ([#2538](https://github.com/willdady/platypus/issues/2538)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* keep a detached Shared Agent's Sessions readable ([#2540](https://github.com/willdady/platypus/issues/2540)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* keep each Session with one Agent, and list an Agent's Sessions beside it ([#2533](https://github.com/willdady/platypus/issues/2533), [#2541](https://github.com/willdady/platypus/issues/2541)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* keep facts about the User on a new Memory page, learned from Sessions or added by hand ([#2561](https://github.com/willdady/platypus/issues/2561), [#2565](https://github.com/willdady/platypus/issues/2565), [#2569](https://github.com/willdady/platypus/issues/2569), [#2572](https://github.com/willdady/platypus/issues/2572)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* label Sessions by date and first line ([#2519](https://github.com/willdady/platypus/issues/2519)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* let a parent Agent continue a Sub-Agent or correct it while it works ([#2722](https://github.com/willdady/platypus/issues/2722), [#2723](https://github.com/willdady/platypus/issues/2723)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* let every Agent search its own past Sessions while Memory is on ([#2566](https://github.com/willdady/platypus/issues/2566)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* list Trigger runs, delegated tasks and A2A Sessions under Automated ([#2678](https://github.com/willdady/platypus/issues/2678)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* make A2A Sessions read-only to the Workspace Owner ([#2532](https://github.com/willdady/platypus/issues/2532)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* make Providers belong to the Organization only ([#2704](https://github.com/willdady/platypus/issues/2704)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* make Web search an Agent setting ([#2696](https://github.com/willdady/platypus/issues/2696)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* move your Global context to About me on your Profile ([#2673](https://github.com/willdady/platypus/issues/2673)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* queue a message while an Agent replies, or steer the reply ([#2604](https://github.com/willdady/platypus/issues/2604), [#2605](https://github.com/willdady/platypus/issues/2605), [#2606](https://github.com/willdady/platypus/issues/2606), [#2609](https://github.com/willdady/platypus/issues/2609)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* remember each Session with a recap instead of daily summaries ([#2560](https://github.com/willdady/platypus/issues/2560), [#2564](https://github.com/willdady/platypus/issues/2564), [#2567](https://github.com/willdady/platypus/issues/2567)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* remove seven tuning variables and make ALLOWED_ORIGINS optional ([#2692](https://github.com/willdady/platypus/issues/2692)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* remove the Embedding dimensions setting ([#2703](https://github.com/willdady/platypus/issues/2703)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* rename Chats to Sessions everywhere ([#2525](https://github.com/willdady/platypus/issues/2525), [#2527](https://github.com/willdady/platypus/issues/2527), [#2528](https://github.com/willdady/platypus/issues/2528)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* run delegated tasks in the background in your own Sessions ([#2608](https://github.com/willdady/platypus/issues/2608)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* save each delegated task as a Session you can open, follow and stop ([#2585](https://github.com/willdady/platypus/issues/2585), [#2586](https://github.com/willdady/platypus/issues/2586), [#2587](https://github.com/willdady/platypus/issues/2587), [#2610](https://github.com/willdady/platypus/issues/2610), [#2612](https://github.com/willdady/platypus/issues/2612)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* shorten the Agent form ([#2697](https://github.com/willdady/platypus/issues/2697)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* show a Trigger run's status, details and Stop on its Session ([#2677](https://github.com/willdady/platypus/issues/2677), [#2679](https://github.com/willdady/platypus/issues/2679), [#2681](https://github.com/willdady/platypus/issues/2681)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* shrink both Docker images ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* start a new Session from the command menu ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* talk to Agents instead of Chats, with the Workspace's Agents in the sidebar ([#2520](https://github.com/willdady/platypus/issues/2520), [#2523](https://github.com/willdady/platypus/issues/2523), [#2537](https://github.com/willdady/platypus/issues/2537)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* write Transcript summaries with the Agent's own model ([#2524](https://github.com/willdady/platypus/issues/2524)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))


### Bug Fixes

* **backend:** stop learning User facts about what the Workspace contains ([#2727](https://github.com/willdady/platypus/issues/2727)) ([dd9c69f](https://github.com/willdady/platypus/commit/dd9c69f5df8da40739c86d68cb2815a482dbcf74))
* check Session responses against their schema and use switches in the Share dialog ([#2726](https://github.com/willdady/platypus/issues/2726)) ([9a5281e](https://github.com/willdady/platypus/commit/9a5281eedc08236e8a8ea59d09b617a33bb4788b))
* downscale an oversized image on the Turn it is attached ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* draw Mermaid diagrams in the app's theme ([#2671](https://github.com/willdady/platypus/issues/2671)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* **frontend:** match loading skeletons to the loaded pages ([#2736](https://github.com/willdady/platypus/issues/2736)) ([2e7caed](https://github.com/willdady/platypus/commit/2e7caed9a168e65908c08baf361f037857a6d339))
* **frontend:** polish the top bar icons, Board switcher and column headers ([#2731](https://github.com/willdady/platypus/issues/2731)) ([2303dd0](https://github.com/willdady/platypus/commit/2303dd043282727727bfda0257a80dc9dac4f6b8))
* improve contrast and screen reader labels ([#2652](https://github.com/willdady/platypus/issues/2652)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* keep the first admin's password out of the server log ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* let an Agent read the files of a Skill its User invoked ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* open long Sessions faster ([#2640](https://github.com/willdady/platypus/issues/2640), [#2643](https://github.com/willdady/platypus/issues/2643)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* put a card back when a Board drag is cancelled ([#2542](https://github.com/willdady/platypus/issues/2542)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* refuse a Board column order that leaves columns out ([#2637](https://github.com/willdady/platypus/issues/2637)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* save a card whose assignee is no longer valid ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* save a reply as failed when its Provider returns an error ([#2719](https://github.com/willdady/platypus/issues/2719)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* send webhooks and fire Event Triggers only after the change that caused them is saved ([#2536](https://github.com/willdady/platypus/issues/2536)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* show accounts past the first 100 in Instance administration ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* show failed loads with a Retry button instead of an empty list ([#2647](https://github.com/willdady/platypus/issues/2647)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* sign a person out when an Operator resets their password ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* stop a late Tool call from timing out the next Turn ([#2705](https://github.com/willdady/platypus/issues/2705)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* stop a reply that is still being prepared ([#2635](https://github.com/willdady/platypus/issues/2635)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* stop the Artifacts page crashing when its last page empties ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))
* stop tooltips opening when you return to the browser tab ([#2616](https://github.com/willdady/platypus/issues/2616)) ([befc568](https://github.com/willdady/platypus/commit/befc568a5a997f4c8fa7784ea0d88585fa7588b3))

## [4.13.0](https://github.com/willdady/platypus/compare/v4.12.0...v4.13.0) (2026-12-24)


### Features

* **artifacts:** show which Agent created an Artifact ([#2510](https://github.com/willdady/platypus/issues/2510)) ([4c573bd](https://github.com/willdady/platypus/commit/4c573bd56f920e2e50e99b72d03a41a7f4a71a2d))
* **frontend:** create a first Agent in one click ([#2512](https://github.com/willdady/platypus/issues/2512)) ([0225425](https://github.com/willdady/platypus/commit/0225425fa493b9d900c4f64adad908a8297024e9))
* **frontend:** make the chat tray and files panel Download buttons icon-only with a tooltip ([#2478](https://github.com/willdady/platypus/issues/2478)) ([8868b80](https://github.com/willdady/platypus/commit/8868b805e84883d2378aaec749dbb2cb1d920686))
* **frontend:** mark the Task model and daily Memory settings as going away in 5.0 ([#2513](https://github.com/willdady/platypus/issues/2513)) ([1dec697](https://github.com/willdady/platypus/commit/1dec697180c8ae10607f51c1177dc8f5cdb36650))
* warn that 5.0 deletes Chats with no Agent ([#2511](https://github.com/willdady/platypus/issues/2511)) ([8e6c3f6](https://github.com/willdady/platypus/commit/8e6c3f672dadc238456ac49414a6ef80c269a177))


### Bug Fixes

* **backend:** close SSH client when workspace-root setup fails ([#2472](https://github.com/willdady/platypus/issues/2472)) ([2d249ce](https://github.com/willdady/platypus/commit/2d249ce50b198cec632a0bcd91288329f9692e63))
* correct 5.0 upgrade notices, Agent label guidance and the building docs ([#2514](https://github.com/willdady/platypus/issues/2514)) ([b9c3160](https://github.com/willdady/platypus/commit/b9c3160f6fc583a5d63e5f837de8ba65431942b6))
* **forms:** declare pre-save checks in useEntityForm so refusals toast ([#2474](https://github.com/willdady/platypus/issues/2474)) ([448cc96](https://github.com/willdady/platypus/commit/448cc9679d1a370e9fa7aeacb97724c45b351609)), refs [#2462](https://github.com/willdady/platypus/issues/2462)
* **frontend:** don't let a Chat silently lose an unavailable Agent on send ([#2517](https://github.com/willdady/platypus/issues/2517)) ([bd23955](https://github.com/willdady/platypus/commit/bd23955b115dd86fdfba26cbcee5a4de25daeee0))
* **sandbox:** don't advertise sandbox tools that failed to resolve ([#2473](https://github.com/willdady/platypus/issues/2473)) ([d89bee3](https://github.com/willdady/platypus/commit/d89bee3ad6ed1bb7f6015b0ce131a9bcad2875b5))

## [4.12.0](https://github.com/willdady/platypus/compare/v4.11.0...v4.12.0) (2026-12-20)


### Features

* **chat:** group reasoning with tool calls in Chat replies ([#2458](https://github.com/willdady/platypus/issues/2458)) ([3026750](https://github.com/willdady/platypus/commit/3026750117b51a6886a236b0146129131767deff))
* **frontend:** add Open source Chat button and tooltips to Artifact detail ([#2456](https://github.com/willdady/platypus/issues/2456)) ([f9c2d91](https://github.com/willdady/platypus/commit/f9c2d91710c370f8efe361fcae039a17d1784d3a))
* **frontend:** slide the chat side panel in and out ([#2450](https://github.com/willdady/platypus/issues/2450)) ([345caf6](https://github.com/willdady/platypus/commit/345caf6cd5d3a748b1e9e8fd1949bb8be3111ad3))


### Bug Fixes

* **backend:** stop overlapping bulk Card edits losing labels or deadlocking ([#2446](https://github.com/willdady/platypus/issues/2446)) ([bbb56f0](https://github.com/willdady/platypus/commit/bbb56f02ca51e6888428dd071064dfdd4072c23e)), refs [#2386](https://github.com/willdady/platypus/issues/2386)
* **chat:** open a chat with code blocks or images without the scroll animation ([#2448](https://github.com/willdady/platypus/issues/2448)) ([102e325](https://github.com/willdady/platypus/commit/102e32537194a99463d652d68869222e6dc3d619))
* **docs:** correct Building with Platypus docs drift ([#2455](https://github.com/willdady/platypus/issues/2455)) ([010db22](https://github.com/willdady/platypus/commit/010db22cf4b0c2b5362ab9765214c636bf042c23))
* **frontend:** keep the Artifact detail tab and version in the URL ([#2453](https://github.com/willdady/platypus/issues/2453)) ([e598783](https://github.com/willdady/platypus/commit/e59878321d2e273cadf2195586560bb53e7ff3ee))
* **frontend:** stop the Artifact split integration tests racing the slide animation ([b1d1ea6](https://github.com/willdady/platypus/commit/b1d1ea628957c5bde07838354b04847fab2781f7))

## [4.11.0](https://github.com/willdady/platypus/compare/v4.10.0...v4.11.0) (2026-12-19)


### Features

* **mcp:** OAuth client credentials grant for service accounts ([#2329](https://github.com/willdady/platypus/issues/2329)) ([e61a273](https://github.com/willdady/platypus/commit/e61a273692e49a7090396dea907e16fd0b9207aa))


### Bug Fixes

* **api:** gzip JSON answers ([#2403](https://github.com/willdady/platypus/issues/2403)) ([47f07ec](https://github.com/willdady/platypus/commit/47f07ec5b002162cf5814116873067c4d2f551a6))
* **backend:** address correctness follow-ups from [#2345](https://github.com/willdady/platypus/issues/2345) review ([#2442](https://github.com/willdady/platypus/issues/2442)) ([c954538](https://github.com/willdady/platypus/commit/c954538e1d30223d7c6de04bf78a675f8f8dbec6))
* **backend:** bind OAuth token writes to target and finish invitation revocation ([#2439](https://github.com/willdady/platypus/issues/2439)) ([01aa423](https://github.com/willdady/platypus/commit/01aa4239635e923b131c7fb7b2c124d7070f4704))
* **backend:** bound text added to turn context ([#2412](https://github.com/willdady/platypus/issues/2412)) ([b13c9a8](https://github.com/willdady/platypus/commit/b13c9a864578c40559cc1cf94b7aeaa33afb3e1a))
* **backend:** bound the outbox's lifetime and read config at delivery ([#2440](https://github.com/willdady/platypus/issues/2440)) ([6df6460](https://github.com/willdady/platypus/commit/6df6460698ba5357e7796373c7cf8269b02f17db))
* **backend:** cap tool results that include images ([#2437](https://github.com/willdady/platypus/issues/2437)) ([880206d](https://github.com/willdady/platypus/commit/880206da9c07d7b3e7bdcfc5608bb184bc960417))
* **backend:** close every Sandbox backend that is opened ([#2379](https://github.com/willdady/platypus/issues/2379)) ([f1771ca](https://github.com/willdady/platypus/commit/f1771ca54be02607b11d549abb277de521f53850))
* **backend:** close Sandbox backends when Workspace delete fails ([#2400](https://github.com/willdady/platypus/issues/2400)) ([766e271](https://github.com/willdady/platypus/commit/766e27141d58d873806aba0c79b71f6571bf74b3))
* **backend:** degrade failed transforms and cap tool-result images by kind ([#2387](https://github.com/willdady/platypus/issues/2387)) ([3341f27](https://github.com/willdady/platypus/commit/3341f277e9828ec1ed4b6dc70dc5f30262904a88))
* **backend:** deleting a Chat doesn't stop its live run ([#2372](https://github.com/willdady/platypus/issues/2372)) ([1bc37e9](https://github.com/willdady/platypus/commit/1bc37e917466d4d69c3eb50761c393364e5408df))
* **backend:** deleting a Workspace stops its live Chat runs ([#2420](https://github.com/willdady/platypus/issues/2420)) ([2010af0](https://github.com/willdady/platypus/commit/2010af000219f19df12f71cf65c1f3e6a32334f7))
* **backend:** deliver announcements durably, not fire-and-forget ([#2426](https://github.com/willdady/platypus/issues/2426)) ([e2211d6](https://github.com/willdady/platypus/commit/e2211d69d33887e53a53ae085a067d798b81eac1))
* **backend:** enforce the sandbox's documented workspace root ([#2423](https://github.com/willdady/platypus/issues/2423)) ([f1badc1](https://github.com/willdady/platypus/commit/f1badc198af89b33c0d38443346210a97e906185))
* **backend:** fence claims to their work and release held resources ([#2413](https://github.com/willdady/platypus/issues/2413)) ([aeff215](https://github.com/willdady/platypus/commit/aeff215da1f1c95306294d295f80d9f2ec0ba32a))
* **backend:** file transfer leaves the connection open ([#2371](https://github.com/willdady/platypus/issues/2371)) ([ddcc12d](https://github.com/willdady/platypus/commit/ddcc12d65f071ca8472261d749c7a83195939b79)), refs [#2362](https://github.com/willdady/platypus/issues/2362)
* **backend:** fold unreleased outbox migrations and load the backend .env for migrations ([#2445](https://github.com/willdady/platypus/issues/2445)) ([da4a27c](https://github.com/willdady/platypus/commit/da4a27c6ac8d6859af81144c9d0f1b7cee6dd1a8))
* **backend:** index stale Chat checks by Trigger run ([#2416](https://github.com/willdady/platypus/issues/2416)) ([f7ef91a](https://github.com/willdady/platypus/commit/f7ef91ad73456f12969afd3777e6e42f18a61368))
* **backend:** isolate Trigger run announcements in a savepoint ([#2435](https://github.com/willdady/platypus/issues/2435)) ([0752e7d](https://github.com/willdady/platypus/commit/0752e7d6fa58b29b0581ff80dfaa676ec2b430f1))
* **backend:** make Bedrock ambient AWS credentials an Operator opt-in ([#2436](https://github.com/willdady/platypus/issues/2436)) ([1b66ee2](https://github.com/willdady/platypus/commit/1b66ee2457c7cc80d2ba5b546892e1f497a7cff5))
* **backend:** make tool descriptions and reply paths match the code ([#2396](https://github.com/willdady/platypus/issues/2396)) ([509a985](https://github.com/willdady/platypus/commit/509a985d79fc24beefb84e28a939c9ade3202695))
* **backend:** narrow the in-use embedding guard and document the new provider refusals ([#2421](https://github.com/willdady/platypus/issues/2421)) ([3cd095a](https://github.com/willdady/platypus/commit/3cd095af4fc282d9321f0f9d1bf529710fe8680e))
* **backend:** normalise empty cron Trigger timezones on upgrade ([#2438](https://github.com/willdady/platypus/issues/2438)) ([b4fe681](https://github.com/willdady/platypus/commit/b4fe681a8eb7d774b5b7a097aeffb837495da8ce))
* **backend:** persist latest streamed reply and store files once ([#2375](https://github.com/willdady/platypus/issues/2375)) ([53134ce](https://github.com/willdady/platypus/commit/53134ce07e02b72d5072b6a45998301e11dc00e6)), refs [#2361](https://github.com/willdady/platypus/issues/2361)
* **backend:** preserve A2A Task outcomes after clean stream ends ([#2397](https://github.com/willdady/platypus/issues/2397)) ([f7c21b2](https://github.com/willdady/platypus/commit/f7c21b2e2864e1af8e8644e3b0b3fd940fcd1118))
* **backend:** preserve concurrent Kanban Card body edits ([#2382](https://github.com/willdady/platypus/issues/2382)) ([354e2f5](https://github.com/willdady/platypus/commit/354e2f5a4d675ce032cf226362bd9353b7bacf7a))
* **backend:** re-derive authorization at the point of use ([#2422](https://github.com/willdady/platypus/issues/2422)) ([8c4f75a](https://github.com/willdady/platypus/commit/8c4f75a4ff2fae6d83713a1dafdcf0bd1c9c799e))
* **backend:** reclaim trigger runs whose Chat ended or went stale ([#2378](https://github.com/willdady/platypus/issues/2378)) ([35cd218](https://github.com/willdady/platypus/commit/35cd218b25ceb36eac1fcb8669ae173c87a932ea))
* **backend:** skip debounced event triggers disabled or deleted before firing ([#2417](https://github.com/willdady/platypus/issues/2417)) ([add51aa](https://github.com/willdady/platypus/commit/add51aaebf3756d10ff83e471c3e7e1d4710b6c1))
* **backend:** stop dead consumers and bound transcript summarisation ([#2383](https://github.com/willdady/platypus/issues/2383)) ([37ec6e1](https://github.com/willdady/platypus/commit/37ec6e152b452a9c625903d28c1fdd01808f325d))
* **chat:** list each upload once with its download, and keep the Chat column width beside the files list ([#2407](https://github.com/willdady/platypus/issues/2407)) ([ae47a77](https://github.com/willdady/platypus/commit/ae47a7751b6f260c699ff7378edda547102fdb53))
* **chat:** open a long chat at its last message without the scroll animation ([#2401](https://github.com/willdady/platypus/issues/2401)) ([e5320e3](https://github.com/willdady/platypus/commit/e5320e318b4de684875869c6a194e5b2c9bb56cb))
* close the gaps found reviewing the [#2345](https://github.com/willdady/platypus/issues/2345) follow-ups ([#2443](https://github.com/willdady/platypus/issues/2443)) ([9be1c0a](https://github.com/willdady/platypus/commit/9be1c0adc9a266a8da3be7f2b00fa89900686d15))
* **docs:** state the trigger debounce is per process and the breaker is deployment-wide ([#2398](https://github.com/willdady/platypus/issues/2398)) ([6521f86](https://github.com/willdady/platypus/commit/6521f86a129d423654f46f9acc755a8d6dea7ed6))
* enforce provider capability rules consistently ([#2391](https://github.com/willdady/platypus/issues/2391)) ([e7afe3d](https://github.com/willdady/platypus/commit/e7afe3d00690dc8333909ef154d359aa04c3d119))
* **frontend:** align convention siblings for destructive colors and toggles ([#2392](https://github.com/willdady/platypus/issues/2392)) ([05f49d3](https://github.com/willdady/platypus/commit/05f49d3a99f517e5fba70223e5e58434fe815238))
* **frontend:** carry the Artifact tab, version and Files panel in the URL ([#2381](https://github.com/willdady/platypus/issues/2381)) ([e2edb31](https://github.com/willdady/platypus/commit/e2edb313b157d9cb1d5b1ef179974bd6df1073ff))
* **frontend:** make write verbs structural and unify pin/revalidation ([#2414](https://github.com/willdady/platypus/issues/2414)) ([30508d5](https://github.com/willdady/platypus/commit/30508d520dd93a8b36c7f06b9cfcdf903631c387))
* **frontend:** name the subject in the fetch-error notice title ([#2380](https://github.com/willdady/platypus/issues/2380)) ([1ec85f0](https://github.com/willdady/platypus/commit/1ec85f0e71aef06c367001317da955d8b21ac04d))
* **frontend:** restore Files count across Chats and steady list toolbars ([#2441](https://github.com/willdady/platypus/issues/2441)) ([168b2f6](https://github.com/willdady/platypus/commit/168b2f65315c548f7daa29349bd27b4973f683da))
* **frontend:** scope per-entity state and finish a turn once ([#2424](https://github.com/willdady/platypus/issues/2424)) ([c180ebe](https://github.com/willdady/platypus/commit/c180ebe82c44c01896f713f5ee86576ee10fc841))
* **frontend:** show the Context window hint as a notice above the prompt input ([#2344](https://github.com/willdady/platypus/issues/2344)) ([a95727e](https://github.com/willdady/platypus/commit/a95727e09a04a5e7855df5b67f4d2adfb7c985af))
* **frontend:** sidebar Chat list hides fetch errors ([#2370](https://github.com/willdady/platypus/issues/2370)) ([a8916b5](https://github.com/willdady/platypus/commit/a8916b5e5828a90ab8989aca1b5040d2b6a30a8f))
* **frontend:** stop FormTextField taking focus on mount unless initialFocus is set ([#2390](https://github.com/willdady/platypus/issues/2390)) ([16537ef](https://github.com/willdady/platypus/commit/16537ef3af548d2df861129209b9577952184be9))
* reject saves that name unresolvable references or malformed formats ([#2411](https://github.com/willdady/platypus/issues/2411)) ([185e011](https://github.com/willdady/platypus/commit/185e0119336ec2729ab821e33f9497afcdf0b716))
* **workspace:** Back returns to the scroll position the page was left at ([#2402](https://github.com/willdady/platypus/issues/2402)) ([7516df9](https://github.com/willdady/platypus/commit/7516df9cbdc776acde84304d3ace0a75bbd18103))

## [4.10.0](https://github.com/willdady/platypus/compare/v4.9.0...v4.10.0) (2026-12-12)


### Features

* **backend:** downscale oversized images before they reach the model ([#2338](https://github.com/willdady/platypus/issues/2338)) ([a174876](https://github.com/willdady/platypus/commit/a174876ad81dfc179dfc3aac42b2710997dead74))
* **chat:** name cut files on the reply ([#2339](https://github.com/willdady/platypus/issues/2339)) ([3ee5145](https://github.com/willdady/platypus/commit/3ee51450874e2ba7b0e8832d6887b548cf9cb970))
* **frontend:** honest invitations wording, copy link on the row, link dialog on create ([#2326](https://github.com/willdady/platypus/issues/2326)) ([a24a20b](https://github.com/willdady/platypus/commit/a24a20b3182539420f109a433af8e3c48faefe9b))
* **frontend:** move Users to Instance administration ([#2321](https://github.com/willdady/platypus/issues/2321)) ([d2f65fe](https://github.com/willdady/platypus/commit/d2f65fed3a38a584e9be0d25fe7b27ed3df23081))
* **frontend:** point file-fit notices at Upload to Sandbox ([#2336](https://github.com/willdady/platypus/issues/2336)) ([29d167e](https://github.com/willdady/platypus/commit/29d167e7e5e408d91245e13d45d2ad2e95044946))


### Bug Fixes

* **backend:** bind a User's tool-call approval to the exact call it was given for ([5405d4a](https://github.com/willdady/platypus/commit/5405d4a2a289ce349cc170e00d3d404482a0338a))
* **backend:** measure the memory pin's idle gap from the Chat's last activity ([#2335](https://github.com/willdady/platypus/issues/2335)) ([5975067](https://github.com/willdady/platypus/commit/59750678f5f9903d1e2094c67d1a187a5a34b203))
* **backend:** send an image unchanged when downscaling can't handle it, and put PNG transparency on white ([#2343](https://github.com/willdady/platypus/issues/2343)) ([1393846](https://github.com/willdady/platypus/commit/1393846a9c6f856fec0f91775cb216efc22187d3))
* **backend:** stop a run when its UI-chunk pipeline dies and log the original error ([#2337](https://github.com/willdady/platypus/issues/2337)) ([6270d62](https://github.com/willdady/platypus/commit/6270d6202d9c8a478e930fcfa3697009cfca9247))
* **frontend:** put Organization Skills imports on a second row ([#2324](https://github.com/willdady/platypus/issues/2324)) ([168462a](https://github.com/willdady/platypus/commit/168462a5dd3ecd2d19554591427655e0cb9c4cdf))
* **frontend:** send PATCH when pinning a Chat from the sidebar ([#2342](https://github.com/willdady/platypus/issues/2342)) ([d883704](https://github.com/willdady/platypus/commit/d8837047f9fe08d246a23629abc66077c8b41fd7))

## [4.9.0](https://github.com/willdady/platypus/compare/v4.8.0...v4.9.0) (2026-12-06)


### Features

* **a2a:** give an endpoint a Web search setting ([#2269](https://github.com/willdady/platypus/issues/2269)) ([bf5d314](https://github.com/willdady/platypus/commit/bf5d314f37624d558caa9b243d4df6ab1fca4a2f))
* **agents:** raise description limit to 1024 characters ([#2313](https://github.com/willdady/platypus/issues/2313)) ([1c2b969](https://github.com/willdady/platypus/commit/1c2b969f3a372fbfb6daa75f07185c9b150330c6))
* **backend:** name each tool call in an A2A Task's working status ([#2276](https://github.com/willdady/platypus/issues/2276)) ([e2abcaa](https://github.com/willdady/platypus/commit/e2abcaa84bc9362a7ccd9b7f47d57ff1e1c1a055))
* **frontend:** add a files panel to chats ([#2271](https://github.com/willdady/platypus/issues/2271)) ([43c62fe](https://github.com/willdady/platypus/commit/43c62fe21bc7e391c72b4c3587d38d6b99c02c2b))
* **frontend:** show file details in transcript attachments ([#2272](https://github.com/willdady/platypus/issues/2272)) ([7ccde04](https://github.com/willdady/platypus/commit/7ccde0489be7978fb1aace3559c41837830901b3))
* **provider:** test the embedding model from the Provider form ([ba144d9](https://github.com/willdady/platypus/commit/ba144d9b217e084807c144976e7806a7d3a0381f))


### Bug Fixes

* **backend:** cap inlined text files at the per-model text limit ([b9f27c6](https://github.com/willdady/platypus/commit/b9f27c65fb85692722bd11eb156f602fc9c5af68))
* **backend:** correct A2A Task progress updates ([#2297](https://github.com/willdady/platypus/issues/2297)) ([51fafb1](https://github.com/willdady/platypus/commit/51fafb1d07c16dfc96a1d16c0f15ccd7791d1785))
* **backend:** send JSON schemas to OpenAI-compatible chat providers ([#2292](https://github.com/willdady/platypus/issues/2292)) ([f16e89e](https://github.com/willdady/platypus/commit/f16e89e634087ac770b827350e91215f95a34334))
* **backend:** serve Agent avatars to members of the Agent's org ([#2293](https://github.com/willdady/platypus/issues/2293)) ([054f1e3](https://github.com/willdady/platypus/commit/054f1e33e40f9b032748e61ab415bb92a03be128))
* **backend:** tell the model what the Artifact frame blocks ([#2267](https://github.com/willdady/platypus/issues/2267)) ([6d155b9](https://github.com/willdady/platypus/commit/6d155b9b89c75d0a9d2f478779c2c592016a500f))
* **backend:** title chats in the language of the conversation ([#2294](https://github.com/willdady/platypus/issues/2294)) ([acc8171](https://github.com/willdady/platypus/commit/acc817154ceb871cde3c6a03bdfd5dac420bd34d))
* **backend:** validate an Agent's and Workspace's references on save ([2b84e6a](https://github.com/willdady/platypus/commit/2b84e6a24ac2d10de2a9c0290be40d3da937778e))
* **chat:** fence a turn's Chat writes to the claim its run holds ([#2315](https://github.com/willdady/platypus/issues/2315)) ([8d29da9](https://github.com/willdady/platypus/commit/8d29da9849fa69d62c220fddb3c961537acddbcc))
* describe an incomplete run timeline by either cause ([1c2b969](https://github.com/willdady/platypus/commit/1c2b969f3a372fbfb6daa75f07185c9b150330c6))
* **frontend:** align empty-state titles with the title rule ([60767b4](https://github.com/willdady/platypus/commit/60767b4d4f9f5286f79196fed5e118d96dccd819))
* **frontend:** finish a later chat run after a mid-stream terminal read ([a45de00](https://github.com/willdady/platypus/commit/a45de00b4ab7f718400438c649b478a025d911b9))
* **frontend:** finish each chat turn once ([d5f6cd7](https://github.com/willdady/platypus/commit/d5f6cd7b0f2083088e04f4cf63dfc8364ff4aeca))
* **frontend:** inset composer file compatibility cards ([6c52268](https://github.com/willdady/platypus/commit/6c52268401aa24a575647e384792514859af872e))
* **frontend:** keep notification badge solid in dark mode ([#2274](https://github.com/willdady/platypus/issues/2274)) ([91ba0d5](https://github.com/willdady/platypus/commit/91ba0d508f0f4bcf6907014a3b71a89209054fa6))
* **frontend:** move the chat files button into the top bar ([a45de00](https://github.com/willdady/platypus/commit/a45de00b4ab7f718400438c649b478a025d911b9))
* **frontend:** remove success toasts from list deletes ([#2286](https://github.com/willdady/platypus/issues/2286)) ([27fabd8](https://github.com/willdady/platypus/commit/27fabd82f1e3fbad91f485663a664e10c1615973))
* **frontend:** set noValidate on board and workspace context forms ([#2285](https://github.com/willdady/platypus/issues/2285)) ([0cfabd2](https://github.com/willdady/platypus/commit/0cfabd2ab9d56f858fe8f553d6da7ab396eea3eb))
* **frontend:** steady the chat header's files button ([#2317](https://github.com/willdady/platypus/issues/2317)) ([a464941](https://github.com/willdady/platypus/commit/a464941591cbb12f10e06533498da64ca66e3cf5))
* **frontend:** stretch composer notices and say the selection was deleted ([#2316](https://github.com/willdady/platypus/issues/2316)) ([16a943e](https://github.com/willdady/platypus/commit/16a943e5ac57971fcd04402cda95fbc2e12d6c53))
* **frontend:** use one column for Organization settings cards ([#2291](https://github.com/willdady/platypus/issues/2291)) ([a9ab4f0](https://github.com/willdady/platypus/commit/a9ab4f06f3666d2d3677ed351e99c10d4794f38d))
* **kanban:** validate card due dates as ISO 8601 ([#2314](https://github.com/willdady/platypus/issues/2314)) ([a45de00](https://github.com/willdady/platypus/commit/a45de00b4ab7f718400438c649b478a025d911b9))
* **mcp:** recheck MCP config access when finishing OAuth ([ccada70](https://github.com/willdady/platypus/commit/ccada70708abb0c2dedde2f6d358f39f03386f05))
* **runs:** let a run started during its sink's onStart finish the sink ([1c2b969](https://github.com/willdady/platypus/commit/1c2b969f3a372fbfb6daa75f07185c9b150330c6))
* **schemas:** require a region for Bedrock Provider requests ([a45de00](https://github.com/willdady/platypus/commit/a45de00b4ab7f718400438c649b478a025d911b9))
* show a Sub-Agent's notes as it works and hand back only its final answer ([#2307](https://github.com/willdady/platypus/issues/2307)) ([9608018](https://github.com/willdady/platypus/commit/9608018cec206e6501c493a404892f0ed210b884))
* **trigger:** end a run when its final event flush fails ([1c2b969](https://github.com/willdady/platypus/commit/1c2b969f3a372fbfb6daa75f07185c9b150330c6))

## [4.8.0](https://github.com/willdady/platypus/compare/v4.7.0...v4.8.0) (2026-11-28)


### Features

* **frontend:** add an Artifacts count to the workspace home ([#2265](https://github.com/willdady/platypus/issues/2265)) ([74455b1](https://github.com/willdady/platypus/commit/74455b17027a87d687a8824e8c137a5325f8534a))
* **frontend:** put Home back in the top bar on mobile ([#2263](https://github.com/willdady/platypus/issues/2263)) ([a5593c4](https://github.com/willdady/platypus/commit/a5593c4797d9bd6b8d624e57e5715ed719db3a54))


### Bug Fixes

* **frontend:** cover accepted Trigger Max Runs to Keep values ([#2262](https://github.com/willdady/platypus/issues/2262)) ([7f67bab](https://github.com/willdady/platypus/commit/7f67babf075e6a8533a3622cb2f5d9ba9284abe0))
* **frontend:** give an Artifact a gutter under its last line ([#2258](https://github.com/willdady/platypus/issues/2258)) ([7a2de38](https://github.com/willdady/platypus/commit/7a2de3847dc44f47a09a7fec952734f47fc734e5))
* **frontend:** keep the Artifact's full screen view across a refresh ([#2257](https://github.com/willdady/platypus/issues/2257)) ([21d2738](https://github.com/willdady/platypus/commit/21d27386a1ed4bfb0208590af0fac3a4e86280f6))
* **frontend:** stop the Artifact preview flashing white and round the panel's top edge ([#2264](https://github.com/willdady/platypus/issues/2264)) ([bbfa0ee](https://github.com/willdady/platypus/commit/bbfa0ee82e5e8bc41c88d293f5c5e4e9af565697))

## [4.7.0](https://github.com/willdady/platypus/compare/v4.6.0...v4.7.0) (2026-11-27)


### Features

* add the Workspace Artifacts page ([#2033](https://github.com/willdady/platypus/issues/2033)) ([c022f35](https://github.com/willdady/platypus/commit/c022f35865439d9b501a4b9e26b94b804c0c4433))
* **artifacts:** create an Artifact and open it from the Chat ([#2031](https://github.com/willdady/platypus/issues/2031)) ([7e40bff](https://github.com/willdady/platypus/commit/7e40bffacdfc518e6567baca9d54dfac7a57ee3b))
* **artifacts:** let Agents edit, read and list with versions ([#2035](https://github.com/willdady/platypus/issues/2035)) ([2cfade0](https://github.com/willdady/platypus/commit/2cfade0c3bfddc63c7534da0321490a6b0159f57))
* **artifacts:** polish the Artifact viewer ([#2040](https://github.com/willdady/platypus/issues/2040)) ([27089f0](https://github.com/willdady/platypus/commit/27089f07e65ed597305f4499ab13826d696cb0a5))
* **artifacts:** run HTML and SVG Artifacts in a sandboxed frame ([#2034](https://github.com/willdady/platypus/issues/2034)) ([380fc01](https://github.com/willdady/platypus/commit/380fc0146e2ec6b10ee1198ab68814afbfe0a79e))
* **artifacts:** upload a text file as an Artifact ([#2036](https://github.com/willdady/platypus/issues/2036)) ([37a7fd0](https://github.com/willdady/platypus/commit/37a7fd08968a7183ab1dd27bd8191e366d6605b4))
* **backend:** create Workspace versions of Shared bundled Skills ([#2167](https://github.com/willdady/platypus/issues/2167)) ([2b219a1](https://github.com/willdady/platypus/commit/2b219a12d9cbb2d79e121ffdd771396461f43e2c))
* **backend:** give the Transcript summary prompt required sections and an 8,192-token cap ([#2053](https://github.com/willdady/platypus/issues/2053)) ([c20ab87](https://github.com/willdady/platypus/commit/c20ab87671c9c72481f08a2d3592e9b58e1337f0))
* **backend:** pass the turn's abort signal to a web backend's factory ([#2172](https://github.com/willdady/platypus/issues/2172)) ([41bcf7e](https://github.com/willdady/platypus/commit/41bcf7e75a07aa703d5fdfa7562ae569da627d2e))
* **backend:** start a Chat's title alongside its reply when the title model differs ([#2065](https://github.com/willdady/platypus/issues/2065)) ([f7896e1](https://github.com/willdady/platypus/commit/f7896e1e9be6b1db17f680765dc0dc6735e078a1))
* **frontend:** add a Workspace rail, a Boards screen and move the switcher to the top bar ([#2047](https://github.com/willdady/platypus/issues/2047)) ([d2e5f80](https://github.com/willdady/platypus/commit/d2e5f8066722bfe9860b8c47e5aeb5a970b507b8))
* **frontend:** list a finished reply's Artifacts in its tray ([#2062](https://github.com/willdady/platypus/issues/2062)) ([bd9357d](https://github.com/willdady/platypus/commit/bd9357d367a33bfdd838179f112eca4dd5721592))
* **frontend:** make the Artifact panel split resizable ([#2064](https://github.com/willdady/platypus/issues/2064)) ([23f380c](https://github.com/willdady/platypus/commit/23f380c06de711400ca534685e50056af67d844c))
* **frontend:** show Artifact content while the Agent writes it ([#2032](https://github.com/willdady/platypus/issues/2032)) ([c30348c](https://github.com/willdady/platypus/commit/c30348c095eaff821e645c5eb0aead242380d212))
* render the Sandbox config form from the backend's schema ([25e3ba5](https://github.com/willdady/platypus/commit/25e3ba5c88d6ac2c0b95a31edc94f464e75a0145))


### Bug Fixes

* **artifacts:** load Markdown Artifact images from the storage base ([#2039](https://github.com/willdady/platypus/issues/2039)) ([beda459](https://github.com/willdady/platypus/commit/beda4595727bc42582d9f366b2c02971b21961a7))
* **backend:** bound the Transcript summary's user requests section ([#2060](https://github.com/willdady/platypus/issues/2060)) ([9b0d32d](https://github.com/willdady/platypus/commit/9b0d32dc57e0abb197a063d0b03450fbdf58a810))
* **backend:** cancel an A2A run by its turn, not by a cross-instance clock ([#2165](https://github.com/willdady/platypus/issues/2165)) ([c57abe2](https://github.com/willdady/platypus/commit/c57abe245c6070b40da94c5242c36e6bf01dea1b))
* **backend:** deliver A2A push notifications at least once ([#2162](https://github.com/willdady/platypus/issues/2162)) ([fdd14d2](https://github.com/willdady/platypus/commit/fdd14d2c07b0a770ba244ee175c37bdfe29e4048))
* **backend:** hold a job's output cap to the model's declared limit ([#2063](https://github.com/willdady/platypus/issues/2063)) ([e6a09c0](https://github.com/willdady/platypus/commit/e6a09c026b59d194aa441ed4f7d3300f8faee4a7))
* **backend:** hold the per-Task push-config cap under concurrent registrations ([#2163](https://github.com/willdady/platypus/issues/2163)) ([552c981](https://github.com/willdady/platypus/commit/552c981186bc4d455457991a3122c95cdb97b320))
* **backend:** keep outside writes through a fake db transaction ([d02a31f](https://github.com/willdady/platypus/commit/d02a31fc88819c084025f74849d286a36cc449d1)), closes [#2122](https://github.com/willdady/platypus/issues/2122)
* **backend:** leave room for a job call's reply in its input budget ([#2061](https://github.com/willdady/platypus/issues/2061)) ([68b47a9](https://github.com/willdady/platypus/commit/68b47a9b369b22b73d5de2651047abf978a1a8be))
* **backend:** make Run event tool names storable at record time ([#2029](https://github.com/willdady/platypus/issues/2029)) ([aadc197](https://github.com/willdady/platypus/commit/aadc1975fb3efae159d215ad102dd3e721a15758))
* **backend:** reconnect the notification listener when its socket goes half-open ([#2156](https://github.com/willdady/platypus/issues/2156)) ([4e71f69](https://github.com/willdady/platypus/commit/4e71f69493209251c30c4259126137dac4b67503))
* **backend:** warn when storable() drops a value on a key collision ([#2028](https://github.com/willdady/platypus/issues/2028)) ([27b33d9](https://github.com/willdady/platypus/commit/27b33d99f77c7ae1b93f6fe3dafebfe3102c5615))
* **docs:** correct Building with Platypus claims the 4.7.0 docs audit found ([#2249](https://github.com/willdady/platypus/issues/2249)) ([8b17723](https://github.com/willdady/platypus/commit/8b1772367827f216de4a46e62b6e0190e095adb0))
* **frontend:** delay workspace rail tooltips by 700ms ([5454552](https://github.com/willdady/platypus/commit/545455205062ac6872cc389e04d69fa2b82486d8))
* **frontend:** hide "Add provider" from users who cannot add one ([#2059](https://github.com/willdady/platypus/issues/2059)) ([69a3c18](https://github.com/willdady/platypus/commit/69a3c189acc7bf75fd1a4f7e361f5b43548a6dc0))
* **frontend:** keep a reply in flight after reloading a Chat mid-run ([#2234](https://github.com/willdady/platypus/issues/2234)) ([4a18b03](https://github.com/willdady/platypus/commit/4a18b0332fceb07c94b2b8055f5605db2bdc4d06))
* **frontend:** keep the Edit model dialog scrollable when the Reasoning map is long ([#2241](https://github.com/willdady/platypus/issues/2241)) ([6a6c4f6](https://github.com/willdady/platypus/commit/6a6c4f6eb66d35b10c398529396d78c368a5a33f))
* **frontend:** make Kanban label toggles keyboard-operable ([#2228](https://github.com/willdady/platypus/issues/2228)) ([63d4ca9](https://github.com/willdady/platypus/commit/63d4ca9416255d1835fd19554800b73d543955a5))
* **frontend:** reject duplicate provider headers ([#2000](https://github.com/willdady/platypus/issues/2000)) ([5b7018b](https://github.com/willdady/platypus/commit/5b7018bf7601c4124470d45d376421f1fb25be74))
* **frontend:** restore accessible names to remove-member selects ([#2026](https://github.com/willdady/platypus/issues/2026)) ([f1e9d0b](https://github.com/willdady/platypus/commit/f1e9d0b337d16519ee53d48abbde92eba47a9fd0))
* **frontend:** show a rejected label write and clear it on the next edit ([#2222](https://github.com/willdady/platypus/issues/2222)) ([a73a463](https://github.com/willdady/platypus/commit/a73a46335449a5bafa538ad830a1d5bcc3cf1822))
* **frontend:** show validation error on Trigger "Max Runs to Keep" ([#2242](https://github.com/willdady/platypus/issues/2242)) ([e10167f](https://github.com/willdady/platypus/commit/e10167f7be247443d9b7d3ad8938a4be32fdb8d0))
* **frontend:** surface a failed send instead of swallowing it ([#2224](https://github.com/willdady/platypus/issues/2224)) ([c65ff73](https://github.com/willdady/platypus/commit/c65ff7332a3ad4fecb63bae566478b91e823ccbf))
* **frontend:** toast on duplicate header save refusal ([#2027](https://github.com/willdady/platypus/issues/2027)) ([133ed6a](https://github.com/willdady/platypus/commit/133ed6a0234aa7d046675c8fb80aea77b9ecd781))

## [4.6.0](https://github.com/willdady/platypus/compare/v4.5.0...v4.6.0) (2026-11-21)


### Features

* Job settings for the Provider's task and memory extraction models ([#2014](https://github.com/willdady/platypus/issues/2014)) ([c1acf6c](https://github.com/willdady/platypus/commit/c1acf6c5e326d91fb215bb71af5563fc829d9259))


### Bug Fixes

* **backend:** log the error behind a failed web backend or tool set call ([#2018](https://github.com/willdady/platypus/issues/2018)) ([70e7614](https://github.com/willdady/platypus/commit/70e7614380b4d867f10a58668576f2a5a2c5f311))
* **backend:** persist Chat and Run event content holding NUL or lone surrogates ([#2020](https://github.com/willdady/platypus/issues/2020)) ([d343988](https://github.com/willdady/platypus/commit/d34398881db66ce0edfba5f485c7df4db2084862))
* **frontend:** fall back to Bot icon when agent avatar fails to load in Chat ([#1988](https://github.com/willdady/platypus/issues/1988)) ([712d5b1](https://github.com/willdady/platypus/commit/712d5b15437f53e8f48563132bfb0ee3cd8daa34))
* **frontend:** keep list footers and toolbars when a background refresh fails ([#2001](https://github.com/willdady/platypus/issues/2001)) ([9c0c05c](https://github.com/willdady/platypus/commit/9c0c05cb0fec046164550c7407a64eb69da613a7))
* **frontend:** re-render only the message whose Copy was clicked ([#2002](https://github.com/willdady/platypus/issues/2002)) ([664b466](https://github.com/willdady/platypus/commit/664b46682ce34936a48d9b618e79619e3c953aa2))
* **frontend:** reject duplicate header names in the webhook and MCP forms ([#1996](https://github.com/willdady/platypus/issues/1996)) ([363ad19](https://github.com/willdady/platypus/commit/363ad19994c3d170cf6551b6c40f1ac20a9c9a31))

## [4.5.0](https://github.com/willdady/platypus/compare/v4.4.0...v4.5.0) (2026-11-15)


### Features

* **backend:** make a Trigger run's Chat read-only ([#1964](https://github.com/willdady/platypus/issues/1964)) ([a5c442d](https://github.com/willdady/platypus/commit/a5c442d8d80c7627e8d47296ef16e93b081dae5f))
* **frontend:** edit Provider headers as name and value rows ([#1993](https://github.com/willdady/platypus/issues/1993)) ([ae35b74](https://github.com/willdady/platypus/commit/ae35b7476d87126be2604cddd0d4d85d9b303514))
* **frontend:** FormSwitchField for labelled switches ([#1972](https://github.com/willdady/platypus/issues/1972)) ([0e81411](https://github.com/willdady/platypus/commit/0e81411788e185dfc883149e2fffb561f2388748))
* **frontend:** give edit pages a fixed tab title ([#1991](https://github.com/willdady/platypus/issues/1991)) ([17de7c4](https://github.com/willdady/platypus/commit/17de7c4617c4e8f597d1582ace8f7c4c62ab7756))
* **frontend:** put admin table row actions in ⋮ menus ([#1963](https://github.com/willdady/platypus/issues/1963)) ([3612161](https://github.com/willdady/platypus/commit/3612161df89ae7896d206a0d8aac0db525c4d41c))
* **frontend:** revealable secret inputs through FormTextField ([#1973](https://github.com/willdady/platypus/issues/1973)) ([5e3f795](https://github.com/willdady/platypus/commit/5e3f79570c22b7dc796b576c635d138492200613))
* **frontend:** unify save and delete feedback across forms ([#1965](https://github.com/willdady/platypus/issues/1965)) ([8c0df2c](https://github.com/willdady/platypus/commit/8c0df2c565024587d5fa3c0fe251dc569df6ef5d))


### Bug Fixes

* correct docs claims traced against source ([#1932](https://github.com/willdady/platypus/issues/1932)) ([035c5e3](https://github.com/willdady/platypus/commit/035c5e3eceb0a2b30ee88d29c8a4f981223f959a))
* **frontend:** Backspace removes the last composer chip in display order ([#1992](https://github.com/willdady/platypus/issues/1992)) ([6a6f504](https://github.com/willdady/platypus/commit/6a6f504d72e45eb3eae156eda50be3d8ad92891f))
* **frontend:** exclude fired One-off Triggers from home count ([#1953](https://github.com/willdady/platypus/issues/1953)) ([3a895ac](https://github.com/willdady/platypus/commit/3a895aca5ca6fa382aae8e64aaeb19ee1ebab83f))
* **frontend:** keep Kanban comment drafts when the open card changes ([#1952](https://github.com/willdady/platypus/issues/1952)) ([f2aa8ec](https://github.com/willdady/platypus/commit/f2aa8ec93b1843cf71cb6043be0e52a67f65eece))
* **frontend:** keep unsaved Kanban card edits through board refreshes ([#1994](https://github.com/willdady/platypus/issues/1994)) ([1abe182](https://github.com/willdady/platypus/commit/1abe182bd196b8f4fa95bfd10d0882e3f80351be))
* **frontend:** refresh the command menu's Trigger list after delete, clone or toggle ([#1954](https://github.com/willdady/platypus/issues/1954)) ([efa2bc8](https://github.com/willdady/platypus/commit/efa2bc8a0560dfa167676380ca94451aa94ab643))

## [4.4.0](https://github.com/willdady/platypus/compare/v4.3.0...v4.4.0) (2026-11-08)


### Features

* **backend:** add Chats tool set for reading past transcripts ([#1924](https://github.com/willdady/platypus/issues/1924)) ([d2e85d1](https://github.com/willdady/platypus/commit/d2e85d1a87826086051f315629c2aef626b7f247))
* remove Chat tags end to end ([#1920](https://github.com/willdady/platypus/issues/1920)) ([394886b](https://github.com/willdady/platypus/commit/394886b38c0f9b631e31eb50865fbcadce3ee76e))


### Bug Fixes

* **backend:** delete stored files with pruned or deleted Trigger runs ([#1921](https://github.com/willdady/platypus/issues/1921)) ([0499796](https://github.com/willdady/platypus/commit/04997965ec91d2f3361734ca83a57fc469f947d5))
* close remaining building-with-platypus docs gaps ([#1928](https://github.com/willdady/platypus/issues/1928)) ([f05e843](https://github.com/willdady/platypus/commit/f05e843e680a88251f5c5a24457a61a8d3e7d990))
* correct Administering docs and clear Trigger-run files on transfer ([#1925](https://github.com/willdady/platypus/issues/1925)) ([2e44f33](https://github.com/willdady/platypus/commit/2e44f332c669a36f6f17f284285c132806b90cbd))
* **frontend:** name a clone's too-long name on the field ([#1919](https://github.com/willdady/platypus/issues/1919)) ([3458cac](https://github.com/willdady/platypus/commit/3458cac8ff7f04ced3513ed0ad328812a391c38d))
* **frontend:** stop New chat flashing the transcript skeleton ([#1926](https://github.com/willdady/platypus/issues/1926)) ([2804c88](https://github.com/willdady/platypus/commit/2804c88509d3e5ffa216ebd2a2b1a607887e1676))
* scope Chats tool file sizes and tidy clone and transfer edges ([#1929](https://github.com/willdady/platypus/issues/1929)) ([5202a30](https://github.com/willdady/platypus/commit/5202a30dc4e839c52b91a5f06f88fe5728edad92))

## [4.3.0](https://github.com/willdady/platypus/compare/v4.2.2...v4.3.0) (2026-11-08)


### Features

* **frontend:** read the Organization and Workspace rows through useOrganization / useWorkspace ([#1875](https://github.com/willdady/platypus/issues/1875)) ([c8f1fde](https://github.com/willdady/platypus/commit/c8f1fde061bc21e055ed6047fcca007f041aaed8))
* **frontend:** share one page header across settings and list pages ([#1902](https://github.com/willdady/platypus/issues/1902)) ([d6a6863](https://github.com/willdady/platypus/commit/d6a686300066028af29a822acadf0ae6964f9a08))
* keep a Trigger run's Transcript as a Chat ([#1829](https://github.com/willdady/platypus/issues/1829)) ([2db044d](https://github.com/willdady/platypus/commit/2db044dea5cbe86814cc52545e33a0f5b9113895))


### Bug Fixes

* **docs:** say a Trigger run's Transcript isn't shown in the app yet ([#1911](https://github.com/willdady/platypus/issues/1911)) ([3f6443f](https://github.com/willdady/platypus/commit/3f6443fed7be5132e6a19484a8dedc62300a5e6b))
* **frontend:** align empty and error states with list conventions ([#1881](https://github.com/willdady/platypus/issues/1881)) ([5f3fd1a](https://github.com/willdady/platypus/commit/5f3fd1a3cec51e98e9251b92530970026f5aeb5a))
* **frontend:** align not-found and search copy with conventions ([#1899](https://github.com/willdady/platypus/issues/1899)) ([6ae0031](https://github.com/willdady/platypus/commit/6ae0031d4d295f9f87b1d3f25aee0743e535d64d))
* **frontend:** align row action menus across Members, Boards and Chat ([#1894](https://github.com/willdady/platypus/issues/1894)) ([5e1ec77](https://github.com/willdady/platypus/commit/5e1ec775e8f9c1551e2febd3167e3a04155e7bb6))
* **frontend:** build Agent and Trigger clones from their create schemas ([#1879](https://github.com/willdady/platypus/issues/1879)) ([8f12639](https://github.com/willdady/platypus/commit/8f12639b8f3a56b0bcb5662a5d7b5502978cd5f0))
* **frontend:** guard the workspace wizard and Org access gates against unsaved changes ([#1883](https://github.com/willdady/platypus/issues/1883)) ([a843af6](https://github.com/willdady/platypus/commit/a843af6666e6ab7c7d32ffd2d88c7cb927ecd269))
* **frontend:** keep the route's shell in Workspace and User settings errors ([#1884](https://github.com/willdady/platypus/issues/1884)) ([e8a1ede](https://github.com/willdady/platypus/commit/e8a1ede172e3243678846ea1aab06161c42f6175))
* **frontend:** make every entity form submit on Enter ([#1893](https://github.com/willdady/platypus/issues/1893)) ([3d6073f](https://github.com/willdady/platypus/commit/3d6073ffaeb664a6b19456d09b507d7425b0ebc3))
* **frontend:** move four card lists onto EntityCardList ([#1892](https://github.com/willdady/platypus/issues/1892)) ([682959d](https://github.com/willdady/platypus/commit/682959db416e819d0c5d9c12e09cc96f301f7593))
* **frontend:** move hand-wired form fields onto the Form*Field components ([#1897](https://github.com/willdady/platypus/issues/1897)) ([454776f](https://github.com/willdady/platypus/commit/454776f08c2610fcf759a145c55746fa6326085c))
* **frontend:** outline below-list buttons and render footers through ListFooter ([#1882](https://github.com/willdady/platypus/issues/1882)) ([be12f77](https://github.com/willdady/platypus/commit/be12f776da8ba11394143ca31b21617f099a58c7))
* **frontend:** refresh stale reads on bfcache restore ([#1905](https://github.com/willdady/platypus/issues/1905)) ([19d47fe](https://github.com/willdady/platypus/commit/19d47fed4823df2ef8ce9faddf05b28ceddf6d1f))
* **frontend:** sentence-case dialog titles and compose delete copy from a noun ([#1901](https://github.com/willdady/platypus/issues/1901)) ([a309250](https://github.com/willdady/platypus/commit/a3092506aee224e9bc5c1e1cae4aa3a51bf73dd6))
* **frontend:** share the admin table shell and merge the oversight tables ([#1890](https://github.com/willdady/platypus/issues/1890)) ([33c20db](https://github.com/willdady/platypus/commit/33c20db46e09a09efe009563c1d7ba50717a375b))
* **frontend:** show failed invitation reads as errors with retry ([#1877](https://github.com/willdady/platypus/issues/1877)) ([3498038](https://github.com/willdady/platypus/commit/3498038c4fc518f83bab282d6ab8905d39a22904))
* **frontend:** show Kanban card and comment delete refusals inline ([#1886](https://github.com/willdady/platypus/issues/1886)) ([f490004](https://github.com/willdady/platypus/commit/f490004d13e8b997af68cc781defb2ca02b8025c))
* **frontend:** show Organization and Workspace IDs with CopyRow ([#1904](https://github.com/willdady/platypus/issues/1904)) ([ee2a28f](https://github.com/willdady/platypus/commit/ee2a28fbc9411d63a29b854dd9a87731c4b4cb52))
* **frontend:** show pending label on entity form submit buttons ([#1888](https://github.com/willdady/platypus/issues/1888)) ([ea604f4](https://github.com/willdady/platypus/commit/ea604f4b673ca726534a2aaf5068138f2ac5ce63))
* **frontend:** show refused destructive dialog errors inline ([#1885](https://github.com/willdady/platypus/issues/1885)) ([65e113f](https://github.com/willdady/platypus/commit/65e113ffe26faecb15bd84eed5dab93729c6d358))
* **frontend:** single-source shared resource dialog wiring ([#1891](https://github.com/willdady/platypus/issues/1891)) ([97c8779](https://github.com/willdady/platypus/commit/97c8779a0f78aa20411282fec211adc1d1e727f4))
* **frontend:** size header bell and theme toggle with icon-xs ([#1903](https://github.com/willdady/platypus/issues/1903)) ([d2d26c0](https://github.com/willdady/platypus/commit/d2d26c07a93a0839f604a838e70c1c1e9463de8a))
* **frontend:** stop duplicate creates from double-clicking Clone ([#1871](https://github.com/willdady/platypus/issues/1871)) ([3763ed5](https://github.com/willdady/platypus/commit/3763ed5ce600484fa01f2d46887f77995f7dc0c2))
* **frontend:** surface failed secondary list reads ([#1887](https://github.com/willdady/platypus/issues/1887)) ([ade7ccd](https://github.com/willdady/platypus/commit/ade7ccd0b20061fbc9b030e6f40fb88cbf8734a8))
* **frontend:** use Add/Create verbs on create entry points and titles ([#1900](https://github.com/willdady/platypus/issues/1900)) ([034c342](https://github.com/willdady/platypus/commit/034c34242c09e5b32de862cb9a1c50d7fbac70ec))
* **frontend:** use LoadingRegion for the remaining skeletons ([#1880](https://github.com/willdady/platypus/issues/1880)) ([11a4ad2](https://github.com/willdady/platypus/commit/11a4ad200cc827a0dec02e675d8a0af75b27fa31))
* **frontend:** use the shared date and duration formatters in Card history, Users and Trigger run rows ([#1874](https://github.com/willdady/platypus/issues/1874)) ([b6ed8d1](https://github.com/willdady/platypus/commit/b6ed8d198314349989cafb978dd6bf07196a0b31))
* **frontend:** use the shared Disabled badge in the organization tables ([#1878](https://github.com/willdady/platypus/issues/1878)) ([2aa9727](https://github.com/willdady/platypus/commit/2aa9727f7cb5e2b7012ed7a74bc97f9ac32abd51))

## [4.2.2](https://github.com/willdady/platypus/compare/v4.2.1...v4.2.2) (2026-11-07)


### Bug Fixes

* **backend:** follow fetch redirects hop by hop and check MCP server URLs ([f991017](https://github.com/willdady/platypus/commit/f991017a3983a4db87c6821eba951bbf1cf87b38))
* **frontend:** keep line breaks in user chat messages ([#1823](https://github.com/willdady/platypus/issues/1823)) ([08371d2](https://github.com/willdady/platypus/commit/08371d2de5bd9811c2a013b0e56de053930ec57b))

## [4.2.1](https://github.com/willdady/platypus/compare/v4.2.0...v4.2.1) (2026-11-05)


### Bug Fixes

* **backend:** rebuild the auth request without passing the raw request as init ([#1821](https://github.com/willdady/platypus/issues/1821)) ([8def412](https://github.com/willdady/platypus/commit/8def412e0a9cf4977181941a986d697d81b41f4c))

## [4.2.0](https://github.com/willdady/platypus/compare/v4.1.0...v4.2.0) (2026-11-05)


### Features

* **backend:** add a Fallback model for Trigger runs ([#1815](https://github.com/willdady/platypus/issues/1815)) ([a79545e](https://github.com/willdady/platypus/commit/a79545ee93ca3d4923cad823293a4ea070848ed2))
* **backend:** add a result stage to the Tool gate ([#1808](https://github.com/willdady/platypus/issues/1808)) ([8a94bf8](https://github.com/willdady/platypus/commit/8a94bf8b5445b5864f3ddd74cf760ad17d33e01a))
* **backend:** keep the head and tail of shellExec output ([#1813](https://github.com/willdady/platypus/issues/1813)) ([ee30fa0](https://github.com/willdady/platypus/commit/ee30fa035801c96b0599fa0eac0d99b392b1415b))
* **backend:** notify when a trigger run fails ([#1817](https://github.com/willdady/platypus/issues/1817)) ([6728812](https://github.com/willdady/platypus/commit/6728812ea668b573ad555e818ab748c6f98678fc))
* **deploy:** serve the Compose stack over HTTPS with Caddy ([#1814](https://github.com/willdady/platypus/issues/1814)) ([3f7c9e0](https://github.com/willdady/platypus/commit/3f7c9e0ecac51571427cff383a189d5d0a60a905))
* **frontend:** dismiss a model's test result ([#1819](https://github.com/willdady/platypus/issues/1819)) ([cac04c3](https://github.com/willdady/platypus/commit/cac04c389013d6f9596d3c6491b7e957436dd827))
* **providers:** test a Provider model from the form ([#1818](https://github.com/willdady/platypus/issues/1818)) ([8726694](https://github.com/willdady/platypus/commit/8726694894045eee5c7f1f85228d7e658751aa48))


### Bug Fixes

* **backend:** support a path-prefixed BACKEND_URL ([#1811](https://github.com/willdady/platypus/issues/1811)) ([82df288](https://github.com/willdady/platypus/commit/82df2885290ed4038cf60c1bf683221d9a034bb4))

## [4.1.0](https://github.com/willdady/platypus/compare/v4.0.0...v4.1.0) (2026-11-03)


### Features

* **frontend:** one Back control on Organization and user settings pages ([#1806](https://github.com/willdady/platypus/issues/1806)) ([e53c9cb](https://github.com/willdady/platypus/commit/e53c9cbd19500d77ef4e12484365facf4ca3be25))
* **frontend:** show the Response above the Timeline on a Trigger run ([#1804](https://github.com/willdady/platypus/issues/1804)) ([d73dde0](https://github.com/willdady/platypus/commit/d73dde0ba9c5c09de0ef3036142eee2f1711b1ca))
* **frontend:** show transcript summary cost in the divider ([#1805](https://github.com/willdady/platypus/issues/1805)) ([cbae33b](https://github.com/willdady/platypus/commit/cbae33bbbe443e9a79c83d6a1b30fb298ef986a2))
* write Transcript summaries with the task model ([#1807](https://github.com/willdady/platypus/issues/1807)) ([f17e328](https://github.com/willdady/platypus/commit/f17e32853725c8a9721f80a948f7d2c3c3271034))


### Bug Fixes

* **docs:** show v4 image tags in Docker Compose examples ([#1800](https://github.com/willdady/platypus/issues/1800)) ([3d71116](https://github.com/willdady/platypus/commit/3d71116ba20ea78e1fbe6137e6c12678dd1f4a4c))
* **frontend:** draw Provider and MCP server lists in one column ([#1802](https://github.com/willdady/platypus/issues/1802)) ([798f62f](https://github.com/willdady/platypus/commit/798f62f569b3e41b609f6dc84aaf173331a596a3))

## [4.0.0](https://github.com/willdady/platypus/compare/v3.30.0...v4.0.0) (2026-11-01)


### ⚠ BREAKING CHANGES

* **backend:** Clients, scripts and integrations must remove unknown fields from requests, send Chat turns to POST …/chat/:chatId/turns with a trigger and no id/workspaceId/messages, stop sending organizationId or workspaceId on Agent/Skill/MCP/Provider creates, send modelIds as objects rather than bare strings, use PATCH for Chat/Trigger/Kanban card and comment/Webhook/A2A endpoint updates, send a workspaces array when removing a member, use POST …/mcps/:mcpId/test for a stored MCP test, address attachment writes through the Workspace route, and send searchSource and apiMode on Provider writes. A deployment whose provider.modelIds still holds strings or unresolved objects fails migration 0101 until migrations 0047 and 0091 have been applied.
* **backend:** The upgrade backfills and then constrains existing data, so restoring the previous image tag does not undo it; take a database backup first. A Trigger whose stored config cannot be repaired stops the migration and names its id. `invitation.token`, `chat.run_heartbeat_at`, `chat.tags`, the Agent id arrays, `workspace.max_daily_summaries` and `user.banned` are now NOT NULL, and the database rejects a Provider, Agent, MCP or Skill holding both or neither scope, and any value outside the Chat status, Trigger type, Trigger run status/event type, Organization gate or member role sets.
* **backend:** Provider, MCP, Agent and Skill responses now always include `scope` (Organization rows included), Provider/MCP write routes return the read shape rather than the raw row, `apiKeySet`/`headersSet`/`bearerTokenSet` are always present, and `oauthClientSecret` is never returned.
* **plugin-sdk:** Plugin API v4 drops v2, so a third-party Plugin declaring `apiVersion: 2` is refused at boot and must move to the SDK's v4 types; `ToolSetContext.timezone`, `ToolSetContext.sessionId` and `ToolSetContribution.description` are required (the first two were always supplied, and every core Tool set already had a description), and `@platypuschat/plugin-sdk` major-bumps to 3.0.0.
* **backend:** The Kanban Cards, Kanban Boards and Triggers Tool sets no longer expose `upsertCard`, `upsertComment`, `upsertBoard`, `upsertColumn` or `upsertTrigger`; they expose `createCard`/`updateCard`, `createComment`/`updateComment`, `createBoard`/`updateBoard`, `createColumn`/`updateColumn` and `createTrigger`/`updateTrigger` instead, so an Agent or Skill whose instructions name an old tool must be rewritten. An MCP server authorized before Platypus recorded its OAuth authorization server can no longer refresh and must be signed in to again.
* **backend:** A deployment must now set DATABASE_URL, BETTER_AUTH_URL and FRONTEND_URL, or the backend refuses to boot naming the missing variable; there is no fallback to node-postgres' PG* variables or to localhost. REQUIRE_INVITATION_TO_SIGN_UP now defaults to true, so a fresh deployment admits accounts only by Invitation unless the Operator sets it to false. With NODE_ENV=production first boot refuses the well-known admin@example.com / admin123 pair, and the shipped Compose .example.env leaves ADMIN_PASSWORD empty. An unsupported auth cookie topology, including a malformed AUTH_COOKIE_DOMAIN, is now a startup failure rather than a logged warning. The Plugin SDK's ToolSetContext.frontendUrl is typed string, so plugin authors can drop their undefined checks.
* Dashboards, widgets and the Dashboards Tool set are removed. Upgrading deletes every Dashboard and its widgets, with no export, and removes the listDashboards, listWidgets and updateWidgetData tools from every Agent. Rewrite Agent or Skill instructions that call them, and use a purpose-built dashboard tool such as Grafana or Metabase instead.
* compose.sandbox.yaml is renamed to compose.docker-sandbox.yaml, and the overlay now appends @platypus/docker to PLATYPUS_PLUGINS from .env instead of replacing the list. Change -f compose.sandbox.yaml to -f compose.docker-sandbox.yaml in commands, scripts and systemd units, remove @platypus/docker from PLATYPUS_PLUGINS in .env (boot fails on a Plugin listed twice), and move any Plugins you added inside the old overlay into .env.
* **backend:** PLATYPUS_PLUGIN_CONFIG is removed, and the backend refuses to start while it is set. Move each key of its JSON object into its own PLATYPUS_PLUGIN_CONFIG_<NAME> variable (the Plugin name without @platypus/, uppercased, with - as _, e.g. PLATYPUS_PLUGIN_CONFIG_DOCKER) holding that key's value, then unset PLATYPUS_PLUGIN_CONFIG.

### Features

* **backend:** answer when an Agent turn hits the Step ceiling ([#1789](https://github.com/willdady/platypus/issues/1789)) ([bc7261c](https://github.com/willdady/platypus/commit/bc7261c086a28cc89fce372c2606b9d5cdcadabc)), closes [#1730](https://github.com/willdady/platypus/issues/1730)
* **backend:** clear tool results in batches so the cached prompt prefix survives ([#1790](https://github.com/willdady/platypus/issues/1790)) ([716734f](https://github.com/willdady/platypus/commit/716734f32b0997e8667b801c3a7d3017bab7da73)), closes [#1731](https://github.com/willdady/platypus/issues/1731)
* **backend:** enforce schema nullability, enums and scope in the database ([#1787](https://github.com/willdady/platypus/issues/1787)) ([9b34d0e](https://github.com/willdady/platypus/commit/9b34d0e8066c2ed36fb08d58befa4cc2612631c3)), closes [#1770](https://github.com/willdady/platypus/issues/1770)
* **backend:** make scoped response contracts explicit ([#1786](https://github.com/willdady/platypus/issues/1786)) ([198ac01](https://github.com/willdady/platypus/commit/198ac01e6f6626c42d0633e28dfc0ca4dad56fc1)), closes [#1767](https://github.com/willdady/platypus/issues/1767)
* **backend:** remove run-time and tool compatibility debt ([#1784](https://github.com/willdady/platypus/issues/1784)) ([3c4cac8](https://github.com/willdady/platypus/commit/3c4cac8afac13dc8893de6166bc30afd4e0aef79)), closes [#1777](https://github.com/willdady/platypus/issues/1777)
* **backend:** remove the combined PLATYPUS_PLUGIN_CONFIG variable ([#1760](https://github.com/willdady/platypus/issues/1760)) ([27cbf31](https://github.com/willdady/platypus/commit/27cbf310e07f0f147b0991450a4471713b59bfd6))
* **backend:** require deployment URLs and close first-boot defaults ([#1783](https://github.com/willdady/platypus/issues/1783)) ([dea77b7](https://github.com/willdady/platypus/commit/dea77b755a8d657b4a75f4f1ad0fa58c774df6af)), closes [#1761](https://github.com/willdady/platypus/issues/1761)
* **backend:** substitute ${SESSION_ID} in Provider header values ([#1757](https://github.com/willdady/platypus/issues/1757)) ([244220a](https://github.com/willdady/platypus/commit/244220a516ff9e1d72e9a2cea1a381c93a7be38f))
* **backend:** unify and tighten the HTTP request contract ([#1788](https://github.com/willdady/platypus/issues/1788)) ([a82b427](https://github.com/willdady/platypus/commit/a82b4274dd3e4d3fdc1998cbe52f5c49c6d6e42c)), closes [#1763](https://github.com/willdady/platypus/issues/1763)
* **frontend:** show the sidebar only on Workspace home and Chat ([#1792](https://github.com/willdady/platypus/issues/1792)) ([32c82b8](https://github.com/willdady/platypus/commit/32c82b817c833d05ab0374e35a080c2afcd0d4dd))
* **plugin-sdk:** require the members core supplies and type plugin config ([#1785](https://github.com/willdady/platypus/issues/1785)) ([e87a7f9](https://github.com/willdady/platypus/commit/e87a7f98e970f10101cab6980c210ffed1a2b0bf)), closes [#1774](https://github.com/willdady/platypus/issues/1774)
* remove Dashboards and widgets ([#1758](https://github.com/willdady/platypus/issues/1758)) ([76a49ca](https://github.com/willdady/platypus/commit/76a49ca08da93e8462fdcfacad5d25fdcbf385da))


### Bug Fixes

* **backend:** name the row an upgrade migration refuses ([#1797](https://github.com/willdady/platypus/issues/1797)) ([ee47f17](https://github.com/willdady/platypus/commit/ee47f17220e7fdb6a4568d01286bc2c82e1180c9))
* **docs:** correct administering against the current product ([#1796](https://github.com/willdady/platypus/issues/1796)) ([7815487](https://github.com/willdady/platypus/commit/7815487a52e895281d48a0f7daa1ef893a87bea7))
* **docs:** correct building-with-platypus against the current product ([#1793](https://github.com/willdady/platypus/issues/1793)) ([a57ecdd](https://github.com/willdady/platypus/commit/a57ecddacec1d9ceda5e25ab8a011e9682eac4e3))
* **docs:** correct concepts against the current product ([#1795](https://github.com/willdady/platypus/issues/1795)) ([d20a27f](https://github.com/willdady/platypus/commit/d20a27f7070742e99ac2dc5df463bdd890546f3a))
* **frontend:** space sidebarless Workspace screens below the header ([#1794](https://github.com/willdady/platypus/issues/1794)) ([00a865d](https://github.com/willdady/platypus/commit/00a865dc5b4693e91038d348e73a79de6121408b))


### Miscellaneous Chores

* rename compose.sandbox.yaml to compose.docker-sandbox.yaml ([#1759](https://github.com/willdady/platypus/issues/1759)) ([e4a14df](https://github.com/willdady/platypus/commit/e4a14df9f38da9334b67ad40602cb8cc380d257c))

## [3.30.0](https://github.com/willdady/platypus/compare/v3.29.0...v3.30.0) (2026-10-31)


### Features

* add Reasoning controls driven by a per-model Reasoning map ([#1724](https://github.com/willdady/platypus/issues/1724)) ([d099c88](https://github.com/willdady/platypus/commit/d099c88cba474d97df777007996d8e86dbef9162))
* **backend:** recover from a context overflow, and tell the User when it can't ([#1719](https://github.com/willdady/platypus/issues/1719)) ([c6f7e55](https://github.com/willdady/platypus/commit/c6f7e553d2809bd17027e478c173cfd9d3d3444d)), closes [#1717](https://github.com/willdady/platypus/issues/1717)
* **backend:** summarise a Chat's older Transcript into a durable summary ([#1718](https://github.com/willdady/platypus/issues/1718)) ([18a0ec5](https://github.com/willdady/platypus/commit/18a0ec5e567592d2663e9d7668335bc698006d50))
* clear older write tools' input to free up context space ([#1723](https://github.com/willdady/platypus/issues/1723)) ([fc09d66](https://github.com/willdady/platypus/commit/fc09d66f4236ee8a5f438c443626835670672819))
* condense a Chat on demand with a /compact command ([#1721](https://github.com/willdady/platypus/issues/1721)) ([7022acd](https://github.com/willdady/platypus/commit/7022acd1e676cf5e77d8d39a5eba9e55ca263e9e))
* **frontend:** hint when no Context window is declared ([#1738](https://github.com/willdady/platypus/issues/1738)) ([dd0e311](https://github.com/willdady/platypus/commit/dd0e3110aa54804c6a35239a6f30198d51f92366))
* **frontend:** show the summarising status in the Chat transcript ([#1737](https://github.com/willdady/platypus/issues/1737)) ([a81705b](https://github.com/willdady/platypus/commit/a81705be991cc004108fcc3a53523678d9dab869))
* send Reasoning controls to native Providers through the SDK reasoning option ([#1725](https://github.com/willdady/platypus/issues/1725)) ([13d1043](https://github.com/willdady/platypus/commit/13d1043bcf3c86f779a4487fb3361314186e32a0))


### Bug Fixes

* **backend:** make the Transcript summary pass end on a user request ([b24342e](https://github.com/willdady/platypus/commit/b24342ebc4a14e8ccbe91249ff1812bb5a75232b))
* **docs:** correct the Administering pages against the current product ([#1751](https://github.com/willdady/platypus/issues/1751)) ([5805b78](https://github.com/willdady/platypus/commit/5805b787d363b3503e5467c27b47e6bc3e51de4e))
* **frontend:** offer retry on failed list reads and show delete refusals inline ([#1745](https://github.com/willdady/platypus/issues/1745)) ([4155654](https://github.com/willdady/platypus/commit/41556543d48facca8683ca1ae649f94b1a0f23ba))
* **frontend:** reword the Transcript summary divider ([83c6e87](https://github.com/willdady/platypus/commit/83c6e87cbffcc6d96058299e90618eacb978ca75))

## [3.29.0](https://github.com/willdady/platypus/compare/v3.28.0...v3.29.0) (2026-10-28)


### Features

* **backend:** add Daytona Sandbox backend plugin ([#1706](https://github.com/willdady/platypus/issues/1706)) ([5639ab9](https://github.com/willdady/platypus/commit/5639ab92e94a80494a3e08f60230bdaf07e4aeea))
* **backend:** include updatedAt in getBoardState card summaries ([#1707](https://github.com/willdady/platypus/issues/1707)) ([95a71c9](https://github.com/willdady/platypus/commit/95a71c90164e4fae883c009fd64a9c8cf420c38b))
* **tools:** add a Kanban Boards Tool set for board and column management ([#1713](https://github.com/willdady/platypus/issues/1713)) ([589c0d4](https://github.com/willdady/platypus/commit/589c0d41a4149335138f3015eccbeb11b71f2f84))


### Bug Fixes

* **backend:** fail a Trigger run cut at the output limit with no answer ([#1712](https://github.com/willdady/platypus/issues/1712)) ([0f62f2a](https://github.com/willdady/platypus/commit/0f62f2a9a73acf8ca99e82948f5416546aeb6325))
* **frontend:** drop the multi-user claim from the Notifications Tool set description ([#1711](https://github.com/willdady/platypus/issues/1711)) ([a533e0b](https://github.com/willdady/platypus/commit/a533e0bf735b17524325800b072f760a8a74095a))

## [3.28.0](https://github.com/willdady/platypus/compare/v3.27.0...v3.28.0) (2026-10-25)


### Features

* ask the User to approve a tool call a Tool gate asks about ([#1704](https://github.com/willdady/platypus/issues/1704)) ([90491c4](https://github.com/willdady/platypus/commit/90491c42390516c6d8447ec407e7283955156eae))
* **backend:** bound background LLM calls and cap tool result size ([#1700](https://github.com/willdady/platypus/issues/1700)) ([dfbc2d5](https://github.com/willdady/platypus/commit/dfbc2d56df5b7ab2eff91c362d9a548ad2d36292))
* **backend:** count Sub-Agent token usage in the parent run's stats ([#1699](https://github.com/willdady/platypus/issues/1699)) ([e8c6c60](https://github.com/willdady/platypus/commit/e8c6c606bd22a62fa1a783d0464fe445a604c636))
* **backend:** stream stored files and cap what a turn inlines ([#1698](https://github.com/willdady/platypus/issues/1698)) ([0670495](https://github.com/willdady/platypus/commit/0670495d8faa81bda4104290d281efb01dc6882f))
* **backend:** support the AWS default credential chain for S3 and build storage at boot ([#1692](https://github.com/willdady/platypus/issues/1692)) ([451e784](https://github.com/willdady/platypus/commit/451e7848bb39d91b39e538e22afa5ccc76969529))
* check GitHub-installed Skills for updates ([#1703](https://github.com/willdady/platypus/issues/1703)) ([1a1cba0](https://github.com/willdady/platypus/commit/1a1cba04f5350caead411b3f79486d545dcf400c))
* **frontend:** clone a Shared Agent into a Workspace ([#1694](https://github.com/willdady/platypus/issues/1694)) ([4ed8612](https://github.com/willdady/platypus/commit/4ed86126770b64f35561f0a79e19303c1632f988))
* **frontend:** name the Provider on the model picker when a label is shared ([#1696](https://github.com/willdady/platypus/issues/1696)) ([9902bc3](https://github.com/willdady/platypus/commit/9902bc3da02aa7fbe55d952c12415941c6ba44ba))


### Bug Fixes

* **backend:** hold a cancelled run until its drive settles, capped at 5 s ([#1695](https://github.com/willdady/platypus/issues/1695)) ([070e710](https://github.com/willdady/platypus/commit/070e7105b124077515053803dbae35042859870f))
* **backend:** make the image's exposed port match the port it serves on ([#1697](https://github.com/willdady/platypus/issues/1697)) ([bf20933](https://github.com/willdady/platypus/commit/bf20933a72a27d921e112c318e9728bad4b1cfdc))
* **frontend:** put the Skill update check in the Bundle button row ([#1705](https://github.com/willdady/platypus/issues/1705)) ([3ad43ed](https://github.com/willdady/platypus/commit/3ad43ed79a15e99d876b90234e5757b7d617eb49))

## [3.27.0](https://github.com/willdady/platypus/compare/v3.26.0...v3.27.0) (2026-10-24)


### Features

* **backend:** add the Tool gate Extension point ([#1680](https://github.com/willdady/platypus/issues/1680)) ([47188ab](https://github.com/willdady/platypus/commit/47188abc06a1024b2f5e1a23804cf1fe66d49663))
* **backend:** harden process lifecycle — database pool, shutdown, crash handling and readiness ([#1677](https://github.com/willdady/platypus/issues/1677)) ([affed1e](https://github.com/willdady/platypus/commit/affed1e8a900b991881f0ced7a517c7fd26d3d65))
* **frontend:** link each Skill to its GitHub directory on install ([#1684](https://github.com/willdady/platypus/issues/1684)) ([3b77a7a](https://github.com/willdady/platypus/commit/3b77a7acffc2ea3da0d637011734608cd43d183f))
* **frontend:** show offered files as a tray under the finished reply ([#1679](https://github.com/willdady/platypus/issues/1679)) ([60e5c4c](https://github.com/willdady/platypus/commit/60e5c4c6067a669697324a2fbffbb0a964eb75dc))
* install Skills from GitHub behind an Org import gate ([#1681](https://github.com/willdady/platypus/issues/1681)) ([d74920d](https://github.com/willdady/platypus/commit/d74920d0881ec124f8678afdc81bdc4edf0f535b))


### Bug Fixes

* **backend:** bind an MCP OAuth sign-in to the user who started it ([659dfde](https://github.com/willdady/platypus/commit/659dfde234fdfe7a2c7807a076f278a64c38bc34))
* **backend:** delete Workspace Providers with their Organization or User ([#1678](https://github.com/willdady/platypus/issues/1678)) ([da89a26](https://github.com/willdady/platypus/commit/da89a26d6872172aaf7c552fdebeb24201dd18b6))
* **backend:** validate environment variables at boot ([#1668](https://github.com/willdady/platypus/issues/1668)) ([986bc30](https://github.com/willdady/platypus/commit/986bc30a8ac37746de910b1fc89fa10fb2374cf9))
* **backend:** validate Org attachment POST body with a schema ([#1661](https://github.com/willdady/platypus/issues/1661)) ([a87ccae](https://github.com/willdady/platypus/commit/a87ccae42d93d902a84bf56205e63ee7f9b312b4))
* **frontend:** hide ghost cards below the lg breakpoint ([#1665](https://github.com/willdady/platypus/issues/1665)) ([5e8bb0c](https://github.com/willdady/platypus/commit/5e8bb0c16eca66bd3a70365ffbcd2a4e8a6c6653))
* **frontend:** render the Skill GitHub install pages ([#1683](https://github.com/willdady/platypus/issues/1683)) ([e0447f7](https://github.com/willdady/platypus/commit/e0447f7b677937a9984b0afc7a3e7cf256c2fd4b))

## [3.26.0](https://github.com/willdady/platypus/compare/v3.25.0...v3.26.0) (2026-10-23)


### Features

* **backend:** add Exa Web-search backend plugin ([#1650](https://github.com/willdady/platypus/issues/1650)) ([3c77be8](https://github.com/willdady/platypus/commit/3c77be83d2b632ea25fb4d59694bb9b8610f7a62))
* **frontend:** press Escape to stop an in-flight Chat turn ([#1607](https://github.com/willdady/platypus/issues/1607)) ([fb5d4f2](https://github.com/willdady/platypus/commit/fb5d4f2dd4f5185e1229f8a22a76979cf55d55fb))


### Bug Fixes

* **backend:** answer malformed bodies with 400 and unknown paths with a JSON 404 ([#1638](https://github.com/willdady/platypus/issues/1638)) ([a94f2db](https://github.com/willdady/platypus/commit/a94f2dbe2b952187bfae124215b7aedf5591cdaf))
* **backend:** delete an organization whose workspace agents use a shared provider ([#1635](https://github.com/willdady/platypus/issues/1635)) ([55f22fd](https://github.com/willdady/platypus/commit/55f22fd46aae77e0039924754dd174dfbda30a8d))
* **backend:** don't offer fsDownload to Trigger runs or Sub-Agents ([#1636](https://github.com/willdady/platypus/issues/1636)) ([93bade1](https://github.com/willdady/platypus/commit/93bade144f215f094f1accaec4d5ce3f4f96f04f))
* **backend:** emit a streaming tool's activity start on its first pull ([#1640](https://github.com/willdady/platypus/issues/1640)) ([6770609](https://github.com/willdady/platypus/commit/67706098612c6422d065f4ebf074e79d9e0ffa83))
* **backend:** index hot queries and close notification and Kanban column write races ([#1643](https://github.com/willdady/platypus/issues/1643)) ([d15edb5](https://github.com/willdady/platypus/commit/d15edb5c980019b5acd3368188d02f68213c5585))
* **backend:** make the last-admin guard race-free on member demote and remove ([#1637](https://github.com/willdady/platypus/issues/1637)) ([ae6c583](https://github.com/willdady/platypus/commit/ae6c583f624b23ef38d0133e8399be891e10003e))
* **backend:** make validation failures and other 4xx bodies follow api-conventions ([#1642](https://github.com/willdady/platypus/issues/1642)) ([13ecf8a](https://github.com/willdady/platypus/commit/13ecf8afc6018b3fed472f6bb2475c653cc93b23))
* **backend:** pin database connections to UTC ([#1641](https://github.com/willdady/platypus/issues/1641)) ([8e3295a](https://github.com/willdady/platypus/commit/8e3295a74e770929152ce83c6af07c0f389217e3))
* **backend:** run a Provider update or delete in one transaction ([#1639](https://github.com/willdady/platypus/issues/1639)) ([d2ba908](https://github.com/willdady/platypus/commit/d2ba908b8be92c02bd84f0f7cbf66c771bf41be2))
* **frontend:** fill a lone page's half-full last row with a ghost card ([#1605](https://github.com/willdady/platypus/issues/1605)) ([8f05860](https://github.com/willdady/platypus/commit/8f0586065d3ec821646f666a3a36f29300273d05))

## [3.25.0](https://github.com/willdady/platypus/compare/v3.24.0...v3.25.0) (2026-10-21)


### Features

* **frontend:** clone a Trigger from its card menu ([#1596](https://github.com/willdady/platypus/issues/1596)) ([e818eca](https://github.com/willdady/platypus/commit/e818eca9c279419fd53d21b0d82b15e1a255a4ea)), closes [#1438](https://github.com/willdady/platypus/issues/1438)
* **frontend:** give every card in a list one fixed height ([#1597](https://github.com/willdady/platypus/issues/1597)) ([186b38c](https://github.com/willdady/platypus/commit/186b38cda6ea21499c62214589e5b37011b5d82b))
* **frontend:** page the Workspace home Agents, Skills, Boards and Triggers lists ([#1600](https://github.com/willdady/platypus/issues/1600)) ([75089aa](https://github.com/willdady/platypus/commit/75089aad43f93217b61e1d41a0a42df7b8e62b9e))
* pick a model's native file types with toggles, with no Provider-type default ([#1602](https://github.com/willdady/platypus/issues/1602)) ([058f48d](https://github.com/willdady/platypus/commit/058f48de8da1e34ede87ffa6d142532f24c6bf2b)), closes [#1594](https://github.com/willdady/platypus/issues/1594)


### Bug Fixes

* **frontend:** keep list cards to one height, with one-line names and fewer blank lines ([#1599](https://github.com/willdady/platypus/issues/1599)) ([979ba21](https://github.com/willdady/platypus/commit/979ba218bb122b746f85519c53e72f8ad3074581))

## [3.24.0](https://github.com/willdady/platypus/compare/v3.23.0...v3.24.0) (2026-10-18)


### Features

* deprecate Dashboards ahead of their v4.0.0 removal ([#1588](https://github.com/willdady/platypus/issues/1588)) ([30ba8d4](https://github.com/willdady/platypus/commit/30ba8d47ece2b835eacfc8f0152397c06e3669d8))
* **frontend:** search the Workspace home Boards and Dashboards lists by name ([#1589](https://github.com/willdady/platypus/issues/1589)) ([d734fa1](https://github.com/willdady/platypus/commit/d734fa1af22549ddabc8c3a2010217cbb4fd6df4))


### Bug Fixes

* **frontend:** shorten the Dashboards deprecation alert ([#1593](https://github.com/willdady/platypus/issues/1593)) ([eecf7e5](https://github.com/willdady/platypus/commit/eecf7e5fa0fe9d372ad8e206230cf92175bbf6a2))
* **frontend:** show Send busy during Sandbox uploads and refuse a second Send ([#1583](https://github.com/willdady/platypus/issues/1583)) ([32fb567](https://github.com/willdady/platypus/commit/32fb5674383c5a2c3b4d172cc111205e5bec4cb6))
* **frontend:** stop a long Kanban card description overlapping the sections below ([#1592](https://github.com/willdady/platypus/issues/1592)) ([3eae28f](https://github.com/willdady/platypus/commit/3eae28fddd0f926813ce8cb1bf7cdf2a90b8665f)), closes [#1591](https://github.com/willdady/platypus/issues/1591)
* **frontend:** stop the chat scroll resetting when a second message is sent ([#1590](https://github.com/willdady/platypus/issues/1590)) ([4931602](https://github.com/willdady/platypus/commit/493160227d8a0458f4cb0e7eea5bce7cabb1766b))

## [3.23.0](https://github.com/willdady/platypus/compare/v3.22.0...v3.23.0) (2026-10-17)


### Features

* **frontend:** group adjacent tool calls into a Tool call group ([#1578](https://github.com/willdady/platypus/issues/1578)) ([8593bf1](https://github.com/willdady/platypus/commit/8593bf1793a63f6ad94b57949b245783bd36b965))
* **frontend:** keep Skills and Trigger list filters in the URL ([#1534](https://github.com/willdady/platypus/issues/1534)) ([636cc9f](https://github.com/willdady/platypus/commit/636cc9fd9c0e35a6d50834ff992445b1d75a32d6))
* **frontend:** optimistic enabled toggles and pins with per-item pending state ([#1541](https://github.com/willdady/platypus/issues/1541)) ([b4593a7](https://github.com/willdady/platypus/commit/b4593a7b0690a0fb6d86144e55af8603ff183d5f))
* **frontend:** return to the requested page after sign-in ([#1533](https://github.com/willdady/platypus/issues/1533)) ([c5b8d2b](https://github.com/willdady/platypus/commit/c5b8d2b037d2b748a3094d258d36db580f15e837))
* **frontend:** show provider models as cards edited in an Add/Edit model dialog ([#1570](https://github.com/willdady/platypus/issues/1570)) ([5b08e0b](https://github.com/willdady/platypus/commit/5b08e0ba3ceb6514d40d12b072a84fff8cccb9f1))
* **frontend:** warn before discarding unsaved changes ([#1543](https://github.com/willdady/platypus/issues/1543)) ([969556d](https://github.com/willdady/platypus/commit/969556d583519e2594606a736468e6467c14c8f2))
* **frontend:** warn when an Organization resource is attached to no workspaces ([#1536](https://github.com/willdady/platypus/issues/1536)) ([aa92b77](https://github.com/willdady/platypus/commit/aa92b776692fffbb61d4893ec4d012c1ce5b4536))


### Bug Fixes

* **backend:** record tool argument streaming as a tool-input Run event ([#1575](https://github.com/willdady/platypus/issues/1575)) ([291215a](https://github.com/willdady/platypus/commit/291215aa13fe37867195207035161944bd703e4a))
* **frontend:** label the MCP settings nav link "MCP Servers" ([#1556](https://github.com/willdady/platypus/issues/1556)) ([74683a9](https://github.com/willdady/platypus/commit/74683a99c3012c17588859bf39fb08b43a12ed0d))
* **frontend:** replace full-screen loading skeleton with a delayed spinner ([#1545](https://github.com/willdady/platypus/issues/1545)) ([47cbd19](https://github.com/willdady/platypus/commit/47cbd19689c1747fcaaf488826b091b01b6b4cb7))

## [3.22.0](https://github.com/willdady/platypus/compare/v3.21.0...v3.22.0) (2026-10-17)


### Features

* **frontend:** error boundaries for the root, segments and chat message parts ([4ed4722](https://github.com/willdady/platypus/commit/4ed47229f6ad617c413ae335e70614a26357e736)), closes [#1477](https://github.com/willdady/platypus/issues/1477)
* **frontend:** tell the user when a Chat opens on a substitute model ([a6cc68e](https://github.com/willdady/platypus/commit/a6cc68e0f6ece18ea86a1c98400ead344e6cd4f9))
* **frontend:** title Chat, Agent, Trigger and Organization pages by name ([d4bf7e2](https://github.com/willdady/platypus/commit/d4bf7e201f37ab4897485b43512fa4e3b89b904d)), closes [#1478](https://github.com/willdady/platypus/issues/1478)
* **frontend:** title every page and keep the app out of search indexes ([2f6e089](https://github.com/willdady/platypus/commit/2f6e0892776eaaaa779f2a1bd79e639cc56f7276))


### Bug Fixes

* **backend:** say a rejected webhook URL may just be unreachable ([#1525](https://github.com/willdady/platypus/issues/1525)) ([ed3c4ae](https://github.com/willdady/platypus/commit/ed3c4ae6378553fa138ec89b04ede3739cf1b272))
* **docs:** say a new Chat's last pick is per browser and lasts 24 hours ([#1512](https://github.com/willdady/platypus/issues/1512)) ([8c3d336](https://github.com/willdady/platypus/commit/8c3d336f15a8563228236e901e989fd08463a0d4))
* **frontend:** announce the remaining inline errors and keep spinners turning under reduced motion ([0a5d81f](https://github.com/willdady/platypus/commit/0a5d81fb87fca0420da2913078cdc53836346ef9)), closes [#1481](https://github.com/willdady/platypus/issues/1481)
* **frontend:** define --destructive-foreground and use it for destructive text ([a5d0c3e](https://github.com/willdady/platypus/commit/a5d0c3e453758b91ba0a8084b1dd22400828f46b)), closes [#1461](https://github.com/willdady/platypus/issues/1461)
* **frontend:** describe the empty workspace contexts list and name its tests by behaviour ([409e352](https://github.com/willdady/platypus/commit/409e352ea7ec5131eee53f292fda4ccc3fdfd83d)), closes [#1471](https://github.com/willdady/platypus/issues/1471)
* **frontend:** don't open a card on the Enter that drops it, and pick label text by luminance everywhere ([d3c932b](https://github.com/willdady/platypus/commit/d3c932be35945a09fce9d89d2f9a9cb829da3ced)), closes [#1480](https://github.com/willdady/platypus/issues/1480)
* **frontend:** drop self-referencing shadow tokens so shadow utilities render ([5bba29f](https://github.com/willdady/platypus/commit/5bba29fda5bcfe9890e4d2c38c0aa6d7169c0eeb)), closes [#1457](https://github.com/willdady/platypus/issues/1457)
* **frontend:** give the notification badge readable contrast in dark mode ([c7208a5](https://github.com/willdady/platypus/commit/c7208a5213e93708e42b699b33badee36108c591)), closes [#1461](https://github.com/willdady/platypus/issues/1461)
* **frontend:** guard Kanban, card dialog, invitation and pin actions against double submit ([1249c16](https://github.com/willdady/platypus/commit/1249c16b82bf288867bb2c85fea85c8ba7877c66)), closes [#1474](https://github.com/willdady/platypus/issues/1474)
* **frontend:** honour BASE_PATH in absolute URLs and complete lib/routes.ts ([5709815](https://github.com/willdady/platypus/commit/5709815fea59a22b72720926e88a8fee109f17d3)), closes [#1472](https://github.com/willdady/platypus/issues/1472)
* **frontend:** key provider model rows on a stable id so row state stays with its model ([8bb9d60](https://github.com/willdady/platypus/commit/8bb9d60003c4cc8d092b0f5a7687b6b9c05d922f)), closes [#1468](https://github.com/willdady/platypus/issues/1468)
* **frontend:** keyboard and screen-reader support for Kanban cards, notifications, the expand overlay and chat streaming ([758975d](https://github.com/willdady/platypus/commit/758975d267aca2ba01626fd9eace700b54216d8a)), closes [#1480](https://github.com/willdady/platypus/issues/1480)
* **frontend:** label only the in-flight card or comment action as pending ([0ee9398](https://github.com/willdady/platypus/commit/0ee93989b14104aeeba3825d4a547e70b79ac79f)), closes [#1474](https://github.com/willdady/platypus/issues/1474)
* **frontend:** let the delete guard hand over when there is no backend URL yet ([6de890d](https://github.com/willdady/platypus/commit/6de890daa23d3df66500ff3466587bb31515a7a3)), closes [#1488](https://github.com/willdady/platypus/issues/1488)
* **frontend:** link form errors and labels, honour reduced motion, and add page landmarks ([9155474](https://github.com/willdady/platypus/commit/9155474fa1ead059288a2275c5ee2da435008e44)), closes [#1481](https://github.com/willdady/platypus/issues/1481)
* **frontend:** make the root page spinner visible in dark mode ([a7de17c](https://github.com/willdady/platypus/commit/a7de17c2e7a1dce1e455069c909936eb23a2078c)), closes [#1462](https://github.com/willdady/platypus/issues/1462)
* **frontend:** name inputs that had only a placeholder ([#1529](https://github.com/willdady/platypus/issues/1529)) ([adff74a](https://github.com/willdady/platypus/commit/adff74a924ead9e8d2aaaec5674ee49d4734718e))
* **frontend:** open the Kanban card dialog on click again ([#1524](https://github.com/willdady/platypus/issues/1524)) ([47cbd4d](https://github.com/willdady/platypus/commit/47cbd4db2e2d85bed239d6d7b31350b67eb0fba2))
* **frontend:** remember a Workspace's last selection only when it is picked ([ee4d4f1](https://github.com/willdady/platypus/commit/ee4d4f1f05901247893616a29c8414d1a3c4eb96)), closes [#1503](https://github.com/willdady/platypus/issues/1503)
* **frontend:** report a Chat message part that stays broken only once ([5fa903a](https://github.com/willdady/platypus/commit/5fa903a891444dee69af51579afbb84a0c907746))
* **frontend:** restore the route's tab title when a Chat loses its name ([baa2750](https://github.com/willdady/platypus/commit/baa27509122e726ef00087566acc0da913940e5c))
* **frontend:** sort copies of SWR results so lists never mutate the cache ([6762c1f](https://github.com/willdady/platypus/commit/6762c1f01f234cce9a17b92b78590119423558d0)), closes [#1458](https://github.com/willdady/platypus/issues/1458)
* **frontend:** stop prebuild clobbering .env.local, drop root force-dynamic, validate env and send security headers ([2bd0510](https://github.com/willdady/platypus/commit/2bd0510707a4c3de15862c1f37af9ce2e046c853)), closes [#1490](https://github.com/willdady/platypus/issues/1490)
* **frontend:** stop revalidation wiping edits, stale Kanban card, OAuth double POST and blind delete guard ([91aa3bb](https://github.com/willdady/platypus/commit/91aa3bbe41f14491ccb8ba1d91add32017fd2944)), closes [#1488](https://github.com/willdady/platypus/issues/1488)
* **frontend:** stop useIsMobile and the Kanban board resubscribing media queries ([c20a661](https://github.com/willdady/platypus/commit/c20a66180e701478b36fc63f53906d95a2ffa203)), closes [#1463](https://github.com/willdady/platypus/issues/1463)
* **frontend:** stub fetch with vi.stubGlobal so attachment tests restore it ([cc278d0](https://github.com/willdady/platypus/commit/cc278d0f028a1e4a941313c29e358da38c1741bf)), closes [#1465](https://github.com/willdady/platypus/issues/1465)
* **frontend:** title EmptyCards per ui-conventions ([cc2dc6d](https://github.com/willdady/platypus/commit/cc2dc6ddc2b978fb67c072b39a414f65622fa9f3)), closes [#1471](https://github.com/willdady/platypus/issues/1471)
* **frontend:** truncate long URLs in list cards ([23175cf](https://github.com/willdady/platypus/commit/23175cf33495cec08aa7e3af839c5300ac8fb8a1)), closes [#1494](https://github.com/willdady/platypus/issues/1494)

## [3.21.0](https://github.com/willdady/platypus/compare/v3.20.0...v3.21.0) (2026-10-15)


### Features

* **backend:** add fsView to the Sandbox Tool set so the model can see a file ([#1449](https://github.com/willdady/platypus/issues/1449)) ([c6b233b](https://github.com/willdady/platypus/commit/c6b233b600281a0d8c09eb2386846c2031050d1f))
* **frontend:** ⋮ menu, Disabled badge and second line for Workspace settings lists ([#1447](https://github.com/willdady/platypus/issues/1447)) ([2eef1a0](https://github.com/willdady/platypus/commit/2eef1a047b8aaf748fe12e9e01029bf24034bc91))
* **frontend:** manage attachments for org-surface Providers and MCP servers ([#1455](https://github.com/willdady/platypus/issues/1455)) ([002f10e](https://github.com/willdady/platypus/commit/002f10eb15661d9dd92017e9b50f6c6ef8e01225))
* **frontend:** move the Trigger run status badge under the Trigger name ([#1444](https://github.com/willdady/platypus/issues/1444)) ([b2eced0](https://github.com/willdady/platypus/commit/b2eced045730deb44365b8da4de30b016bb3c1ce))
* **frontend:** one click rule and ⋮ order for Workspace home cards ([#1437](https://github.com/willdady/platypus/issues/1437)) ([03edf8e](https://github.com/willdady/platypus/commit/03edf8e125b7a6f9128ef95a16b8c30b2c5e233f))
* **frontend:** open a Trigger run from its row and move its actions into a menu ([#1436](https://github.com/willdady/platypus/issues/1436)) ([5596097](https://github.com/willdady/platypus/commit/559609718f8398749d7f7b20ddee26820991cb0a))
* **frontend:** put a model row's number limits side by side ([#1454](https://github.com/willdady/platypus/issues/1454)) ([7404426](https://github.com/willdady/platypus/commit/7404426586c538717b885f74d00cd679e7895b7b))
* **frontend:** search and sort the Agent form's Skills card, clamp descriptions ([#1445](https://github.com/willdady/platypus/issues/1445)) ([16cc9dc](https://github.com/willdady/platypus/commit/16cc9dc9a6386bc8157a587954fe68b0df32fafb))
* **frontend:** show each provider's model id in Workspace settings provider selects ([#1456](https://github.com/willdady/platypus/issues/1456)) ([fbdea11](https://github.com/willdady/platypus/commit/fbdea118f2a487b9ec410cc004e68afcb61da738))


### Bug Fixes

* **frontend:** keep the Chat Settings dialog on screen when Instructions is long ([#1443](https://github.com/willdady/platypus/issues/1443)) ([ef94962](https://github.com/willdady/platypus/commit/ef94962c1f04cec0c1ae9d9854c992f3b09550c7))
* **frontend:** keep typed commas in a model row's Native file types field ([#1453](https://github.com/willdady/platypus/issues/1453)) ([a326ec0](https://github.com/willdady/platypus/commit/a326ec08fdda6239fb806dbcd05375e61544c497))
* restore MCP OAuth sign-in, token refresh and connection on @ai-sdk/mcp 2.0.57 ([#1433](https://github.com/willdady/platypus/issues/1433)) ([f8912da](https://github.com/willdady/platypus/commit/f8912da97c51b40beb48c839253044c22f640326))

## [3.20.0](https://github.com/willdady/platypus/compare/v3.19.0...v3.20.0) (2026-10-13)


### Features

* **backend:** tell A2A clients when a completed Task's reply was cut short ([#1422](https://github.com/willdady/platypus/issues/1422)) ([75621b7](https://github.com/willdady/platypus/commit/75621b73ddfe0a641d425a9b5a55f7f1cdbffd75))
* flag A2A endpoints with no live tokens ([#1421](https://github.com/willdady/platypus/issues/1421)) ([8dcf0ef](https://github.com/willdady/platypus/commit/8dcf0efd3b02fa36acfa1d459001e07e88f86705))
* **frontend:** divide the Pinned agents group from the rest ([#1426](https://github.com/willdady/platypus/issues/1426)) ([50d9727](https://github.com/willdady/platypus/commit/50d972762c5378d2a77e8e619abd70bc9aad2747))
* **frontend:** filter the Workspace home Skills list by name and by agent ([#1418](https://github.com/willdady/platypus/issues/1418)) ([b64c3bd](https://github.com/willdady/platypus/commit/b64c3bd2fa3764675fa7463513689ab7e3b4de8f))
* **frontend:** render mermaid diagrams in Chat ([#1411](https://github.com/willdady/platypus/issues/1411)) ([7bc2f10](https://github.com/willdady/platypus/commit/7bc2f1042a5570cfd1113c7834d6f30afcc30fdc))
* **frontend:** standardise empty states with EmptyCard and ListState ([#1429](https://github.com/willdady/platypus/issues/1429)) ([f9f4f8d](https://github.com/willdady/platypus/commit/f9f4f8dfbe80d34113e2d1bc89c2ee86ec936e1b))
* **frontend:** syntax-highlight code blocks in Chat ([#1412](https://github.com/willdady/platypus/issues/1412)) ([ab0127c](https://github.com/willdady/platypus/commit/ab0127c4d6fc455bbb15ede922a5552d8f12bd60))
* pin Agents in a Workspace ([#1417](https://github.com/willdady/platypus/issues/1417)) ([4225532](https://github.com/willdady/platypus/commit/4225532645c293691e8c33a9a5269f685f5a1053))


### Bug Fixes

* **backend:** refuse symlink zip entries regardless of made-by OS ([#1415](https://github.com/willdady/platypus/issues/1415)) ([bb19965](https://github.com/willdady/platypus/commit/bb199659bb1ebed0c8d991ff4e730691786a7e85))
* **frontend:** align Trigger card badges with Skill cards and hide empty filters ([#1427](https://github.com/willdady/platypus/issues/1427)) ([b2ee5d5](https://github.com/willdady/platypus/commit/b2ee5d57f45f3498c1f4b2fe64a10995de1e025c))
* **frontend:** block Skill delete while agent changes are unsaved ([#1413](https://github.com/willdady/platypus/issues/1413)) ([579d188](https://github.com/willdady/platypus/commit/579d188fa9da4454bb297109b41cbe498e2e87ba))
* **frontend:** disable New chat when the workspace has no providers ([#1431](https://github.com/willdady/platypus/issues/1431)) ([c4b5c1e](https://github.com/willdady/platypus/commit/c4b5c1e138cc847a4f91286a64e7bf56da1b4e5c))
* **frontend:** keep a Trigger timezone the User picked before the session loads ([#1414](https://github.com/willdady/platypus/issues/1414)) ([b6c294a](https://github.com/willdady/platypus/commit/b6c294a8a89f2fb9f3821695a7d4001956269e1a))
* **frontend:** show one clear button on the Chat and Skill search inputs ([#1425](https://github.com/willdady/platypus/issues/1425)) ([9f03309](https://github.com/willdady/platypus/commit/9f03309982382af5ca62edbeb4ee27f5283a5226))
* **frontend:** stop the Trigger timezone test timing out on CI ([#1419](https://github.com/willdady/platypus/issues/1419)) ([eef4ef5](https://github.com/willdady/platypus/commit/eef4ef512f65dbf141568b92852396f5dd4b2405))

## [3.19.0](https://github.com/willdady/platypus/compare/v3.18.0...v3.19.0) (2026-10-11)


### Features

* **backend:** trim whitespace around an imported SKILL.md body ([#1394](https://github.com/willdady/platypus/issues/1394)) ([a5d74c6](https://github.com/willdady/platypus/commit/a5d74c64b76ac6d1d815db49295ffdd945c91e2c))
* copy bundled Skills into the Sandbox on load ([#1396](https://github.com/willdady/platypus/issues/1396)) ([9f4521c](https://github.com/willdady/platypus/commit/9f4521c44de0d63ad0b050dc7fe78e8f5611e791))
* **frontend:** show the last run's status on each Trigger in the workspace home list ([3f652a0](https://github.com/willdady/platypus/commit/3f652a07ddd5cc6a076cb3dff34a88102887488b)), closes [#1379](https://github.com/willdady/platypus/issues/1379)
* let a User set their timezone for Agents and Triggers ([b7282d0](https://github.com/willdady/platypus/commit/b7282d09e310f445efd5de7d6bdeca7452aa26ad)), closes [#1345](https://github.com/willdady/platypus/issues/1345)
* store Skills as file bundles with zip import, export and readSkillFile ([#1391](https://github.com/willdady/platypus/issues/1391)) ([e9e114d](https://github.com/willdady/platypus/commit/e9e114dbaf07cdad9e3af0b6ed5a737889bd4f96))


### Bug Fixes

* **backend:** migrate stale 'schedule' Tool set ids to 'triggers' ([efa1d80](https://github.com/willdady/platypus/commit/efa1d805c40060a7d6aa656621b3f43c163413e3)), closes [#1380](https://github.com/willdady/platypus/issues/1380)
* **backend:** send a restrictive Content-Security-Policy on served files and serve SVGs as downloads ([649ed82](https://github.com/willdady/platypus/commit/649ed82e50ac66b16193c9e95ef0d4f09a763e3f))
* **backend:** tell the Agent a cron Trigger defaults to the User's timezone ([#1399](https://github.com/willdady/platypus/issues/1399)) ([56f58ff](https://github.com/willdady/platypus/commit/56f58ff801d56e6fe79671c8cb1560ad968232e1))

## [3.18.0](https://github.com/willdady/platypus/compare/v3.17.0...v3.18.0) (2026-10-10)


### Features

* **frontend:** drop the description from the skills menu ([#1370](https://github.com/willdady/platypus/issues/1370)) ([a86a2dc](https://github.com/willdady/platypus/commit/a86a2dca76c47821f2edafb89c3be84f98715ce6))
* **frontend:** filter the Workspace home Triggers list by type ([#1376](https://github.com/willdady/platypus/issues/1376)) ([99099a3](https://github.com/willdady/platypus/commit/99099a3bc6a9ef28a6107e513f10f720e01dbcdc))
* **frontend:** mark A2A Chats in the sidebar with an icon ([#1375](https://github.com/willdady/platypus/issues/1375)) ([55e758a](https://github.com/willdady/platypus/commit/55e758aeb7bb30c0745e5758498a19b9465f1ad4))
* let Agents create One-off Triggers that hide once fired and expire ([c6571e3](https://github.com/willdady/platypus/commit/c6571e3a33248b4bfa8114117ca7edcb2924733f)), closes [#1290](https://github.com/willdady/platypus/issues/1290)
* record a Notification's source Chat or Trigger run ([dc5f775](https://github.com/willdady/platypus/commit/dc5f7751393a528f08059eb9c9fc5fd548c748c9)), closes [#1229](https://github.com/willdady/platypus/issues/1229)
* transfer a Workspace to another member ([104638f](https://github.com/willdady/platypus/commit/104638f7e5a0f074512ced14ee73e86d0d9d1089)), closes [#1215](https://github.com/willdady/platypus/issues/1215)


### Bug Fixes

* close Workspace transfer races and tidy One-off Triggers ([#1374](https://github.com/willdady/platypus/issues/1374)) ([94fbc79](https://github.com/willdady/platypus/commit/94fbc790eda6348e3087364e4fd2ca001881b858))
* **frontend:** tighten icon spacing in the composer's attachments menu ([#1377](https://github.com/willdady/platypus/issues/1377)) ([06a90c0](https://github.com/willdady/platypus/commit/06a90c0be83a5124cb4a6010bc8010f6458d7ead))

## [3.17.0](https://github.com/willdady/platypus/compare/v3.16.1...v3.17.0) (2026-10-09)


### Features

* **backend:** announce Trigger run outcomes as Webhook-only trigger_run.* events ([#1362](https://github.com/willdady/platypus/issues/1362)) ([444ddd1](https://github.com/willdady/platypus/commit/444ddd10a5c05ff09ceba68a46b6f3c4eb19bc36))
* **backend:** record unloaded tool sets and failed tool calls on Trigger runs ([#1367](https://github.com/willdady/platypus/issues/1367)) ([3b27f10](https://github.com/willdady/platypus/commit/3b27f10c96f9e4c36276588b09d93c280acbe38b))


### Bug Fixes

* **backend:** accept a client-minted A2A contextId ([#1359](https://github.com/willdady/platypus/issues/1359)) ([b7ceea6](https://github.com/willdady/platypus/commit/b7ceea65cc24f45bd01ffe7bb5518b9c281ba410))
* **backend:** redact Shared Provider and MCP credentials on the Workspace surface ([ce1a257](https://github.com/willdady/platypus/commit/ce1a2574b45407516a678af72e76d2b4e0ffc64b))
* **docs:** correct drift found by a building-with-platypus audit ([#1364](https://github.com/willdady/platypus/issues/1364)) ([672c78c](https://github.com/willdady/platypus/commit/672c78c72021f99fb856bc304e428ec856ff071b))
* **docs:** resolve the claims the building-with-platypus audit left open ([#1366](https://github.com/willdady/platypus/issues/1366)) ([a43361b](https://github.com/willdady/platypus/commit/a43361be499a3c1e74af433942b83c11994202b2))
* **frontend:** offer Pin, Edit and Delete on a Chat only to the Workspace Owner ([#1363](https://github.com/willdady/platypus/issues/1363)) ([f6979b5](https://github.com/willdady/platypus/commit/f6979b547588945e2c91c23ed1063cbe2e16d7d0))

## [3.16.1](https://github.com/willdady/platypus/compare/v3.16.0...v3.16.1) (2026-10-08)


### Bug Fixes

* **backend:** answer an unknown A2A contextId with invalid params and a hint ([#1354](https://github.com/willdady/platypus/issues/1354)) ([f737168](https://github.com/willdady/platypus/commit/f737168745dd5db58792329ea92014c69e52cdc9))

## [3.16.0](https://github.com/willdady/platypus/compare/v3.15.2...v3.16.0) (2026-10-07)


### Features

* A2A load cap and call log ([#1268](https://github.com/willdady/platypus/issues/1268)) ([ea3b349](https://github.com/willdady/platypus/commit/ea3b3490a4804f66872b992efc5eebfaf17ce898))
* A2A push notifications when a Task ends ([#1265](https://github.com/willdady/platypus/issues/1265)) ([9bb1e0c](https://github.com/willdady/platypus/commit/9bb1e0c5b9cf3f6b1c89e74cd1bbf66d0efb555f))
* A2A token expiry, reminders and regeneration ([#1260](https://github.com/willdady/platypus/issues/1260)) ([a7cab86](https://github.com/willdady/platypus/commit/a7cab86b4773338fbf1faf4742dc1978c1eb7e69))
* add a test curl command to the Inbound Trigger token dialog and stop flagging new tokens as expiring ([#1227](https://github.com/willdady/platypus/issues/1227)) ([a7a692f](https://github.com/willdady/platypus/commit/a7a692fd3b6380f21aec77eb6f35053b3b47b585))
* add A2A endpoints, the Organization A2A gate and the public Agent Card ([#1252](https://github.com/willdady/platypus/issues/1252)) ([8e32e26](https://github.com/willdady/platypus/commit/8e32e260b665d4e14837c712fda026c8ba7bb9e7))
* add Inbound Triggers to fire an Agent from an authenticated HTTP call ([#1182](https://github.com/willdady/platypus/issues/1182)) ([ad64f5e](https://github.com/willdady/platypus/commit/ad64f5e268917b94aa6de21ff33e550e8801f5a0))
* **backend:** cancel A2A Tasks with CancelTask ([#1270](https://github.com/willdady/platypus/issues/1270)) ([7b9725b](https://github.com/willdady/platypus/commit/7b9725bef29006878e622706b15422c37ae655ed))
* **backend:** every stream on an A2A Task gets the same events ([a247852](https://github.com/willdady/platypus/commit/a2478527c8fcec1b1af1c569f76753f443cf90a2))
* **backend:** list an A2A token's Tasks with ListTasks ([#1292](https://github.com/willdady/platypus/issues/1292)) ([7aeaff8](https://github.com/willdady/platypus/commit/7aeaff866d9b27510ca15642df19124bffb0ccc6))
* **backend:** stream A2A Tasks with SendStreamingMessage and SubscribeToTask ([#1269](https://github.com/willdady/platypus/issues/1269)) ([21a1843](https://github.com/willdady/platypus/commit/21a184394acafaa15920b319756297f9cb11bec1))
* hold an A2A conversation with SendMessage and GetTask ([#1262](https://github.com/willdady/platypus/issues/1262)) ([90e1feb](https://github.com/willdady/platypus/commit/90e1feb7ac6560f9b401e9d19b36de0abc19b831))
* installer reports progress, checks ports first, and writes a README ([#1221](https://github.com/willdady/platypus/issues/1221)) ([3193ae3](https://github.com/willdady/platypus/commit/3193ae35b09ff8673a06b1d639909d555399c922))
* let Org Admins see and revoke every A2A endpoint and token ([#1261](https://github.com/willdady/platypus/issues/1261)) ([e93d79a](https://github.com/willdady/platypus/commit/e93d79a0bc8fa5f83fc07b0d2428f9fa4bc185e2))
* memory settings on A2A endpoints ([#1264](https://github.com/willdady/platypus/issues/1264)) ([6bcdc93](https://github.com/willdady/platypus/commit/6bcdc9330cf1d44f7b3da39e73ba53caa9dc1787))


### Bug Fixes

* A2A docs say the run cap is per instance and what regenerating a token keeps ([65f0d40](https://github.com/willdady/platypus/commit/65f0d403fe90586f85fbfc1e2c978f1037ea5480))
* an A2A Task keeps its final state after its Chat moves on ([#1267](https://github.com/willdady/platypus/issues/1267)) ([fbd360d](https://github.com/willdady/platypus/commit/fbd360d74b4bf30e63ba4279c27b42be1e5c6160))
* **backend:** a banned Owner's Triggers and A2A endpoints stop acting as them ([#1322](https://github.com/willdady/platypus/issues/1322)) ([64115d8](https://github.com/willdady/platypus/commit/64115d890a69a666c08cdea579d091ee66108d02))
* **backend:** a run lost to a crash or deploy frees its Chat within a minute ([#1324](https://github.com/willdady/platypus/issues/1324)) ([b165730](https://github.com/willdady/platypus/commit/b165730f8c65aaac0be692c73db59f04e7be603c))
* **backend:** accept an A2A data part holding null ([ea006e9](https://github.com/willdady/platypus/commit/ea006e9d069cef4d09a1225d7fe134a5fe10368d)), closes [#1338](https://github.com/willdady/platypus/issues/1338)
* **backend:** an A2A Chat honours its endpoint's Include Memories for Memory tools and Owner turns ([#1321](https://github.com/willdady/platypus/issues/1321)) ([7b7e2d1](https://github.com/willdady/platypus/commit/7b7e2d13bae0b79a6d091f2e17aaf747574bd02a))
* **backend:** an A2A message sent twice at once starts one conversation ([#1318](https://github.com/willdady/platypus/issues/1318)) ([ed51f97](https://github.com/willdady/platypus/commit/ed51f973d89364300c31b79ac9b59a2b98d6932d))
* **backend:** an A2A Task reads working from its first output, and a null data part is accepted ([#1342](https://github.com/willdady/platypus/issues/1342)) ([e00c9fc](https://github.com/willdady/platypus/commit/e00c9fcbf1f07055c37f0d9c181149469abf6f3d))
* **backend:** an A2A Task reads working while its run's first step streams ([82b1486](https://github.com/willdady/platypus/commit/82b1486181a562902eaa8f218314c3d29999f32a)), closes [#1337](https://github.com/willdady/platypus/issues/1337)
* **backend:** an A2A token reaches only the Chats and Tasks it started ([#1316](https://github.com/willdady/platypus/issues/1316)) ([cc422b7](https://github.com/willdady/platypus/commit/cc422b7c282864fd62f16e67e1bf017e9fdf3430))
* **backend:** an ended A2A Task keeps its reply and state, and every end is pushed ([#1325](https://github.com/willdady/platypus/issues/1325)) ([44d17b5](https://github.com/willdady/platypus/commit/44d17b51a1e461fec35bd627b9243e8a13ddc429))
* **backend:** answer malformed A2A JSON-RPC with the spec's error codes ([367fdb6](https://github.com/willdady/platypus/commit/367fdb6c749eb4012094f115ac1f15a90d6843e5))
* **backend:** bound the last-used throttle maps for A2A tokens and Inbound Triggers ([#1287](https://github.com/willdady/platypus/issues/1287)) ([7fe6295](https://github.com/willdady/platypus/commit/7fe6295b0d166de5c7bb683a72d33bc5941729d2))
* **backend:** cap concurrent A2A streams and blocking waits ([#1323](https://github.com/willdady/platypus/issues/1323)) ([59c8a21](https://github.com/willdady/platypus/commit/59c8a21659e0d326c5d9e4528e753bc77d1865bd))
* **backend:** cap the A2A JSON-RPC request body ([#1280](https://github.com/willdady/platypus/issues/1280)) ([b55d547](https://github.com/willdady/platypus/commit/b55d54710950b4637f6cb13d6c3df78b05b1a57a))
* **backend:** close A2A TCK gaps and accept ADR-0032 ([#1283](https://github.com/willdady/platypus/issues/1283)) ([446ad69](https://github.com/willdady/platypus/commit/446ad691cf0fe5342ff400b763dac9c1ce232536))
* **backend:** close small A2A 1.0 conformance gaps in the Agent Card and request params ([93d6bee](https://github.com/willdady/platypus/commit/93d6bee93d7d836f6141b2639547bb9b6a29c8f9))
* **backend:** frame A2A data parts as data, not instructions ([#1279](https://github.com/willdady/platypus/issues/1279)) ([825b09d](https://github.com/willdady/platypus/commit/825b09d0ea0549cda0f8a3afdac7dde8c7a2d76b))
* **backend:** harden A2A push notifications against internal requests and replay ([#1319](https://github.com/willdady/platypus/issues/1319)) ([9a08dff](https://github.com/willdady/platypus/commit/9a08dffcf7c84e5a3630af9ee6894924fe21924e))
* **backend:** hold the one-run-per-Chat lock and cancel across backend instances ([#1253](https://github.com/willdady/platypus/issues/1253)) ([249d415](https://github.com/willdady/platypus/commit/249d415a6e423af2b21cfc2093057f314c55a41c))
* **backend:** keep an A2A Chat's client label after its token is deleted ([#1286](https://github.com/willdady/platypus/issues/1286)) ([58f6ebe](https://github.com/willdady/platypus/commit/58f6ebe23764f03f0380ac0ec65a8e71396e2b8d))
* **backend:** leave an Inbound Trigger's Last rejected alone on a 429 at capacity ([#1288](https://github.com/willdady/platypus/issues/1288)) ([92e8cef](https://github.com/willdady/platypus/commit/92e8cefafa6914e94b4e5988671a3f5589d8a33b))
* **backend:** let a super admin's Workspace Triggers and A2A endpoints run without Org membership ([#1291](https://github.com/willdady/platypus/issues/1291)) ([1fbd8ff](https://github.com/willdady/platypus/commit/1fbd8ff91113a1b6dd82be0c84082a85fc1a3667))
* **backend:** make provider memory_extraction_model_id NOT NULL in migrations ([#1353](https://github.com/willdady/platypus/issues/1353)) ([36102da](https://github.com/willdady/platypus/commit/36102daabc1712ddb47f4dd2865dc206a645acc5))
* **backend:** only the call that starts an A2A turn creates its Task ([#1317](https://github.com/willdady/platypus/issues/1317)) ([c81acef](https://github.com/willdady/platypus/commit/c81aceff320207f4a87807236b4a7ccf5744cc5e))
* **backend:** record an A2A Task's end before its Chat is released ([92e6506](https://github.com/willdady/platypus/commit/92e6506bf5b43bdb67a867f197474ea0e9166962))
* **backend:** refuse a busy A2A Chat with a typed error ([#1278](https://github.com/willdady/platypus/issues/1278)) ([820b07d](https://github.com/willdady/platypus/commit/820b07da4aa24daada776e00576250876092cd34))
* **backend:** refuse a busy A2A Chat with its Task before taking a run slot ([#1285](https://github.com/willdady/platypus/issues/1285)) ([bd245ac](https://github.com/willdady/platypus/commit/bd245ac19a9fe16932b05b6bda61e5c920623d31))
* **backend:** revoking A2A access stops the work already running ([#1320](https://github.com/willdady/platypus/issues/1320)) ([dd89994](https://github.com/willdady/platypus/commit/dd899943e13861e6ec46bc3263b543d5b9c68888))
* **docs:** correct backend configuration, Workspace settings and Trigger claims ([#1224](https://github.com/willdady/platypus/issues/1224)) ([a6c2372](https://github.com/willdady/platypus/commit/a6c23726c2baf63d02cbd7a3a542d007752d27cd))
* **docs:** correct Inbound Trigger gate and Last rejected claims ([#1230](https://github.com/willdady/platypus/issues/1230)) ([b7cce3c](https://github.com/willdady/platypus/commit/b7cce3cbc4159f653472510e8b98ad8598711572))
* **docs:** say queueing Inbound Trigger calls for a busy record is the caller's job ([#1235](https://github.com/willdady/platypus/issues/1235)) ([60a123c](https://github.com/willdady/platypus/commit/60a123c103a6951052fcdd20026842dbf6d389d4))
* **frontend:** always show an issued A2A token, and tidy the A2A endpoint screens ([ad3876f](https://github.com/willdady/platypus/commit/ad3876f11585720bba7dd222df718cb47414f2fd))
* **frontend:** give every Alert an icon and title, and use Alert for form notices ([#1232](https://github.com/willdady/platypus/issues/1232)) ([e64a1f7](https://github.com/willdady/platypus/commit/e64a1f7b9533bd77e09b1a8ebc915fcb16691ae6))
* **frontend:** hide Inbound Trigger fields when the Organization disallows them ([#1225](https://github.com/willdady/platypus/issues/1225)) ([1e5c305](https://github.com/willdady/platypus/commit/1e5c3053b235db509a454a12e32a2328933c5255))
* **frontend:** lock the Workspace Inbound Trigger switch unless the Organization allows Selected workspaces ([#1226](https://github.com/willdady/platypus/issues/1226)) ([0acbce3](https://github.com/willdady/platypus/commit/0acbce3f7f39973ebfdec63a4680c0562856d8f9))
* **frontend:** make copy buttons work when Platypus is served over plain HTTP ([#1234](https://github.com/willdady/platypus/issues/1234)) ([cf1d6de](https://github.com/willdady/platypus/commit/cf1d6de8b453820c9736fb5ff5d582db71d91287))
* **frontend:** open the workspace wizard's Provider step on Shared providers ([#1222](https://github.com/willdady/platypus/issues/1222)) ([955bc28](https://github.com/willdady/platypus/commit/955bc28183b149459e29a2aa08e739fbc7ded247))
* **frontend:** show the focus border on outline buttons in dark mode ([#1236](https://github.com/willdady/platypus/issues/1236)) ([5d447e5](https://github.com/willdady/platypus/commit/5d447e503dba42adf64dcc07f53c02710e22e3b8))
* **frontend:** smooth the A2A endpoint create flow ([#1282](https://github.com/willdady/platypus/issues/1282)) ([1dfd537](https://github.com/willdady/platypus/commit/1dfd537bfec6cb8502316e53c4cc478fc1199af7))

## [3.15.2](https://github.com/willdady/platypus/compare/v3.15.1...v3.15.2) (2026-10-03)


### Bug Fixes

* **frontend:** create the better-auth client once instead of on every render attempt ([#1218](https://github.com/willdady/platypus/issues/1218)) ([59738be](https://github.com/willdady/platypus/commit/59738be06e5609e2ed9ac95455bc3b87d29ab5b2))

## [3.15.1](https://github.com/willdady/platypus/compare/v3.15.0...v3.15.1) (2026-10-03)


### Bug Fixes

* **backend:** exempt /auth/get-session from better-auth's built-in rate limiter ([#1216](https://github.com/willdady/platypus/issues/1216)) ([ae80f3e](https://github.com/willdady/platypus/commit/ae80f3eeb339a670f36af5f56683e5b613c4d871))

## [3.15.0](https://github.com/willdady/platypus/compare/v3.14.0...v3.15.0) (2026-10-03)


### Features

* **frontend:** add Organization settings to the workspace switcher ([#1207](https://github.com/willdady/platypus/issues/1207)) ([30f04a3](https://github.com/willdady/platypus/commit/30f04a33383b8baaa676ee04956a952d3155ef35))
* **frontend:** make the header cog a Workspace settings menu and link each settings page from the user menu ([#1214](https://github.com/willdady/platypus/issues/1214)) ([ae1cd52](https://github.com/willdady/platypus/commit/ae1cd527ba66a763dfa1d19f399d655b7dde672d))
* **frontend:** show a Workspace settings cogwheel in the header on every workspace page ([#1205](https://github.com/willdady/platypus/issues/1205)) ([9f3e94f](https://github.com/willdady/platypus/commit/9f3e94fb4aca78587e32941017f057c09a758ad1))


### Bug Fixes

* **backend:** clamp chat paging, escape search wildcards, 404 a missing widget ([#1203](https://github.com/willdady/platypus/issues/1203)) ([d3d38e9](https://github.com/willdady/platypus/commit/d3d38e9213f71efb0b968596a7d235640ddbdd00))
* **backend:** disable a removed member's Triggers when they leave the Organization ([7cc4b10](https://github.com/willdady/platypus/commit/7cc4b10ccc8b9235d9f9954e71fe831d8224a5cf))
* **backend:** don't serve an MCP's last-known tool listing when it rejects its credentials ([#1200](https://github.com/willdady/platypus/issues/1200)) ([525c638](https://github.com/willdady/platypus/commit/525c638b05ae7b7cd04f6611a995d48c6e839fe2))
* **backend:** never strand a Cron Trigger, and release the scheduler lock before its runs finish ([#1210](https://github.com/willdady/platypus/issues/1210)) ([f32158e](https://github.com/willdady/platypus/commit/f32158e1f084580d50bfe1d0d03ccd6d145d42e0))
* **backend:** skip an MCP's fetch for 60s after one fails ([#1211](https://github.com/willdady/platypus/issues/1211)) ([572e740](https://github.com/willdady/platypus/commit/572e740df6e4024f0e97d8129069482b6ed3bda0))
* **backend:** stop firing Triggers in Workspaces whose owner left the Organization ([2b1349f](https://github.com/willdady/platypus/commit/2b1349fdcf276fe58365e4459ccfa8fce247fb30))
* **docs:** correct building-with-platypus claims that drifted from the code ([#1202](https://github.com/willdady/platypus/issues/1202)) ([4f4c5f0](https://github.com/willdady/platypus/commit/4f4c5f0067ede3016128818524762ad42c4119a4))
* **frontend:** don't sign the user out when the session read fails ([#1212](https://github.com/willdady/platypus/issues/1212)) ([d6bc7cd](https://github.com/willdady/platypus/commit/d6bc7cd0492efc82315b8d8e3e5e0cfc3f94dc95))
* **frontend:** flush better-auth unmount timers in the invite session test ([#1197](https://github.com/willdady/platypus/issues/1197)) ([c82635d](https://github.com/willdady/platypus/commit/c82635dd4a17aad440fbee6b8827f7f9f48e7386))
* **frontend:** hide Add workspace and Organization settings from members who can't use them ([#1208](https://github.com/willdady/platypus/issues/1208)) ([ea8b6c2](https://github.com/willdady/platypus/commit/ea8b6c2bc5f5da6637b5013c8e99b6defdd2d7dd))
* **frontend:** make the external-link confirmation work inside dialogs and notifications ([#1213](https://github.com/willdady/platypus/issues/1213)) ([06509c7](https://github.com/willdady/platypus/commit/06509c77fc5f8368a6cd7714e099cf9a6fb45bd0))
* **frontend:** refuse a Direct turn with an out-of-range sampling setting ([#1198](https://github.com/willdady/platypus/issues/1198)) ([4f16a6c](https://github.com/willdady/platypus/commit/4f16a6c26bdb54b1c042f2541edd63c8fbd68571))
* **frontend:** render lists in the Notification bell and unwrap other Markdown ([#1206](https://github.com/willdady/platypus/issues/1206)) ([14e8f0f](https://github.com/willdady/platypus/commit/14e8f0f9d0a76309fec19e073454960cf2930bf5))

## [3.14.0](https://github.com/willdady/platypus/compare/v3.13.0...v3.14.0) (2026-10-02)


### Features

* add one-line installer at platypus.chat/install.sh ([#1117](https://github.com/willdady/platypus/issues/1117)) ([85e9515](https://github.com/willdady/platypus/commit/85e9515d53a36829d1c0b019fc27e7efdd82c8f2))
* **backend:** serve an MCP's last-known tool listing when a turn fails to fetch it ([#1110](https://github.com/willdady/platypus/issues/1110)) ([7fb82a4](https://github.com/willdady/platypus/commit/7fb82a45038b51bd5ea55252acb3324863959f05))


### Bug Fixes

* **backend:** answer invitations by id only from a verified address ([53f26e4](https://github.com/willdady/platypus/commit/53f26e423a95623c454b5bd98050d0dca28a720d))
* **backend:** bound a stale MCP tool's connect by the resolve deadline and run abort ([#1191](https://github.com/willdady/platypus/issues/1191)) ([0902b9a](https://github.com/willdady/platypus/commit/0902b9af26fd3e16b128d93047883f33f1791b12))
* **backend:** enforce one global Context per user and one membership per Organization ([#1160](https://github.com/willdady/platypus/issues/1160)) ([6f2f8d5](https://github.com/willdady/platypus/commit/6f2f8d5de7bf29169200cfd54b31525430c69fd0))
* **backend:** finish a run failed when it throws after adopting its turn ([#1152](https://github.com/willdady/platypus/issues/1152)) ([0ccae95](https://github.com/willdady/platypus/commit/0ccae95cd5456cf3415de6467d51cf310be88ec0))
* **backend:** index foreign keys that deletes scan and let an inviter be deleted ([#1166](https://github.com/willdady/platypus/issues/1166)) ([9faf0ad](https://github.com/willdady/platypus/commit/9faf0ad460837f735818f2bd4cdb09bb60496baf))
* **backend:** keep each user's most recently edited global Context when deduplicating ([#1176](https://github.com/willdady/platypus/issues/1176)) ([bcfd5d9](https://github.com/willdady/platypus/commit/bcfd5d9945d71fd8bf9396dcc0a5107957309e9c))
* **backend:** keep SSH sandbox connection drops from crashing the backend or cutting off long commands ([#1154](https://github.com/willdady/platypus/issues/1154)) ([ef6adca](https://github.com/willdady/platypus/commit/ef6adca89712c9eb86deb8186d4c2f2c22cd264d))
* **backend:** kill a Docker sandbox command that times out or is aborted ([#1161](https://github.com/willdady/platypus/issues/1161)) ([a151ee0](https://github.com/willdady/platypus/commit/a151ee0b51881dcef579fbf22f4b035fb56e4dab))
* **backend:** kill a Docker sandbox file read when the turn is cancelled ([#1192](https://github.com/willdady/platypus/issues/1192)) ([9d5f6f4](https://github.com/willdady/platypus/commit/9d5f6f495f7ea24b07bde6f7ac7758009edcb669))
* **backend:** let an expired or declined invitation be re-sent to the same email ([#1170](https://github.com/willdady/platypus/issues/1170)) ([2de4b68](https://github.com/willdady/platypus/commit/2de4b6833b97a318fee0c1a9004efdd8280bdb96))
* **backend:** retry a failed Trigger event flush and log flush failures ([#1151](https://github.com/willdady/platypus/issues/1151)) ([5c754c8](https://github.com/willdady/platypus/commit/5c754c8b046c701d70e783dd5954de5f0b7014ea))
* **backend:** return 409 when deleting a Workspace Agent or Provider still in use ([#1163](https://github.com/willdady/platypus/issues/1163)) ([c5fb8be](https://github.com/willdady/platypus/commit/c5fb8befbd0ebaf68716348405feb922a09e95d7))
* **backend:** serialise migrations and the first-boot seed across replicas ([#1168](https://github.com/willdady/platypus/issues/1168)) ([ecf5137](https://github.com/willdady/platypus/commit/ecf513782f42b520f65cbca439f04db359e1d85f))
* **backend:** stop a hung Tool set factory or MCP server blocking turn preparation ([#1164](https://github.com/willdady/platypus/issues/1164)) ([0488324](https://github.com/willdady/platypus/commit/04883244df4082496da4821c130164088987556c))
* **backend:** stop SSH shell.exec running the command when cd into cwd fails ([#1159](https://github.com/willdady/platypus/issues/1159)) ([a5e25e1](https://github.com/willdady/platypus/commit/a5e25e1225fc83f3af83b3a771b5781be3f1d74c))
* **backend:** subscribe a Webhook created without events to card.moved too ([#1194](https://github.com/willdady/platypus/issues/1194)) ([eb5c5f6](https://github.com/willdady/platypus/commit/eb5c5f6b780d707dfbb396b560ce5086fdb4c151))
* **backend:** take and release the scheduler advisory lock on one connection ([#1153](https://github.com/willdady/platypus/issues/1153)) ([363eb77](https://github.com/willdady/platypus/commit/363eb77369c4f73285f87dbc217e9ff94b5b276a))
* **docs:** correct labels and behaviour in the building-with-platypus guides ([#1195](https://github.com/willdady/platypus/issues/1195)) ([b4864be](https://github.com/willdady/platypus/commit/b4864be1123df53ccdc0abe15e5c83d68c855cc1))
* **frontend:** clear timers and intervals when components unmount ([#1185](https://github.com/willdady/platypus/issues/1185)) ([a9480f0](https://github.com/willdady/platypus/commit/a9480f0fa0ab035e3406d062b6d354b7c577c1e2))
* **frontend:** give every icon-only button an accessible name ([#1169](https://github.com/willdady/platypus/issues/1169)) ([f9ec709](https://github.com/willdady/platypus/commit/f9ec70920d35f5cdf8c4802c4fce219145c913bd))
* **frontend:** keep cached data during pull-to-refresh ([#1149](https://github.com/willdady/platypus/issues/1149)) ([66e7a0c](https://github.com/willdady/platypus/commit/66e7a0c03fc2dbe4e4553f55779239eab7e2d818))
* **frontend:** show agent avatars as circles ([#1107](https://github.com/willdady/platypus/issues/1107)) ([726f5e3](https://github.com/willdady/platypus/commit/726f5e3fce238496c328ab0b79f234035b808e4e))
* **frontend:** show an error with retry instead of an empty state when a fetch fails ([#1165](https://github.com/willdady/platypus/issues/1165)) ([02ccce1](https://github.com/willdady/platypus/commit/02ccce10091c9e4b035f509d47b06b3884e63eb6))
* **frontend:** stop claiming the Trigger runs page lists every run ([#1173](https://github.com/willdady/platypus/issues/1173)) ([5726378](https://github.com/willdady/platypus/commit/5726378d91e0135beef6c452e742bbed29cca722))
* match maxRunsToKeep's HTTP-create default to the trigger column and form ([#1155](https://github.com/willdady/platypus/issues/1155)) ([17bc09f](https://github.com/willdady/platypus/commit/17bc09f862c9895b652bbdfa611b2edf94030466))
* refuse an admin password, email or host the installer can't use before writing anything ([#1193](https://github.com/willdady/platypus/issues/1193)) ([31df17b](https://github.com/willdady/platypus/commit/31df17bb5374be715cebb94f525003502eae819c))
* **schemas:** enforce sampling bounds and make every Chat update field optional ([#1174](https://github.com/willdady/platypus/issues/1174)) ([37504ff](https://github.com/willdady/platypus/commit/37504fff8ff499b77cf34c18f05c7e519b4e2d78))
* **schemas:** stop partial update schemas filling in Zod defaults ([#1150](https://github.com/willdady/platypus/issues/1150)) ([aaeeb23](https://github.com/willdady/platypus/commit/aaeeb2339773c243245e675e305791c3b8604077))

## [3.13.0](https://github.com/willdady/platypus/compare/v3.12.1...v3.13.0) (2026-09-27)


### Features

* **frontend:** blink a dot on the tab favicon while the open Chat's run may be live ([#1102](https://github.com/willdady/platypus/issues/1102)) ([ecc0806](https://github.com/willdady/platypus/commit/ecc0806f98b2bdd59dbb08e50545f99afd3d1f6c))


### Bug Fixes

* **frontend:** show a new Agent avatar without a hard refresh ([#1104](https://github.com/willdady/platypus/issues/1104)) ([aeb0f6d](https://github.com/willdady/platypus/commit/aeb0f6d3bc9df9aa67de55a47aeaf36f8bd55873))

## [3.12.1](https://github.com/willdady/platypus/compare/v3.12.0...v3.12.1) (2026-09-27)


### Bug Fixes

* **frontend:** copy plugin-sdk into the frontend image build ([#1100](https://github.com/willdady/platypus/issues/1100)) ([72f92f0](https://github.com/willdady/platypus/commit/72f92f0054741cd28d139d6867e4ec4940d6978c))

## [3.12.0](https://github.com/willdady/platypus/compare/v3.11.1...v3.12.0) (2026-09-27)


### Features

* **backend:** add optional fsReadBytes / fsWriteBytes to SandboxBackend ([#1075](https://github.com/willdady/platypus/issues/1075)) ([593daed](https://github.com/willdady/platypus/commit/593daed8504ba2c8fe79544e2c8b6899fc577e96))
* fsDownload tool offers a Sandbox file as a download button ([#1087](https://github.com/willdady/platypus/issues/1087)) ([590fcae](https://github.com/willdady/platypus/commit/590fcaef0b8e4d8979783c0b0e1382b6a71275f1))
* upload files to the Sandbox from the chat composer ([#1090](https://github.com/willdady/platypus/issues/1090)) ([558a49a](https://github.com/willdady/platypus/commit/558a49a7c6985645975b489b196df094415e9845))


### Bug Fixes

* **backend:** hand a Sandbox's destroy the same context its tool calls get ([#1077](https://github.com/willdady/platypus/issues/1077)) ([9ccf7d8](https://github.com/willdady/platypus/commit/9ccf7d8cd2f2fa523a292326d316eadea97fc572))
* **backend:** log a plugin load failure as a fatal startup line ([#1076](https://github.com/willdady/platypus/issues/1076)) ([497b5e8](https://github.com/willdady/platypus/commit/497b5e8792892ab02a474dbd0f6685f55a67d2c6))
* **backend:** tear down Sandboxes before Organization delete cascade ([#1094](https://github.com/willdady/platypus/issues/1094)) ([eee7803](https://github.com/willdady/platypus/commit/eee78030951fb2a0d038f17968f3d319f9e4c6a0))
* **docs:** correct concepts claims that drifted from the code ([#1092](https://github.com/willdady/platypus/issues/1092)) ([150a6ad](https://github.com/willdady/platypus/commit/150a6ad1c565b91ae69b77caf9e34c2eb7f7e33b))
* **docs:** correct the Extending overview and first-plugin walkthrough against the code ([#1079](https://github.com/willdady/platypus/issues/1079)) ([d1edae0](https://github.com/willdady/platypus/commit/d1edae04f50415c76107c0a47af42be00b151604))
* **docs:** correct the installing-plugins page against the code ([#1078](https://github.com/willdady/platypus/issues/1078)) ([3aab527](https://github.com/willdady/platypus/commit/3aab52774835cdd881c5e76f41d5bc41c35a28ca))
* **docs:** correct the Plugin API and config page against the code ([#1083](https://github.com/willdady/platypus/issues/1083)) ([5e6d3c5](https://github.com/willdady/platypus/commit/5e6d3c5bf9b5e84ef9e7ac244b0f60e2d13f1a06))
* **docs:** correct the Sandbox backends page against the code ([#1082](https://github.com/willdady/platypus/issues/1082)) ([59ec590](https://github.com/willdady/platypus/commit/59ec590c64ca05da4f7e0accb771db16eb788eb4))
* **docs:** correct the Tool sets page against the code ([#1080](https://github.com/willdady/platypus/issues/1080)) ([99f06f1](https://github.com/willdady/platypus/commit/99f06f10966926c6fab3212a2be390a991a22f06))
* **docs:** correct the Web-search backends page against the code ([#1081](https://github.com/willdady/platypus/issues/1081)) ([978227d](https://github.com/willdady/platypus/commit/978227d0be1a38a3d51b0d02e0f9c1738f4d6c2e))
* **docs:** stop claiming every plugin-config boot error names the Plugin ([#1093](https://github.com/willdady/platypus/issues/1093)) ([4db944c](https://github.com/willdady/platypus/commit/4db944c496996bb67b0ab65a5d198f25a68725f9))
* **frontend:** match Create Workspace loading fallback to the wizard layout ([#1095](https://github.com/willdady/platypus/issues/1095)) ([471946a](https://github.com/willdady/platypus/commit/471946a07f906710bd5e49cc6e674f18e3aece6e))
* **frontend:** name and tooltip every icon-only composer tool button ([#1096](https://github.com/willdady/platypus/issues/1096)) ([c88c740](https://github.com/willdady/platypus/commit/c88c740667223c5cc39d4617d5204d1f90f7bff9))

## [3.11.1](https://github.com/willdady/platypus/compare/v3.11.0...v3.11.1) (2026-09-26)


### Bug Fixes

* **backend:** offer memorySearch only when the Workspace has an embedding Provider ([e264686](https://github.com/willdady/platypus/commit/e264686111b6ef6c5133df9b4081dd363a5c14de))
* **backend:** stop naming /workspace as the sandbox root in the system prompt ([8eaf8df](https://github.com/willdady/platypus/commit/8eaf8df669ffc53cb7b5c92ddc44df4d00eb6c94))
* **docs:** correct concepts claims that drifted from the code ([#1057](https://github.com/willdady/platypus/issues/1057)) ([95b0878](https://github.com/willdady/platypus/commit/95b08785803f2378650b563461b3e32c5222809c))
* **frontend:** stop promising Skills and Sub-Agents to agentless Chats ([7efe0e4](https://github.com/willdady/platypus/commit/7efe0e4cf6ca60c5aebf057928abd1723273cb4b))
* show when an SSH Sandbox has a stored private key ([bf76587](https://github.com/willdady/platypus/commit/bf765873512e0d2d0ccb466352891ff20138e2b6))
* stop the SSH Sandbox form silently dropping a passphrase ([#1066](https://github.com/willdady/platypus/issues/1066)) ([c76035a](https://github.com/willdady/platypus/commit/c76035a3d1d81deb9f18634f16f567ad9df73b0a))

## [3.11.0](https://github.com/willdady/platypus/compare/v3.10.2...v3.11.0) (2026-09-26)


### Features

* add a custom backend image example that installs a third-party plugin ([#1050](https://github.com/willdady/platypus/issues/1050)) ([7431f37](https://github.com/willdady/platypus/commit/7431f37014162db25b954784920b6f980a39fa1a))
* **backend:** configure each plugin through its own PLATYPUS_PLUGIN_CONFIG_&lt;NAME&gt; var ([#1052](https://github.com/willdady/platypus/issues/1052)) ([e48405f](https://github.com/willdady/platypus/commit/e48405fa2ab88c194060591ace094cc349b4634c))
* **backend:** plugin API v3 requires SandboxCallOptions and drops v1 ([#1054](https://github.com/willdady/platypus/issues/1054)) ([bbca774](https://github.com/willdady/platypus/commit/bbca774a29ed1d8cf3990ae6227db44318adaeb2))
* **docs:** add an installing-plugins page ([#1051](https://github.com/willdady/platypus/issues/1051)) ([0fe8a86](https://github.com/willdady/platypus/commit/0fe8a8617a450e11a6fed26d5da17f41596727db))
* walk a new workspace through a setup wizard ([#1036](https://github.com/willdady/platypus/issues/1036)) ([869858b](https://github.com/willdady/platypus/commit/869858ba7bc5828d3b4ec0e4436571a7e1b2d34b))


### Bug Fixes

* **docs:** recast the standup bot worked example as a daily board digest ([#1042](https://github.com/willdady/platypus/issues/1042)) ([ca89447](https://github.com/willdady/platypus/commit/ca894475b114b7b9d9df57b14a3df50267050a98))
* **sdk:** publish the built entry instead of index.ts ([#1049](https://github.com/willdady/platypus/issues/1049)) ([3d62f5e](https://github.com/willdady/platypus/commit/3d62f5e6cc7023ed50324d35edb907dd1d535a7d))

## [3.10.2](https://github.com/willdady/platypus/compare/v3.10.1...v3.10.2) (2026-09-25)


### Bug Fixes

* **backend:** read a zone-less convertTimezone input in fromTimezone ([#1031](https://github.com/willdady/platypus/issues/1031)) ([43aae57](https://github.com/willdady/platypus/commit/43aae57912ac3a51e0ba9f065c3decadd24977f7))
* **backend:** return the updated organization object from PUT /organizations/:orgId ([#1029](https://github.com/willdady/platypus/issues/1029)) ([697b202](https://github.com/willdady/platypus/commit/697b202e4c0aca2033ba559eab9706bad66e2487))
* **backend:** stop scheduleAligned firing twice on an interval boundary ([#1030](https://github.com/willdady/platypus/issues/1030)) ([31eb097](https://github.com/willdady/platypus/commit/31eb0973bfe28cde91e29a589f5ad7d7b6a982e6))
* **backend:** write the Chat terminal status even when storing the reply fails ([#1033](https://github.com/willdady/platypus/issues/1033)) ([b3bde68](https://github.com/willdady/platypus/commit/b3bde68ea295aa9c843d19fb483fed75c74b2c83))
* **frontend:** drop tooltips from the Alternative switcher ([#1035](https://github.com/willdady/platypus/issues/1035)) ([e03f1f0](https://github.com/willdady/platypus/commit/e03f1f0d59cdc40a10366b6ffcc43a200371cd84))
* **frontend:** give the notifications bell and sidebar chat menu buttons accessible names ([#1032](https://github.com/willdady/platypus/issues/1032)) ([e9022a7](https://github.com/willdady/platypus/commit/e9022a7523ed17d332554ab3aadfccbe19923131))

## [3.10.1](https://github.com/willdady/platypus/compare/v3.10.0...v3.10.1) (2026-09-25)


### Bug Fixes

* **frontend:** show the Alternatives arrows as soon as an edit or regenerate finishes ([#1018](https://github.com/willdady/platypus/issues/1018)) ([fe62371](https://github.com/willdady/platypus/commit/fe62371cc584e9d0bc9b0dc85ae42f4f09b0e807))
* **frontend:** stop re-reading the whole Chat every 3s while its reply streams ([#1020](https://github.com/willdady/platypus/issues/1020)) ([354666b](https://github.com/willdady/platypus/commit/354666bd336e027bd30b9847677ae395f5d4d1b2))

## [3.10.0](https://github.com/willdady/platypus/compare/v3.9.4...v3.10.0) (2026-09-25)


### Features

* keep edited and regenerated messages as Alternatives you can switch between ([#1014](https://github.com/willdady/platypus/issues/1014)) ([0a34eb0](https://github.com/willdady/platypus/commit/0a34eb015a4b1b63ee83bc8feb2e37117ac0d7c5))


### Bug Fixes

* **backend:** extract memory only from messages added since the last pass ([#1015](https://github.com/willdady/platypus/issues/1015)) ([38274db](https://github.com/willdady/platypus/commit/38274dbbcb3e0f99b6d6c6dc26eb8726d5e8bff4))
* correct the Concepts and Administering docs against the code ([#1016](https://github.com/willdady/platypus/issues/1016)) ([6353dc6](https://github.com/willdady/platypus/commit/6353dc6d9d19ace670bbf6913715e92b9ca43ca5))
* **frontend:** stop the Chat skeleton flickering on reload ([#1013](https://github.com/willdady/platypus/issues/1013)) ([410788d](https://github.com/willdady/platypus/commit/410788df2f9a19a3a9b8bde83c3b55fe403e76de))
* keep a failed regenerate's reply reachable and save the last Alternative clicked ([#1017](https://github.com/willdady/platypus/issues/1017)) ([882a67c](https://github.com/willdady/platypus/commit/882a67c9437d1b76669186d94fa90f0cddd25253))
* persist message deletion immediately and stop edits destroying stored messages ([#1010](https://github.com/willdady/platypus/issues/1010)) ([243c036](https://github.com/willdady/platypus/commit/243c0368f9c2295ed5675885c94be4382aa8c82d))

## [3.9.4](https://github.com/willdady/platypus/compare/v3.9.3...v3.9.4) (2026-09-24)


### Bug Fixes

* **backend:** resolve a Workspace's memory Providers through its Attachments ([3ee45f7](https://github.com/willdady/platypus/commit/3ee45f7abf0f3802ffa75eccb65d0b94afb81e03))
* correct the Administering docs against the sharing and ownership code ([#1009](https://github.com/willdady/platypus/issues/1009)) ([ee2ffa8](https://github.com/willdady/platypus/commit/ee2ffa8e7c3753671636a3fd99e3c05b294d5822))
* **frontend:** keep the org picker up when switching organizations ([#1006](https://github.com/willdady/platypus/issues/1006)) ([f80c85e](https://github.com/willdady/platypus/commit/f80c85e142547919e2802a5c1919779e878d2327))

## [3.9.3](https://github.com/willdady/platypus/compare/v3.9.2...v3.9.3) (2026-09-24)


### Bug Fixes

* **backend:** apply the egress guard to webhook URLs ([7998da7](https://github.com/willdady/platypus/commit/7998da755f43864af15d7a5bf5b8d80df516743f))
* **frontend:** make loading skeletons match the loaded UI ([#1001](https://github.com/willdady/platypus/issues/1001)) ([9088525](https://github.com/willdady/platypus/commit/90885257d2f4833d69f7c32d53c7afb19e7ec8e2))
* **frontend:** show the backend's reason in list load errors ([#1003](https://github.com/willdady/platypus/issues/1003)) ([138ac10](https://github.com/willdady/platypus/commit/138ac10c25774855c7c7067776dac8b610aae9ff))

## [3.9.2](https://github.com/willdady/platypus/compare/v3.9.1...v3.9.2) (2026-09-23)


### Bug Fixes

* **frontend:** even the gap after the composer's search toggle ([#998](https://github.com/willdady/platypus/issues/998)) ([864a820](https://github.com/willdady/platypus/commit/864a8203605eeaa27ca46044e62531124522f2e3))
* **frontend:** resolve a new chat's Agent on its first frame ([#997](https://github.com/willdady/platypus/issues/997)) ([cc9880d](https://github.com/willdady/platypus/commit/cc9880d72188a6d13168f79cf413a649bb9f9889))
* **frontend:** show agent avatars in the command menu ([#1000](https://github.com/willdady/platypus/issues/1000)) ([5a84ad3](https://github.com/willdady/platypus/commit/5a84ad37bb54ff791b41f9fd4f18e388d945c5ab))

## [3.9.1](https://github.com/willdady/platypus/compare/v3.9.0...v3.9.1) (2026-09-23)


### Bug Fixes

* **backend:** delete a Chat, Workspace or Organization's stored files by key prefix ([#991](https://github.com/willdady/platypus/issues/991)) ([25e635e](https://github.com/willdady/platypus/commit/25e635e6fbea76058dc29fc8476f3980e89af134))
* **backend:** fire a Trigger through one module so every exit advances its schedule and retention ([#976](https://github.com/willdady/platypus/issues/976)) ([beb0284](https://github.com/willdady/platypus/commit/beb0284127446436aac65d3f80317c436fbbb137))
* **backend:** re-extract memories from a Chat after each new turn ([#992](https://github.com/willdady/platypus/issues/992)) ([ebebb27](https://github.com/willdady/platypus/commit/ebebb2799d7c4502cf48514b5fe93f197c2f7700))
* **backend:** read only a Chat's own files into its turn ([1724e6c](https://github.com/willdady/platypus/commit/1724e6c09829342b18bebd30b4ff2b7bcc937542))
* **backend:** scope Column updates and deletes to the admitted Workspace ([#967](https://github.com/willdady/platypus/issues/967)) ([1ec07f9](https://github.com/willdady/platypus/commit/1ec07f9781a726bcee35f20d06d96bc39661cffc))
* **docs:** correct Getting Started troubleshooting and Provider setup ([#982](https://github.com/willdady/platypus/issues/982)) ([ab20ebc](https://github.com/willdady/platypus/commit/ab20ebcf7509fab3a5b10a6745ce230bd8ea040a))
* **frontend:** let the entity-form lifecycle own the record read and seed ([#985](https://github.com/willdady/platypus/issues/985)) ([0295cae](https://github.com/willdady/platypus/commit/0295caedf35f9fd7e1079756cf47e0d64cea7ee6))
* **frontend:** model the Dashboard edit session as a pure module with a retry-safe commit ([#983](https://github.com/willdady/platypus/issues/983)) ([3f0c3b9](https://github.com/willdady/platypus/commit/3f0c3b9779ae8e6352f8671d533170f30ccfb5a0))
* **frontend:** move a Card through one module so the Card dialog keeps the stale-board guard ([#979](https://github.com/willdady/platypus/issues/979)) ([6f33c35](https://github.com/willdady/platypus/commit/6f33c351b504bc0db790ada65bca2e91d76a8915))
* **frontend:** offer a delegated Workspace Owner the Provider create page ([#993](https://github.com/willdady/platypus/issues/993)) ([0ffe882](https://github.com/willdady/platypus/commit/0ffe8824616f79950d6d6a62979732ca760d18e4))
* **frontend:** render the chat while the new-chat redirect lands ([#984](https://github.com/willdady/platypus/issues/984)) ([3645a84](https://github.com/willdady/platypus/commit/3645a84afc0df76b1cd0647d5171d9d3af7333a6))
* **frontend:** start every Chat turn through one module so regenerate and edit get the pre-turn checks ([#978](https://github.com/willdady/platypus/issues/978)) ([e24632f](https://github.com/willdady/platypus/commit/e24632fc15aaa693896dfb00a9a2b3f422d933e5))

## [3.9.0](https://github.com/willdady/platypus/compare/v3.8.1...v3.9.0) (2026-09-22)


### Features

* let an Operator require an invitation to sign up ([611edd1](https://github.com/willdady/platypus/commit/611edd1f7a6c90a400724cef2072deca6b946ef3)), closes [#550](https://github.com/willdady/platypus/issues/550)

## [3.8.1](https://github.com/willdady/platypus/compare/v3.8.0...v3.8.1) (2026-09-20)


### Bug Fixes

* **backend:** drop unanswered tool calls from what the model is sent ([#938](https://github.com/willdady/platypus/issues/938)) ([05b7658](https://github.com/willdady/platypus/commit/05b765800844880d7c913d0fd7bbed42716f8618))

## [3.8.0](https://github.com/willdady/platypus/compare/v3.7.4...v3.8.0) (2026-09-20)


### Features

* complete invitation link redemption ([#850](https://github.com/willdady/platypus/issues/850)) ([5c57355](https://github.com/willdady/platypus/commit/5c573556996e29a5cd6df4aa6963e6b8eac3742c))


### Bug Fixes

* **backend:** always write a run's terminal status when it is aborted ([#937](https://github.com/willdady/platypus/issues/937)) ([c7b06d1](https://github.com/willdady/platypus/commit/c7b06d108446983f705161103f4016bf83de1913))

## [3.7.4](https://github.com/willdady/platypus/compare/v3.7.3...v3.7.4) (2026-09-20)


### Bug Fixes

* **backend:** pair a widget's type with its data on the agent write path ([#925](https://github.com/willdady/platypus/issues/925)) ([e1bbfb1](https://github.com/willdady/platypus/commit/e1bbfb19c21a5d9e461d2f24c406ea2cc25022a5))
* **backend:** race a sandbox tool call against the run's abort ([7bf8972](https://github.com/willdady/platypus/commit/7bf89726867c281be630eafc7514f9211015fb62)), closes [#921](https://github.com/willdady/platypus/issues/921)
* **frontend:** draw a tool's Parameters and Result in the same colour ([#927](https://github.com/willdady/platypus/issues/927)) ([fe53a26](https://github.com/willdady/platypus/commit/fe53a263db5a09fdb6fee1881193d0a6d99ba31d))
* **frontend:** extract shared list states and a delete-flow hook ([#912](https://github.com/willdady/platypus/issues/912)) ([a57c3ae](https://github.com/willdady/platypus/commit/a57c3aec10ff866287ff373cd4b02872366ac1ce))
* **frontend:** re-read the Agent when the info dialog opens ([#924](https://github.com/willdady/platypus/issues/924)) ([8a3fd66](https://github.com/willdady/platypus/commit/8a3fd667eca1dc163e8a086716b7847d921a3450))
* **frontend:** reduce app-shell re-renders, gate notification polling, and consolidate layouts ([#915](https://github.com/willdady/platypus/issues/915)) ([1461aa8](https://github.com/willdady/platypus/commit/1461aa8bec8fbdfb64fee29f3626419a5fa97881))
* **frontend:** show "Deleting..." while an entity form's delete is in flight ([#931](https://github.com/willdady/platypus/issues/931)) ([12ebcba](https://github.com/willdady/platypus/commit/12ebcba31a1b68eb2410b5a799387b3f6a101168))
* **frontend:** show a user message's controls as soon as it renders ([#923](https://github.com/willdady/platypus/issues/923)) ([46b084e](https://github.com/willdady/platypus/commit/46b084e9fab7d2617939903f67c8a79acf358ecd))

## [3.7.3](https://github.com/willdady/platypus/compare/v3.7.2...v3.7.3) (2026-09-19)


### Bug Fixes

* **frontend:** give resource forms failure states and route workspace contexts through the outcome seam ([#886](https://github.com/willdady/platypus/issues/886)) ([c9b6123](https://github.com/willdady/platypus/commit/c9b61230b939873390658ebb5a8881fbe25123ca))
* **frontend:** reduce dashboard grid re-renders and collapse chart widgets ([#888](https://github.com/willdady/platypus/issues/888)) ([fb2bea3](https://github.com/willdady/platypus/commit/fb2bea36e163b7f5cb6de45b9e945ec750b9ed1a))
* **frontend:** repair chat attachments, settings sync, and per-token re-renders ([#884](https://github.com/willdady/platypus/issues/884)) ([05090ec](https://github.com/willdady/platypus/commit/05090ec9288cc018af15ba7a88a1996b1f71af3f))
* **frontend:** stabilize kanban drag rendering and deduplicate the card dialog ([#887](https://github.com/willdady/platypus/issues/887)) ([1e0f973](https://github.com/willdady/platypus/commit/1e0f97342dc416df5fad11b4ca3d0be963b88831))

## [3.7.2](https://github.com/willdady/platypus/compare/v3.7.1...v3.7.2) (2026-09-19)


### Bug Fixes

* **frontend:** dim the sidebar behind the workspace switcher on a phone ([#865](https://github.com/willdady/platypus/issues/865)) ([44a8699](https://github.com/willdady/platypus/commit/44a8699b9e283f1bd538fc36339d56add6d8ce53))
* **frontend:** give the workspace switcher panel its own surface colour ([#867](https://github.com/willdady/platypus/issues/867)) ([5036c7e](https://github.com/willdady/platypus/commit/5036c7ef1d2f1c67f91e5c77e1b035a21774bee2))
* **frontend:** hold the reply's action bar until the turn has a first chunk ([#861](https://github.com/willdady/platypus/issues/861)) ([1493de3](https://github.com/willdady/platypus/commit/1493de3a867f57c1605d9eb1bfec03bb33f790b0))
* **frontend:** keep a side gutter on the trigger runs pages at every width ([#864](https://github.com/willdady/platypus/issues/864)) ([c6b7a27](https://github.com/willdady/platypus/commit/c6b7a2758543dcdd369ebf483c587eb78308bd88))
* **frontend:** keep the trigger run row's actions inside the row on a phone ([#863](https://github.com/willdady/platypus/issues/863)) ([95ec6b0](https://github.com/willdady/platypus/commit/95ec6b0ca24b7238c817b64418ee92f1427d22bb))
* **frontend:** show a chat in the sidebar without waiting on its title ([#866](https://github.com/willdady/platypus/issues/866)) ([b66aa0d](https://github.com/willdady/platypus/commit/b66aa0d22711fc95f2a941018d7b7a9f75c1ae70))

## [3.7.1](https://github.com/willdady/platypus/compare/v3.7.0...v3.7.1) (2026-09-19)


### Bug Fixes

* **backend:** re-apply the skill migration that 3.6.0 databases skipped ([#859](https://github.com/willdady/platypus/issues/859)) ([f6c25ae](https://github.com/willdady/platypus/commit/f6c25ae81d4819d41ec5f69076b33df4509aa9a3))

## [3.7.0](https://github.com/willdady/platypus/compare/v3.6.0...v3.7.0) (2026-09-18)


### Features

* capture trigger runs as a timeline of events with a waterfall run detail view ([#845](https://github.com/willdady/platypus/issues/845)) ([d1f5a89](https://github.com/willdady/platypus/commit/d1f5a8975a5b6b1ee8e281c89c7414c47e55e42e))
* **frontend:** restyle chat tool calls as Thinking-style disclosures ([#848](https://github.com/willdady/platypus/issues/848)) ([8a3abbd](https://github.com/willdady/platypus/commit/8a3abbd85e2d9616c5c1a6b0ec264081b32d0ba6))
* invoke skills with slash commands from the chat input ([#854](https://github.com/willdady/platypus/issues/854)) ([f4daf77](https://github.com/willdady/platypus/commit/f4daf771c0fb6a2cf6ddabf821216ddda0c4b53b))
* let Skills be marked user-invocable only ([#833](https://github.com/willdady/platypus/issues/833)) ([25a9dad](https://github.com/willdady/platypus/commit/25a9dadcf2adc62735f83181565f31befe8cc4df))


### Bug Fixes

* **backend:** add the session column better-auth's admin plugin expects ([#856](https://github.com/willdady/platypus/issues/856)) ([969871d](https://github.com/willdady/platypus/commit/969871dba6050cefb97f6af631dedfb40aca741a))
* **backend:** let the non-root backend reach the mounted Docker socket ([#849](https://github.com/willdady/platypus/issues/849)) ([7116cd8](https://github.com/willdady/platypus/commit/7116cd8f403750cff6a24e09018b14fbc07d3149))
* **backend:** resolve a replayed file part when STORAGE_PUBLIC_URL is set ([#847](https://github.com/willdady/platypus/issues/847)) ([165adf3](https://github.com/willdady/platypus/commit/165adf3e2f2bd55e273e4877ca85f97664b47135))
* **frontend:** align chat disclosures with the transcript and mute them like Thinking ([#851](https://github.com/willdady/platypus/issues/851)) ([cc4fd14](https://github.com/willdady/platypus/commit/cc4fd142f8ec6646aa825eedc0dddff01baa197d))
* **frontend:** let the trigger run Response fill its card ([#858](https://github.com/willdady/platypus/issues/858)) ([4411b50](https://github.com/willdady/platypus/commit/4411b50d0ca1f663d456efa9f3c52125bd64c316))
* **frontend:** loosen the vertical spacing between chat items ([#857](https://github.com/willdady/platypus/issues/857)) ([57c81ea](https://github.com/willdady/platypus/commit/57c81ea5080a02e55960ab2b6607747195877a16))

## [3.6.0](https://github.com/willdady/platypus/compare/v3.5.0...v3.6.0) (2026-09-13)


### Features

* **backend:** authenticate SSR requests across subdomains ([4e06d14](https://github.com/willdady/platypus/commit/4e06d145a760fba15e429061694e65fdb4f9722c)), closes [#819](https://github.com/willdady/platypus/issues/819)
* **backend:** loop breaker for trigger runs ([#826](https://github.com/willdady/platypus/issues/826)) ([3680cb2](https://github.com/willdady/platypus/commit/3680cb296bd040dbaba7eef4dbdec67f2d559ba5))
* give Kanban cards a capped history ([#825](https://github.com/willdady/platypus/issues/825)) ([a0f32cd](https://github.com/willdady/platypus/commit/a0f32cdb4de8f2a88a371b11aac97ec2270dd324))


### Bug Fixes

* **backend:** create the kanban_card_history table in a migration ([#831](https://github.com/willdady/platypus/issues/831)) ([de1e47b](https://github.com/willdady/platypus/commit/de1e47b9eba20cc1de7cf76b91bdb35e1d72ab86))
* **backend:** report an unsupported auth topology without refusing to start ([#832](https://github.com/willdady/platypus/issues/832)) ([466061d](https://github.com/willdady/platypus/commit/466061dd1e0e40a3fe82fdd4053730ff0b12a39f))
* **backend:** validate widgets on the dashboard read path ([df755c2](https://github.com/willdady/platypus/commit/df755c22a265df0ac48d6603572579cfaa28e2e3))
* **frontend:** only open a dropdown menu on a deliberate touch tap ([#823](https://github.com/willdady/platypus/issues/823)) ([3fc664f](https://github.com/willdady/platypus/commit/3fc664f8cb9ef1757bad9f620e20244033660082))
* **frontend:** resolve the chat model selection before the first paint ([#822](https://github.com/willdady/platypus/issues/822)) ([335f551](https://github.com/willdady/platypus/commit/335f5516425e9aeb86fe4f601cf188ee0e666c81))
* keep Kanban Card history accurate and out of the way ([#828](https://github.com/willdady/platypus/issues/828)) ([e49e3b2](https://github.com/willdady/platypus/commit/e49e3b2a90624ea5db57a6beebf4b4f5c5d525f4))

## [3.5.0](https://github.com/willdady/platypus/compare/v3.4.0...v3.5.0) (2026-09-07)


### Features

* **backend:** log the causal chain and trigger dispatch decisions ([#815](https://github.com/willdady/platypus/issues/815)) ([d82dfc7](https://github.com/willdady/platypus/commit/d82dfc79a22c391237f11af2a5e26600f821d078))
* **frontend:** extract shared RevealableInput control ([#785](https://github.com/willdady/platypus/issues/785)) ([ef0f5a8](https://github.com/willdady/platypus/commit/ef0f5a862619e5fed6bc72b76262955a885d995d)), closes [#784](https://github.com/willdady/platypus/issues/784)


### Bug Fixes

* **backend:** keep event payload text out of the trigger run-start log line ([#816](https://github.com/willdady/platypus/issues/816)) ([390f6af](https://github.com/willdady/platypus/commit/390f6aff324994c6746100683d9dd0dd6fc1fa0a))
* **backend:** key the event debounce on alternate entity ids ([#813](https://github.com/willdady/platypus/issues/813)) ([ab11a23](https://github.com/willdady/platypus/commit/ab11a23b765d4dd861b144d065ca625dfaa24587))
* **dashboard:** rename the persisted Embed widget type from iframe to embed ([#817](https://github.com/willdady/platypus/issues/817)) ([1c61021](https://github.com/willdady/platypus/commit/1c61021f08c80054f4a9e34f4a521e6038be4d20))
* **dashboard:** stop the embed widget sharing the app origin ([#809](https://github.com/willdady/platypus/issues/809)) ([29b63c6](https://github.com/willdady/platypus/commit/29b63c619397f682f09afcba4c32da3708426951))
* **frontend:** align form submit-button labels to the form-conventions rule ([#805](https://github.com/willdady/platypus/issues/805)) ([24dcdb4](https://github.com/willdady/platypus/commit/24dcdb4fcc1125531f24d9cf2753b99fb7cb02bc))
* **frontend:** send the drag's origin column on cross-column card moves ([#821](https://github.com/willdady/platypus/issues/821)) ([acc1203](https://github.com/willdady/platypus/commit/acc12037d1f8e8ddaed4517da00b41856720e49c))
* **frontend:** survive a failed tool sets read on the Agent form ([#820](https://github.com/willdady/platypus/issues/820)) ([2e1eb75](https://github.com/willdady/platypus/commit/2e1eb75a1b38ecfec40faf0894a9ca378675d809))
* **schemas:** correlate widget type and data ([74cf5f9](https://github.com/willdady/platypus/commit/74cf5f92d5d3bcc88db0b4f2f296e2565a867a46)), closes [#780](https://github.com/willdady/platypus/issues/780)

## [3.4.0](https://github.com/willdady/platypus/compare/v3.3.0...v3.4.0) (2026-08-30)


### Features

* **backend:** expected-column precondition on card moves ([#782](https://github.com/willdady/platypus/issues/782)) ([8b72799](https://github.com/willdady/platypus/commit/8b72799be88ef17d933e54f0a5fd275f4b3a93a0))
* **dashboard:** add embed widget ([8d4dd0a](https://github.com/willdady/platypus/commit/8d4dd0a70cd6ea5d9b7490fd8844d2061ce26192)), closes [#346](https://github.com/willdady/platypus/issues/346)
* **frontend:** add password reveal toggle to sign-in and sign-up forms ([d302181](https://github.com/willdady/platypus/commit/d302181e61b06b2afd424582be0b9aa00f0132dd)), closes [#770](https://github.com/willdady/platypus/issues/770)
* **frontend:** animate context meter entrance ([7b73d69](https://github.com/willdady/platypus/commit/7b73d69be3a0d866c6a1eb58de11805034933317)), closes [#751](https://github.com/willdady/platypus/issues/751)

## [3.3.0](https://github.com/willdady/platypus/compare/v3.2.2...v3.3.0) (2026-08-30)


### Features

* **backend:** open an Agent's MCP tool sessions concurrently ([#778](https://github.com/willdady/platypus/issues/778)) ([298b52c](https://github.com/willdady/platypus/commit/298b52c7807af12ea14b0178955ccad5eb69358c))


### Bug Fixes

* **backend:** store uploaded files at /data/files in the image ([#774](https://github.com/willdady/platypus/issues/774)) ([520825e](https://github.com/willdady/platypus/commit/520825e918d96d9a46e826bbbff483f21986fc44)), closes [#767](https://github.com/willdady/platypus/issues/767)
* **frontend:** stop dictation repeating on Android and surface its failures ([#779](https://github.com/willdady/platypus/issues/779)) ([004d32c](https://github.com/willdady/platypus/commit/004d32c9bb5685d1eaa516fa36979b28f6fd7475)), closes [#768](https://github.com/willdady/platypus/issues/768)

## [3.2.2](https://github.com/willdady/platypus/compare/v3.2.1...v3.2.2) (2026-08-30)


### Bug Fixes

* **frontend:** keep the on-screen keyboard up when switching models ([7cd0fd4](https://github.com/willdady/platypus/commit/7cd0fd4945c4d28b3bc16ceccd902d6ab12f2479)), closes [#749](https://github.com/willdady/platypus/issues/749)
* **frontend:** stop dictation repeating finalized transcripts ([f3829c4](https://github.com/willdady/platypus/commit/f3829c4dbdfaa153c12ea149be567ef6c8a22937))

## [3.2.1](https://github.com/willdady/platypus/compare/v3.2.0...v3.2.1) (2026-08-30)


### Bug Fixes

* **backend:** normalize invitation email addresses to lower case ([1f443d4](https://github.com/willdady/platypus/commit/1f443d43e841a4d153c35c7636213a407c3acdad)), closes [#548](https://github.com/willdady/platypus/issues/548)
* **backend:** recover Chats stuck in `running` after a restart ([#764](https://github.com/willdady/platypus/issues/764)) ([9beaebd](https://github.com/willdady/platypus/commit/9beaebdab913590e5def3b8037c223fd239c5a90))
* **backend:** run the backend container as a non-root user ([#765](https://github.com/willdady/platypus/issues/765)) ([988e2e9](https://github.com/willdady/platypus/commit/988e2e94f84509d63a2a4994a0958d3112c00f97))
* **frontend:** clear the sidebar spinner when a run finishes ([#761](https://github.com/willdady/platypus/issues/761)) ([78040bf](https://github.com/willdady/platypus/commit/78040bf2d4c3ec7a2007b68d04d6ecf09ebe7df2))
* **frontend:** focus the composer once when the model picker closes ([#763](https://github.com/willdady/platypus/issues/763)) ([7370835](https://github.com/willdady/platypus/commit/73708359a25c53c46ec842655aa49ba05666a182)), closes [#749](https://github.com/willdady/platypus/issues/749)
* **frontend:** make the composer mic button start dictation ([85d0dcc](https://github.com/willdady/platypus/commit/85d0dcc35231dec6d0b605b648a30cf3df187290)), closes [#752](https://github.com/willdady/platypus/issues/752)

## [3.2.0](https://github.com/willdady/platypus/compare/v3.1.1...v3.2.0) (2026-08-29)


### Features

* **chat:** show cached input tokens on a Chat turn and Trigger run ([#737](https://github.com/willdady/platypus/issues/737)) ([3673a50](https://github.com/willdady/platypus/commit/3673a503d75b328505e45891bb3813c533f5cd9e))
* **frontend:** consolidate trigger runs into a workspace-wide page ([#736](https://github.com/willdady/platypus/issues/736)) ([97d9355](https://github.com/willdady/platypus/commit/97d9355a7e67daf1f3056ed2e36602bace317748))


### Bug Fixes

* **backend:** dispose a Tool session on every path out of Turn resolution ([#735](https://github.com/willdady/platypus/issues/735)) ([ef4db2f](https://github.com/willdady/platypus/commit/ef4db2fbc2a36c06694f96cc5c8417c7c21a12db))
* **backend:** guard event triggers against sub-agent self-re-firing ([#738](https://github.com/willdady/platypus/issues/738)) ([ec21994](https://github.com/willdady/platypus/commit/ec21994a6311b8e75bd67fde6dd32fc98e932df5))
* **backend:** move the Bedrock cache point instead of accumulating one per step ([b4df92e](https://github.com/willdady/platypus/commit/b4df92eb96d2cade0592ed9836d40859d6faa4f3))
* **backend:** request prompt caching on Anthropic, Bedrock and OpenRouter ([#682](https://github.com/willdady/platypus/issues/682)) ([#739](https://github.com/willdady/platypus/issues/739)) ([d595ae9](https://github.com/willdady/platypus/commit/d595ae92c1a7d36cf1de2e554c82778ee7892776))
* **backend:** restart a cron Trigger's schedule when it is enabled ([aac7110](https://github.com/willdady/platypus/commit/aac71109807f221de5ce6a700b21ce5e2a966980))

## [3.1.1](https://github.com/willdady/platypus/compare/v3.1.0...v3.1.1) (2026-08-29)


### Bug Fixes

* **backend:** scope a user Context to a Workspace the caller can use ([4c6a6a2](https://github.com/willdady/platypus/commit/4c6a6a2126ce49ded0cd2b44d869dd60889e6755))
* bind workspace creation to route organization ([#727](https://github.com/willdady/platypus/issues/727)) ([2a03128](https://github.com/willdady/platypus/commit/2a03128cdab4b762018541081abc8bcfcda14d0e))

## [3.1.0](https://github.com/willdady/platypus/compare/v3.0.0...v3.1.0) (2026-08-28)


### Features

* **frontend:** edit messages through the composer, preserving all message parts ([#718](https://github.com/willdady/platypus/issues/718)) ([34d1469](https://github.com/willdady/platypus/commit/34d14697244ee6c7a1f76b7c0fdfeb4d82b5540a))


### Bug Fixes

* **backend:** delete file parts stored as HTTP URLs when a chat is deleted ([#719](https://github.com/willdady/platypus/issues/719)) ([298cff1](https://github.com/willdady/platypus/commit/298cff1889ab90461f21d0f2d35f1326697d8218))
* **backend:** scope a Chat's file deletion to its own keys ([#723](https://github.com/willdady/platypus/issues/723)) ([4ef6f30](https://github.com/willdady/platypus/commit/4ef6f301d20dba5c69a0eb1743a9292dbdabec62))
* **backend:** validate a Trigger's config when its type changes ([#707](https://github.com/willdady/platypus/issues/707)) ([d2355d1](https://github.com/willdady/platypus/commit/d2355d1796c33954779c6dd49701d64a64571415))
* **backend:** validate storage keys where they enter Platypus ([a0cc599](https://github.com/willdady/platypus/commit/a0cc59942982cc7d0136ca04a88086d8a78efb29))
* bring packages/plugin-sdk, example-plugin, schemas into the typecheck gate ([#717](https://github.com/willdady/platypus/issues/717)) ([466f2ec](https://github.com/willdady/platypus/commit/466f2ec2f7d52f072427eae2b9f413ce7a8aae39))
* **docs:** move the Docker image tag examples to the 3.x line ([#706](https://github.com/willdady/platypus/issues/706)) ([be4f366](https://github.com/willdady/platypus/commit/be4f3668dd297ac2b593ed95464ee71cea81b30b))

## [3.0.0](https://github.com/willdady/platypus/compare/v2.11.0...v3.0.0) (2026-08-27)


### ⚠ BREAKING CHANGES

* The plugin API is now major 2. Core accepts 1 and 2 together, so a plugin already in the field keeps loading and an Operator has a release to migrate. For plugin authors: raise `apiVersion` to 2 and you can drop the guards — `ctx.registerCloser(close)` and `plugin.logger.info(...)` rather than `ctx.registerCloser?.(close)` and `plugin?.logger?.info(...)`. Dropping the guards while the manifest still says 1 is the trap: a core on the previous release will load the plugin, because 1 is inside its window, and the first unguarded read throws inside a Chat turn. One member changed shape rather than optionality: a Sandbox backend's `configSchema` factory now receives the whole deploy-time block, so read `plugin.config` where the argument used to be the config itself. `@platypuschat/plugin-sdk` goes to 1.0.0 for this.
* Two new caps on third-party plugins, both refused at boot. A manifest `name` may be at most 24 characters, and a tool name in a Tool set at most 32. A plugin over either no longer loads, and the deployment does not start; the error names the plugin, what was too long, the cap and the actual length. The remedy is a rename in the plugin's manifest — of the plugin, or of the tool. Read the caps as a floor rather than a quota: the two together keep a composed `<manifest-name>__<toolName>` inside the 64 characters a model provider allows, so a plugin named `linear` still has 56 characters available for a tool name. Separately, and not gated by the caps: every tool a third-party Tool set contributes is now called as `<manifest-name>__<toolName>` instead of the bare name its author declared, so Agent instructions naming a third-party tool literally must be updated, and a resumed Chat whose transcript holds an old bare name can fail one turn on `NoSuchToolError` before the model reads the new name.
* namespace third-party Tool-set tool names so core turn tools cannot silently overwrite them ([#701](https://github.com/willdady/platypus/issues/701))
* **backend:** A deployment that loads two plugins declaring the same manifest name no longer boots. That is the silent credential sharing being surfaced — the two were resolving one config block between them, so one plugin was authenticated with the other's secret. Rename one of them in its manifest.
* **backend:** `include_memories` defaults to false and is deliberately not backfilled, so every Trigger already in the database stops receiving the `<memories>` block on upgrade. That is the intended outcome. Turn Advanced settings → Include Memories back on for any Trigger whose instruction relied on it.

### Features

* **backend:** let a Trigger keep the Memories block out of its runs ([#699](https://github.com/willdady/platypus/issues/699)) ([7bce30f](https://github.com/willdady/platypus/commit/7bce30f3c7e6d3631509aa50af139ea5c6fde67b))
* require what core always supplied on the plugin API (v2) ([db2d342](https://github.com/willdady/platypus/commit/db2d342b146831913654c6144eef23df5b649749))


### Bug Fixes

* **backend:** give Trigger CRUD one write model instead of two drifted copies ([#694](https://github.com/willdady/platypus/issues/694)) ([b547ab2](https://github.com/willdady/platypus/commit/b547ab2a24eedc1eb79b4f56d3d6eb1359e766b6))
* **backend:** hand a v1 configSchema factory the config half it expects ([#705](https://github.com/willdady/platypus/issues/705)) ([76c4e47](https://github.com/willdady/platypus/commit/76c4e473a51b00e38f7ef6633edfad351a58b567))
* **backend:** name the real user a Trigger run acts on behalf of ([#698](https://github.com/willdady/platypus/issues/698)) ([bd25c88](https://github.com/willdady/platypus/commit/bd25c88087d3979a400251a7fe6c81c58dc9d1ac))
* **backend:** refuse boot when two plugins share a manifest name ([#700](https://github.com/willdady/platypus/issues/700)) ([e78d973](https://github.com/willdady/platypus/commit/e78d973f2174aaef2edecf14644c58fd301cb358))
* **backend:** scrub dangling MCP references on workspace-scope delete ([#693](https://github.com/willdady/platypus/issues/693)) ([4fafa84](https://github.com/willdady/platypus/commit/4fafa8496d76561dbbcc6e0a23e485cf0c4114e1))
* namespace third-party Tool-set tool names so core turn tools cannot silently overwrite them ([#701](https://github.com/willdady/platypus/issues/701)) ([fc2a48b](https://github.com/willdady/platypus/commit/fc2a48bc0a6ae6ca431ecd8ec3e5bff0bc97d47b))


### Miscellaneous Chores

* record the breaking change for the plugin tool-name caps ([#702](https://github.com/willdady/platypus/issues/702)) ([bfa24a5](https://github.com/willdady/platypus/commit/bfa24a551d159cf217e379e6b5244928f4318cd1))

## [2.11.0](https://github.com/willdady/platypus/compare/v2.10.0...v2.11.0) (2026-08-25)


### Features

* **backend:** add identifiers Tool set for UUID and nanoid generation ([#680](https://github.com/willdady/platypus/issues/680)) ([12f5697](https://github.com/willdady/platypus/commit/12f5697f8558b9525a5ea3958f720b2aeac875c2))
* **backend:** surface MCP read-only hints for Tool-result clearing ([#681](https://github.com/willdady/platypus/issues/681)) ([140c6d8](https://github.com/willdady/platypus/commit/140c6d8d1864fc0f27493f7628bd933cdf8cb4fd))
* **frontend:** add a copy-run-id control to the Trigger runs page ([#685](https://github.com/willdady/platypus/issues/685)) ([41f67a9](https://github.com/willdady/platypus/commit/41f67a9d6144477564632bd0a05cb511621bdcd6))
* one delegate tool resolving sub-agents from a catalogue ([#556](https://github.com/willdady/platypus/issues/556)) ([#677](https://github.com/willdady/platypus/issues/677)) ([02dc258](https://github.com/willdady/platypus/commit/02dc258f1f4ea1a0ea700d8aa2c9a680f2e2261e))
* one presentation for web search and page reads ([#674](https://github.com/willdady/platypus/issues/674)) ([49cb112](https://github.com/willdady/platypus/commit/49cb112641ecdd31167a1d0eedb0d41edb297112))


### Bug Fixes

* **backend,frontend:** recover a chat stream that drops mid-run ([#687](https://github.com/willdady/platypus/issues/687)) ([6d57e0c](https://github.com/willdady/platypus/commit/6d57e0c7711e714d69f72c11af0b923e26fe3d15))
* **backend:** delete Workspace-scoped Providers on workspace delete ([#684](https://github.com/willdady/platypus/issues/684)) ([0808e65](https://github.com/willdady/platypus/commit/0808e65f9f2c588d1739e5a772144c79d355a6ab))
* **backend:** namespace MCP tools under their MCP slug ([#673](https://github.com/willdady/platypus/issues/673)) ([7524683](https://github.com/willdady/platypus/commit/75246839bedfd3ab081fa1b1b1b54a866a699c3a))
* **frontend:** force Chat search off once the resolved selection can't search ([#679](https://github.com/willdady/platypus/issues/679)) ([cfeedb5](https://github.com/willdady/platypus/commit/cfeedb5518e64a5972c25da8c8e037d3b1d16e2f))

## [2.10.0](https://github.com/willdady/platypus/compare/v2.9.0...v2.10.0) (2026-08-23)


### Features

* **backend,frontend:** add a per-chat Max steps setting for Direct chats ([#657](https://github.com/willdady/platypus/issues/657)) ([bcd8e4d](https://github.com/willdady/platypus/commit/bcd8e4d6f0a1644188e9ae3678546a9c4cc8266c))
* **backend:** clear stale tool results from a run's transcript ([#644](https://github.com/willdady/platypus/issues/644)) ([63731a2](https://github.com/willdady/platypus/commit/63731a27835ba5dddf35189e713635adc9c6fc98))
* **chat:** per-response metrics panel ([#643](https://github.com/willdady/platypus/issues/643)) ([645a4c6](https://github.com/willdady/platypus/commit/645a4c623c1eab39c9cd61bdf029356c5a43e049))
* **chat:** pin the memories fragment while a chat is active ([#658](https://github.com/willdady/platypus/issues/658)) ([7ed3a07](https://github.com/willdady/platypus/commit/7ed3a074aa2c23856c9d0361516951a18c40cf5e))


### Bug Fixes

* **backend,frontend:** report a turn stopped at its step ceiling ([#650](https://github.com/willdady/platypus/issues/650)) ([3356f91](https://github.com/willdady/platypus/commit/3356f914acdf4318c50c5f0c1091138989988492))
* **backend:** give Direct chat turns a real step ceiling ([#641](https://github.com/willdady/platypus/issues/641)) ([bbfb2fa](https://github.com/willdady/platypus/commit/bbfb2faa8d29b1f9d0d1053b19fc84da6479e9cb))
* **chat:** read the context meter forward, not back ([#654](https://github.com/willdady/platypus/issues/654)) ([cc8af18](https://github.com/willdady/platypus/commit/cc8af185033d8ba05d8b19c58e82f6b4fc0a7fec))
* reject a core web backend that claims the searchSource reserved ids ([#642](https://github.com/willdady/platypus/issues/642)) ([5e816e3](https://github.com/willdady/platypus/commit/5e816e386fb88258dda4f8b80b48eac084288cad))

## [2.9.0](https://github.com/willdady/platypus/compare/v2.8.1...v2.9.0) (2026-08-22)


### Features

* add card.moved event so triggers can fire on column entry ([#633](https://github.com/willdady/platypus/issues/633)) ([b6693f0](https://github.com/willdady/platypus/commit/b6693f07c05396fa1bd70750c276f95308b0f288))
* **backend,plugin-sdk:** optional per-turn teardown and executor cancellation for search backends and Tool sets ([#629](https://github.com/willdady/platypus/issues/629)) ([5973943](https://github.com/willdady/platypus/commit/5973943fe1bb4bba095318e3e95988f23fec6019))
* card.updated payload carries changedFields, with a matching trigger filter ([#634](https://github.com/willdady/platypus/issues/634)) ([56000b6](https://github.com/willdady/platypus/commit/56000b687530facd71fc884024ce7de0ba244171))
* **docs:** document the event payload an Event trigger delivers ([#637](https://github.com/willdady/platypus/issues/637)) ([0d888f8](https://github.com/willdady/platypus/commit/0d888f8e2f09a64a166cb3898e6e5fdf29845bbc))
* **frontend:** add a typed-outcome request module for API writes ([#585](https://github.com/willdady/platypus/issues/585)) ([f749633](https://github.com/willdady/platypus/commit/f749633d6e7db7212823c7fb60efc1402ab8d3aa))
* **frontend:** finish [#572](https://github.com/willdady/platypus/issues/572) — retire role booleans from the auth surface ([#610](https://github.com/willdady/platypus/issues/610)) ([d494278](https://github.com/willdady/platypus/commit/d494278fcb45957b889edc0eb6a264ebcf7055c5))
* **frontend:** gate Save only on errors the form can retract ([#600](https://github.com/willdady/platypus/issues/600)) ([ba32620](https://github.com/willdady/platypus/commit/ba326200a96c1ec3239e2a8d96bb230479646e55))
* **frontend:** have the auth module answer capabilities, not role booleans ([#587](https://github.com/willdady/platypus/issues/587)) ([77ccbf5](https://github.com/willdady/platypus/commit/77ccbf58d4a2049281e30d8eee0580763bb62754))
* **frontend:** resolve a Chat turn's model once, behind one interface ([#588](https://github.com/willdady/platypus/issues/588)) ([3fc939d](https://github.com/willdady/platypus/commit/3fc939d4df21f1b7686be290385893839edcf18a))


### Bug Fixes

* **backend,frontend:** report a Chat turn that served no search tools ([#628](https://github.com/willdady/platypus/issues/628)) ([028cea9](https://github.com/willdady/platypus/commit/028cea9f056c1d04499fb724358091044333ecfe))
* **docs,frontend:** sweep sub-agent prose to Sub-Agent casing ([fac9202](https://github.com/willdady/platypus/commit/fac92022473f1a11ed182af8a29688c8e470e05d)), closes [#545](https://github.com/willdady/platypus/issues/545)
* **docs,frontend:** sweep sub-agent prose to Sub-Agent casing ([#631](https://github.com/willdady/platypus/issues/631)) ([a79e3ea](https://github.com/willdady/platypus/commit/a79e3eaaf71d3455838185c8b4b9c4ccb9a009c6))
* **docs:** read the docs contract's inputs with normalised line endings ([#632](https://github.com/willdady/platypus/issues/632)) ([65a8f0c](https://github.com/willdady/platypus/commit/65a8f0cd74c776aa2de5884ff047d14ed268f3de))
* **frontend:** a refused detach of a Shared resource reports success ([#582](https://github.com/willdady/platypus/issues/582)) ([02d4575](https://github.com/willdady/platypus/commit/02d45750d4b3ed4218810576a0309d53084dec7f))
* **frontend:** check response before treating dashboard mutations as applied ([#584](https://github.com/willdady/platypus/issues/584)) ([f3253dc](https://github.com/willdady/platypus/commit/f3253dc9ee37eb5d0b516e5dfb20f8d93ee3fd14))
* **frontend:** populate Global Context on warm-cache remount ([#611](https://github.com/willdady/platypus/issues/611)) ([5ae13b2](https://github.com/willdady/platypus/commit/5ae13b27402c152ed6b860292deadc5685fec01b))
* **frontend:** retract Webhook form errors on every submitted field ([#583](https://github.com/willdady/platypus/issues/583)) ([3e0c68b](https://github.com/willdady/platypus/commit/3e0c68b30d00041bd3b3cdcc223646d34f587822))
* **frontend:** surface refused writes on the agent avatar and trigger toggle ([#609](https://github.com/willdady/platypus/issues/609)) ([d574a0b](https://github.com/willdady/platypus/commit/d574a0ba0591c6c2723a1aaa809e29caca4cf7f3))
* **frontend:** surface the locked-Shared-resource message instead of a generic failure ([#599](https://github.com/willdady/platypus/issues/599)) ([97dd390](https://github.com/willdady/platypus/commit/97dd390511ebf27221aab88a32c99c2612916171))
* scope the changed-fields trigger filter to card.updated ([#639](https://github.com/willdady/platypus/issues/639)) ([115b801](https://github.com/willdady/platypus/commit/115b801abf5c238494bf603e79bae6dbbd503fd5))

## [2.8.1](https://github.com/willdady/platypus/compare/v2.8.0...v2.8.1) (2026-08-19)


### Bug Fixes

* **backend:** make the chat idle timeout measure silence, not step duration ([#553](https://github.com/willdady/platypus/issues/553)) ([9ae3fe6](https://github.com/willdady/platypus/commit/9ae3fe63b0e3b80d418130c2e7e95b9b691f70f7))
* **frontend:** correct sub-Agents to Sub-Agents in Instructions text ([#546](https://github.com/willdady/platypus/issues/546)) ([e4a4103](https://github.com/willdady/platypus/commit/e4a410393a6198d83fc2a6c330dafe6899a4af2d))

## [2.8.0](https://github.com/willdady/platypus/compare/v2.7.1...v2.8.0) (2026-08-17)


### Features

* **backend,frontend:** collapse native search and Web-search backend into one searchSource control ([#516](https://github.com/willdady/platypus/issues/516)) ([381c4ed](https://github.com/willdady/platypus/commit/381c4ed5c9ee4e37c3ba2fbe41072a362aabedfe))
* **backend:** collapse the three run drivers into runs/drive ([#535](https://github.com/willdady/platypus/issues/535)) ([35415a4](https://github.com/willdady/platypus/commit/35415a47289e27a410e7c263fbd14d8d49a9293c))
* **backend:** compose Tool sets like Web backends, behind one disposable tool session ([#513](https://github.com/willdady/platypus/issues/513)) ([f9ed50e](https://github.com/willdady/platypus/commit/f9ed50ee165bfea314db1814c7e724aaec64a7e6))


### Bug Fixes

* **backend:** throw shared typed errors from the Chat-turn path ([#530](https://github.com/willdady/platypus/issues/530)) ([1e46345](https://github.com/willdady/platypus/commit/1e46345f18b76871da6494cb451505a712d021af))

## [2.7.1](https://github.com/willdady/platypus/compare/v2.7.0...v2.7.1) (2026-08-15)


### Bug Fixes

* **frontend:** trace the @swc/helpers ESM files into the standalone image ([#509](https://github.com/willdady/platypus/issues/509)) ([87da498](https://github.com/willdady/platypus/commit/87da498dfe8b56d9aa27b60fdc12844bcd130c3b))

## [2.7.0](https://github.com/willdady/platypus/compare/v2.6.0...v2.7.0) (2026-08-15)


### Features

* **backend:** give plugins a logger on PluginConfigContext ([#502](https://github.com/willdady/platypus/issues/502)) ([3c92e2b](https://github.com/willdady/platypus/commit/3c92e2b23fd8481dcdabfe41c0c730a23baeee18))
* **backend:** route Sub-Agent runs through the run lifecycle ([#487](https://github.com/willdady/platypus/issues/487)) ([c61f7e0](https://github.com/willdady/platypus/commit/c61f7e019a76559e7740506e465db83221b50ad5))
* select a Web-search backend on the Provider form ([#412](https://github.com/willdady/platypus/issues/412)) ([eeed0cf](https://github.com/willdady/platypus/commit/eeed0cf9b2d7e0571d3ebdc7c2cb337c28884ded))


### Bug Fixes

* **backend:** put the Kanban routes and Tool set behind one module ([#486](https://github.com/willdady/platypus/issues/486)) ([2214c68](https://github.com/willdady/platypus/commit/2214c680d30a3ed04c188fa66c40efba201da05c))
* **backend:** say why chat titling was skipped ([#488](https://github.com/willdady/platypus/issues/488)) ([20c1332](https://github.com/willdady/platypus/commit/20c1332354ca96ac76ab1f8b84102cfa737e8754))
* **backend:** scope workspace memory-provider pointers to the workspace ([#483](https://github.com/willdady/platypus/issues/483)) ([b588c78](https://github.com/willdady/platypus/commit/b588c785677f9ab789ad7cbac7e1f35318c6066f))
* **backend:** validate tool set contributions ([#451](https://github.com/willdady/platypus/issues/451)) ([3cd022c](https://github.com/willdady/platypus/commit/3cd022c96e4a7a270ac10b2e1478beb24dba196b))
* **backend:** widen the Scoped-resource authority and migrate the remaining hand-rolled lookups ([#484](https://github.com/willdady/platypus/issues/484)) ([385f543](https://github.com/willdady/platypus/commit/385f54387c2ccc3c5d54cb1f62eb68201933dde2))
* **chat:** show elapsed time on the plugin Web search card ([#473](https://github.com/willdady/platypus/issues/473)) ([74b1900](https://github.com/willdady/platypus/commit/74b1900553f9810c7d8b2dff4841b0163fe27254))
* **docs:** state all three Web-search backend visibility cases ([#477](https://github.com/willdady/platypus/issues/477)) ([e41fa24](https://github.com/willdady/platypus/commit/e41fa24e03eabd58cd88a8a6e4c1894c52102166))
* **frontend:** gate the dead-backend warning on a selected backend ([#472](https://github.com/willdady/platypus/issues/472)) ([39609dc](https://github.com/willdady/platypus/commit/39609dc483a487d8695a8f75596cf19683f34e2e))
* **frontend:** reset the Web-search backend latch between Providers ([#474](https://github.com/willdady/platypus/issues/474)) ([e9d01ca](https://github.com/willdady/platypus/commit/e9d01ca7cc7f6e06459d433911906d7145a8a940))
* **frontend:** stop pointing at a Web-search backend field that is not there ([#507](https://github.com/willdady/platypus/issues/507)) ([da1c50e](https://github.com/willdady/platypus/commit/da1c50e8907906622844da470644ee26a74eef1c))

## [2.6.0](https://github.com/willdady/platypus/compare/v2.5.0...v2.6.0) (2026-08-15)


### Features

* **chat:** measure Context occupancy on a Chat turn ([#453](https://github.com/willdady/platypus/issues/453)) ([5099cfc](https://github.com/willdady/platypus/commit/5099cfc7cad0c87ceaf3eff0a34cba327b472130))
* **chat:** show Context occupancy in the composer and on Trigger runs ([#457](https://github.com/willdady/platypus/issues/457)) ([63aa8a7](https://github.com/willdady/platypus/commit/63aa8a7c4796a268cc82873ccd08ea9ccd47bf91))
* **chat:** show how long each tool call took ([#435](https://github.com/willdady/platypus/issues/435)) ([c308ff1](https://github.com/willdady/platypus/commit/c308ff16084b0ef3baa46e872d75d43874ad84be))
* **frontend:** link the website and docs site from About and ⌘K ([#437](https://github.com/willdady/platypus/issues/437)) ([17b3a7c](https://github.com/willdady/platypus/commit/17b3a7cc576851645c895e3c8d2f8f5188a3b1e7))
* **provider:** cap a model's output tokens per model ([#456](https://github.com/willdady/platypus/issues/456)) ([539e1f4](https://github.com/willdady/platypus/commit/539e1f4aa6e43d98081267433992416018992da5))
* **provider:** declare a Context window per model ([#452](https://github.com/willdady/platypus/issues/452)) ([110e538](https://github.com/willdady/platypus/commit/110e53813a515d038267399a9d2d96813b4f68ba))


### Bug Fixes

* **backend:** clean up kanban card labels when a board label is deleted ([#445](https://github.com/willdady/platypus/issues/445)) ([6267011](https://github.com/willdady/platypus/commit/62670114d979dca1067e46027c42852e73b17062))
* **backend:** propagate tool set factory errors ([#455](https://github.com/willdady/platypus/issues/455)) ([72749ff](https://github.com/willdady/platypus/commit/72749ffd35bea7b88c49ea9d24dbe29370426644))
* **backend:** redact Provider and MCP credentials on read ([#460](https://github.com/willdady/platypus/issues/460)) ([eaf2223](https://github.com/willdady/platypus/commit/eaf2223abc53e0b41999f0b7c599ae831dac97cd))
* **backend:** resolve sub-agent maxSteps to the shared default ([#459](https://github.com/willdady/platypus/issues/459)) ([41f69b5](https://github.com/willdady/platypus/commit/41f69b5c392bae087f1bb02a584c0a95e91358f3))
* **chat:** deliver tool durations on the turn that measured them ([#461](https://github.com/willdady/platypus/issues/461)) ([84eb590](https://github.com/willdady/platypus/commit/84eb590c3d56398ff874aecd7315dbe8e0bff1a5))
* **chat:** fit the context meter to narrow viewports ([#465](https://github.com/willdady/platypus/issues/465)) ([62d4de3](https://github.com/willdady/platypus/commit/62d4de34ab84a40f61214cf80f282118b7d49704))
* **chat:** flag a Sub-Agent answer cut short at the output limit ([#458](https://github.com/willdady/platypus/issues/458)) ([5f0869f](https://github.com/willdady/platypus/commit/5f0869ffdb4518394038304f48b9a772490a4ef1))

## [2.5.0](https://github.com/willdady/platypus/compare/v2.4.1...v2.5.0) (2026-08-09)


### Features

* **backend:** attribute OpenRouter requests to the Platypus app ([#427](https://github.com/willdady/platypus/issues/427)) ([ba09d0f](https://github.com/willdady/platypus/commit/ba09d0f97ee106e90d633f37088141316a7a78b1))


### Bug Fixes

* **backend:** apply an Agent's sampling parameters wherever it runs ([#417](https://github.com/willdady/platypus/issues/417)) ([f23acc8](https://github.com/willdady/platypus/commit/f23acc8d2310adb857dc714fdb4ebf14065804ac))
* **backend:** log the call warnings a Provider raises ([#425](https://github.com/willdady/platypus/issues/425)) ([733b1b1](https://github.com/willdady/platypus/commit/733b1b1ee68feca6a4863c450cf4e2eb2141b046))
* **backend:** name the failing field when a union tool input is rejected ([#431](https://github.com/willdady/platypus/issues/431)) ([34c7d9d](https://github.com/willdady/platypus/commit/34c7d9de9d8c823fc6ed9f0a87e162452885bdd9))
* **backend:** record a trigger run that stopped at the output limit ([#433](https://github.com/willdady/platypus/issues/433)) ([47424f6](https://github.com/willdady/platypus/commit/47424f6b50a8680e8ea431f97e4466c3eefc379c))
* **backend:** record what the model emitted for a rejected tool call ([#430](https://github.com/willdady/platypus/issues/430)) ([093d936](https://github.com/willdady/platypus/commit/093d93625cbda34086110d12f6c8aaeb9d72b1ec))
* **backend:** record why a generation stopped and name invalid tool input ([#419](https://github.com/willdady/platypus/issues/419)) ([cf2a4c8](https://github.com/willdady/platypus/commit/cf2a4c8c826928c670052776eb8215d9f384def8))
* **backend:** resolve a sub-agent at the invoking Workspace's scope ([#423](https://github.com/willdady/platypus/issues/423)) ([3197685](https://github.com/willdady/platypus/commit/319768518942475d0feb81aa755da5f12e09f5f1))
* **backend:** resolve every scoped resource through one visibility authority ([#424](https://github.com/willdady/platypus/issues/424)) ([ca421ab](https://github.com/willdady/platypus/commit/ca421ab38fe51f29c8b560524bfe54949bd0e058))
* **backend:** send one app's OpenRouter attribution instead of a mix ([#432](https://github.com/willdady/platypus/issues/432)) ([af878d5](https://github.com/willdady/platypus/commit/af878d5f282bee7e92146868889a0ae0a6fd4bc0))
* **backend:** stop one rejected prompt from filling the log ([#422](https://github.com/willdady/platypus/issues/422)) ([7ad55e5](https://github.com/willdady/platypus/commit/7ad55e5f848a42e36f095c4cc823dfb1eb1ef9a2))
* mark a streamed reply that stopped at the model's output limit ([#429](https://github.com/willdady/platypus/issues/429)) ([d122b42](https://github.com/willdady/platypus/commit/d122b42aaae8bdb94e2349a8323b541058312882))

## [2.4.1](https://github.com/willdady/platypus/compare/v2.4.0...v2.4.1) (2026-08-05)


### Bug Fixes

* **backend:** make sub-agent delegation failures visible ([#413](https://github.com/willdady/platypus/issues/413)) ([759853d](https://github.com/willdady/platypus/commit/759853d9f2027958bff1694db599d7b64a8c8a45))

## [2.4.0](https://github.com/willdady/platypus/compare/v2.3.0...v2.4.0) (2026-08-02)


### Features

* **frontend:** show org name in settings sidebar and page title ([#410](https://github.com/willdady/platypus/issues/410)) ([38f551b](https://github.com/willdady/platypus/commit/38f551bdeb7651ac14b3eebbfb2064b42ff4c33d))


### Bug Fixes

* **backend:** advertise Model aliases from listModelProviders ([#409](https://github.com/willdady/platypus/issues/409)) ([6f014ac](https://github.com/willdady/platypus/commit/6f014aca3459748a27b0effa695caea460d652c6))
* **backend:** align upsertSkill description bound with shared schema ([#407](https://github.com/willdady/platypus/issues/407)) ([c519854](https://github.com/willdady/platypus/commit/c5198542b9de6b8dacbb6f0f8fe52f6a46b6c7c0))

## [2.3.0](https://github.com/willdady/platypus/compare/v2.2.1...v2.3.0) (2026-08-02)


### Features

* add Provider-scoped Model aliases ([#397](https://github.com/willdady/platypus/issues/397)) ([d8c7b4b](https://github.com/willdady/platypus/commit/d8c7b4b80a3f9ae2b3271a1bfb88bb81bcf70da7))
* add the web-search backend Extension point ([#384](https://github.com/willdady/platypus/issues/384)) ([6c68205](https://github.com/willdady/platypus/commit/6c68205aa8811be4479d44303466b3119eaa252f))
* **frontend:** label and declutter the Provider model rows ([#398](https://github.com/willdady/platypus/issues/398)) ([2e3df91](https://github.com/willdady/platypus/commit/2e3df913ed38ed27893c1499af9d2ee10b263375))
* **frontend:** reveal MCP secrets with an eye toggle ([#400](https://github.com/willdady/platypus/issues/400)) ([bc4bcc4](https://github.com/willdady/platypus/commit/bc4bcc4ad1dee4e0c9a27e44f040ee0a0bc504d1))
* serve chat search from a Web-search backend ([#393](https://github.com/willdady/platypus/issues/393)) ([720c89a](https://github.com/willdady/platypus/commit/720c89aa86fae5ae33993804ea162b92a2991ff4))


### Bug Fixes

* **backend:** attribute plugin factory throws and harden the tool-set registry ([#390](https://github.com/willdady/platypus/issues/390)) ([ad6fdaf](https://github.com/willdady/platypus/commit/ad6fdaf62524da9f80c6db9e8c3854e83c40fd53))
* **backend:** harden the sandbox registry and contribution validation ([#388](https://github.com/willdady/platypus/issues/388)) ([6db3e8f](https://github.com/willdady/platypus/commit/6db3e8fb6fcb8cbba77f5a8ac3127531b000a968))
* **frontend:** gate the search toggle on shared provider capability ([#395](https://github.com/willdady/platypus/issues/395)) ([43345d6](https://github.com/willdady/platypus/commit/43345d692d38b57637afdbe1b1ded6ea3f141587))
* **frontend:** restore the missing space in the sharing dialog description ([#391](https://github.com/willdady/platypus/issues/391)) ([ae9a3d5](https://github.com/willdady/platypus/commit/ae9a3d547195ea9f74c04f7d0309ba273d6a034a))
* **frontend:** show a rejected model row its own error ([#399](https://github.com/willdady/platypus/issues/399)) ([4a49675](https://github.com/willdady/platypus/commit/4a49675c8c03ffb75bcf67986b3d148da7dda071))

## [2.2.1](https://github.com/willdady/platypus/compare/v2.2.0...v2.2.1) (2026-07-26)


### Bug Fixes

* **backend:** make the first-boot seed atomic and fail loudly ([#381](https://github.com/willdady/platypus/issues/381)) ([8ba5cd7](https://github.com/willdady/platypus/commit/8ba5cd772a7258b749986bb5212e4da0ccad3bf7))

## [2.2.0](https://github.com/willdady/platypus/compare/v2.1.5...v2.2.0) (2026-07-26)


### Features

* **backend:** extract PDF/DOCX to text for non-native models ([#363](https://github.com/willdady/platypus/issues/363)) ([3a62299](https://github.com/willdady/platypus/commit/3a622993494f6adaede2278c98081e34619ceaf1))
* **frontend:** add copy link action to kanban cards ([#360](https://github.com/willdady/platypus/issues/360)) ([87fc8de](https://github.com/willdady/platypus/commit/87fc8de41d7e54f081beb52d77df72ae225d13c4))
* rename the Agent and Chat prompt field to Instructions ([#374](https://github.com/willdady/platypus/issues/374)) ([8fa64b2](https://github.com/willdady/platypus/commit/8fa64b240c39dc5696780b9509d77b9a54994ff1))


### Bug Fixes

* **backend:** persist the user's own prompt on agentless chats ([#373](https://github.com/willdady/platypus/issues/373)) ([9ba4403](https://github.com/willdady/platypus/commit/9ba44031b84b4341b3cd2132a534306a93346fdf))

## [2.1.5](https://github.com/willdady/platypus/compare/v2.1.4...v2.1.5) (2026-07-25)


### Bug Fixes

* **backend:** guard egress for model-supplied URLs ([#358](https://github.com/willdady/platypus/issues/358)) ([36102eb](https://github.com/willdady/platypus/commit/36102ebe97eb7ebfa0fe8648a37b79eb4acd4c82))
* centralize file classification ([#349](https://github.com/willdady/platypus/issues/349)) ([cf1b300](https://github.com/willdady/platypus/commit/cf1b300b5046a64e02a746798aa638088305c24b))
* **frontend:** prevent chat input horizontal overflow on mobile ([#352](https://github.com/willdady/platypus/issues/352)) ([0ed863b](https://github.com/willdady/platypus/commit/0ed863be97fa2bb70334e3cc7ca4b1bed4563739))

## [2.1.4](https://github.com/willdady/platypus/compare/v2.1.3...v2.1.4) (2026-07-18)


### Bug Fixes

* **backend:** harden file-attachment normalizer and modelIds resolution ([#344](https://github.com/willdady/platypus/issues/344)) ([76f8890](https://github.com/willdady/platypus/commit/76f88901386714ab7cb21780b53f6e576ee5586c))
* **backend:** make chat titling authoritative on the server ([#340](https://github.com/willdady/platypus/issues/340)) ([d675479](https://github.com/willdady/platypus/commit/d6754790d248204da09056ec6cdfb7f034d978b7))
* gate unsupported file attachments per-model ([#328](https://github.com/willdady/platypus/issues/328)) ([#343](https://github.com/willdady/platypus/issues/343)) ([ffb229f](https://github.com/willdady/platypus/commit/ffb229f58fc72b911be30faaaa773cd1a7c4cd83))
* OpenRouter default file types + provider-form model UX ([#345](https://github.com/willdady/platypus/issues/345)) ([1b2723d](https://github.com/willdady/platypus/commit/1b2723dfa0bb513a15dbc2c99f2f61083f57d9e4))

## [2.1.3](https://github.com/willdady/platypus/compare/v2.1.2...v2.1.3) (2026-07-16)


### Bug Fixes

* **frontend:** populate edit forms from SWR warm cache ([#337](https://github.com/willdady/platypus/issues/337)) ([afd6c1a](https://github.com/willdady/platypus/commit/afd6c1a62ae826c5fe2609f97ddb780f64c0b22e))
* **frontend:** surface agent form validation errors ([#331](https://github.com/willdady/platypus/issues/331)) ([#338](https://github.com/willdady/platypus/issues/338)) ([94233a4](https://github.com/willdady/platypus/commit/94233a4b1159cadc1554462516533134f65b588b))

## [2.1.2](https://github.com/willdady/platypus/compare/v2.1.1...v2.1.2) (2026-07-12)


### Bug Fixes

* **backend:** relay sub-agent text across all steps ([#324](https://github.com/willdady/platypus/issues/324)) ([#325](https://github.com/willdady/platypus/issues/325)) ([8a1711d](https://github.com/willdady/platypus/commit/8a1711d3e09c1c97032e79afd87a11d66a1172d8))

## [2.1.1](https://github.com/willdady/platypus/compare/v2.1.0...v2.1.1) (2026-07-12)


### Bug Fixes

* **backend:** normalize tool results to JSON at the wrapper choke point ([#322](https://github.com/willdady/platypus/issues/322)) ([32cd152](https://github.com/willdady/platypus/commit/32cd15244ca821bc66d881833b87c2911012fee0))

## [2.1.0](https://github.com/willdady/platypus/compare/v2.0.0...v2.1.0) (2026-07-12)


### Features

* **provider:** free-text security guardrails and org identity context ([#306](https://github.com/willdady/platypus/issues/306)) ([bfb0ddd](https://github.com/willdady/platypus/commit/bfb0ddd129c466a7af84a3a8f9d082e6f2b2c9bf))


### Bug Fixes

* **frontend:** show agent indicator on org-scoped skill cards ([#320](https://github.com/willdady/platypus/issues/320)) ([173bf37](https://github.com/willdady/platypus/commit/173bf37846ad1c8b6c852e6bd733585eed6bf248))

## [2.0.0](https://github.com/willdady/platypus/compare/v1.101.0...v2.0.0) (2026-07-12)


### ⚠ BREAKING CHANGES

* self-hosted operators must migrate their deployment config:
    - Enable @platypus/docker via PLATYPUS_PLUGINS list membership; the
      PLATYPUS_SANDBOX_DOCKER_ENABLED gate is removed.
    - FETCH_TOOL_IGNORE_ROBOTS_TXT is removed; set config.ignoreRobotsTxt on
      @platypus/web-fetch via PLATYPUS_PLUGIN_CONFIG.
    - PLATYPUS_SANDBOX_DOCKER_ALLOWED_NETWORKS is removed; set config.allowedNetworks
      on @platypus/docker via PLATYPUS_PLUGIN_CONFIG.

### Features

* **backend:** always-on core plugin set + plugin-system hardening ([#307](https://github.com/willdady/platypus/issues/307)) ([0d4190e](https://github.com/willdady/platypus/commit/0d4190e1dad879bf37cee221fac2183a3e99b5ea))
* **backend:** deploy-time plugin config & shared credentials ([#300](https://github.com/willdady/platypus/issues/300)) ([62de646](https://github.com/willdady/platypus/commit/62de6465553a3d71a06b457ada54ba37fa323a8c))
* **backend:** enforce plugin apiVersion compatibility gate (N and N-1) ([#299](https://github.com/willdady/platypus/issues/299)) ([8108f25](https://github.com/willdady/platypus/commit/8108f253c973d343e7eef912a867033afbf8274c))
* **backend:** manifest-driven plugin loader + @platypuschat/plugin-sdk + first core Tool set plugin ([#297](https://github.com/willdady/platypus/issues/297)) ([327bab8](https://github.com/willdady/platypus/commit/327bab8639951c3eb41b7a6855526532dee0b6ca))
* **backend:** move Docker sandbox network allowlist to plugin config ([#314](https://github.com/willdady/platypus/issues/314)) ([5dc306d](https://github.com/willdady/platypus/commit/5dc306d81247800e4c82eafc64063b6a432295e7))
* **backend:** plugin observability — boot log, GET /plugins, catalog annotations ([#303](https://github.com/willdady/platypus/issues/303)) ([577660f](https://github.com/willdady/platypus/commit/577660f6f986f8b3fc1707af84ac7be171fb9c78))
* **backend:** reframe web-fetch & platform tool sets as core plugins ([#290](https://github.com/willdady/platypus/issues/290)) ([#302](https://github.com/willdady/platypus/issues/302)) ([a9e9266](https://github.com/willdady/platypus/commit/a9e9266ad69b1ae752157443fb2ec20b537fbc71))
* **backend:** sandbox-backend extension point; reframe Docker as @platypus/docker ([#298](https://github.com/willdady/platypus/issues/298)) ([4b1af6d](https://github.com/willdady/platypus/commit/4b1af6d80488a067e13f25b41d928c0c790cee7f))
* **backend:** SSH sandbox backend — shell.exec end-to-end (BYO host) ([#308](https://github.com/willdady/platypus/issues/308)) ([7e6afc5](https://github.com/willdady/platypus/commit/7e6afc59b139b58649a189d38bc467826d6b5c9f))
* **backend:** SSH sandbox fs.list via exec find ([#285](https://github.com/willdady/platypus/issues/285)) ([#310](https://github.com/willdady/platypus/issues/310)) ([7c6be37](https://github.com/willdady/platypus/commit/7c6be378de8c4a64ff6c6a67645cf0c8339be138))
* **backend:** SSH sandbox fs.read/write/edit over SFTP ([#284](https://github.com/willdady/platypus/issues/284)) ([#309](https://github.com/willdady/platypus/issues/309)) ([3dd4b52](https://github.com/willdady/platypus/commit/3dd4b524a574353745416ee113b145c04c509363))
* **backend:** SSH sandbox optional host-key pin verification ([#286](https://github.com/willdady/platypus/issues/286)) ([#311](https://github.com/willdady/platypus/issues/311)) ([b620b97](https://github.com/willdady/platypus/commit/b620b978dfec7fd28cbf3709a5ed5cbd3cecfb84))
* **backend:** third-party plugin loading with contribution-id namespacing ([#301](https://github.com/willdady/platypus/issues/301)) ([cf0c1e1](https://github.com/willdady/platypus/commit/cf0c1e1d20c224e33ad2f5f3625c9fa8d2d854a6))
* **frontend:** read-only Installed Plugins Org-Admin view ([#295](https://github.com/willdady/platypus/issues/295)) ([#305](https://github.com/willdady/platypus/issues/305)) ([6b29c5c](https://github.com/willdady/platypus/commit/6b29c5c125523c1c17b994fcf425c28f4bbb25bb))
* require PLATYPUS_PLUGINS + PLATYPUS_PLUGIN_CONFIG for operator plugin config ([627cb1e](https://github.com/willdady/platypus/commit/627cb1e38111efe40fe31af6526d8f541e1b3255))


### Bug Fixes

* **ci:** make publish-sdk workflow work with OIDC trusted publishing ([#318](https://github.com/willdady/platypus/issues/318)) ([536e197](https://github.com/willdady/platypus/commit/536e197998bc9e432c7f3e803687fbffac4ac113))
* **docs:** restore og:image on doc pages ([#280](https://github.com/willdady/platypus/issues/280)) ([62fd5fd](https://github.com/willdady/platypus/commit/62fd5fdd7131f4e9e7667ffe23e3d9f7d58fe2dc))
* **frontend:** hoist @tailwindcss/postcss so Turbopack can resolve it ([#315](https://github.com/willdady/platypus/issues/315)) ([674a11e](https://github.com/willdady/platypus/commit/674a11e011267d1aeb3de87195e414f39ac189aa))
* improve SEO and meta tags for website and docs ([#282](https://github.com/willdady/platypus/issues/282)) ([3add55a](https://github.com/willdady/platypus/commit/3add55a85ce4b5d1df6abdf46faaa918ccef2160))

## [1.101.0](https://github.com/willdady/platypus/compare/v1.100.0...v1.101.0) (2026-07-01)


### Features

* **docs:** add Platypus logo lockup to top bar ([#278](https://github.com/willdady/platypus/issues/278)) ([52d6d90](https://github.com/willdady/platypus/commit/52d6d90f3d6bd800c3350b945503e1b30c121018))
* generate Open Graph image for website and docs via Playwright ([8e0ba1f](https://github.com/willdady/platypus/commit/8e0ba1f10bfa07647b5dd11a53aafbad1a555382))


### Bug Fixes

* **frontend:** left-align attach dialog text on mobile ([#279](https://github.com/willdady/platypus/issues/279)) ([0c02ae4](https://github.com/willdady/platypus/commit/0c02ae4f9ce723fb5495ce631e1668e3dfb56e63))
* **website:** correct board copy, icon, step count, and workspace description ([a0abf0d](https://github.com/willdady/platypus/commit/a0abf0d8c3efd420ec8781b6ebbcdd5241885494))

## [1.100.0](https://github.com/willdady/platypus/compare/v1.99.1...v1.100.0) (2026-06-26)


### Features

* **backend:** add orgId to webhook event envelope and document webhooks ([#273](https://github.com/willdady/platypus/issues/273)) ([2e0635b](https://github.com/willdady/platypus/commit/2e0635bc80d917663b570b08ae28789d28baf901))

## [1.99.1](https://github.com/willdady/platypus/compare/v1.99.0...v1.99.1) (2026-06-23)


### Bug Fixes

* **backend:** abort no-progress unattended runs and lower maxSteps defaults ([#271](https://github.com/willdady/platypus/issues/271)) ([908d0a0](https://github.com/willdady/platypus/commit/908d0a0e933164a8dc1b35d82cb833415f09a7a9))
* **backend:** stop event triggers from re-firing on their own agent's writes ([#269](https://github.com/willdady/platypus/issues/269)) ([64ebec2](https://github.com/willdady/platypus/commit/64ebec200bddd514d5d14bbd994023a1ad8439a8))

## [1.99.0](https://github.com/willdady/platypus/compare/v1.98.0...v1.99.0) (2026-06-20)


### Features

* **backend:** surface self-hosted reasoning via @ai-sdk/openai-compatible ([#262](https://github.com/willdady/platypus/issues/262)) ([1088b63](https://github.com/willdady/platypus/commit/1088b639ec381c78aa43b5c8474d30c6f7ee52a1))


### Bug Fixes

* **backend:** default chat-mode baseUrl to OpenAI's endpoint ([#266](https://github.com/willdady/platypus/issues/266)) ([2490a8d](https://github.com/willdady/platypus/commit/2490a8d9e35172dd1dc95fa56b68ac1c850c4feb))

## [1.98.0](https://github.com/willdady/platypus/compare/v1.97.0...v1.98.0) (2026-06-18)


### Features

* **website:** add platypus.chat marketing site ([#258](https://github.com/willdady/platypus/issues/258)) ([202ec9e](https://github.com/willdady/platypus/commit/202ec9e2276a6838118829d0a4fa5fb14a541751))


### Bug Fixes

* **frontend:** persist cleared sampling params as null ([#263](https://github.com/willdady/platypus/issues/263)) ([#264](https://github.com/willdady/platypus/issues/264)) ([38b17b1](https://github.com/willdady/platypus/commit/38b17b1259f57d573d3a429950877aae801d7e09))

## [1.97.0](https://github.com/willdady/platypus/compare/v1.96.0...v1.97.0) (2026-06-13)


### Features

* **docs:** add Open Graph and Twitter Card metadata ([#244](https://github.com/willdady/platypus/issues/244)) ([d79cf2b](https://github.com/willdady/platypus/commit/d79cf2b9ad15f656edfc7f11ad4aebc02d80d48a))


### Bug Fixes

* **backend:** adopt typed DB mocks across the test suite ([#239](https://github.com/willdady/platypus/issues/239)–[#242](https://github.com/willdady/platypus/issues/242)) ([#248](https://github.com/willdady/platypus/issues/248)) ([1cee254](https://github.com/willdady/platypus/commit/1cee254f0113097c9d80cf85604052cd1c77afad))
* **backend:** eliminate any/unsafe lint warnings in source code ([#247](https://github.com/willdady/platypus/issues/247)) ([2a88db3](https://github.com/willdady/platypus/commit/2a88db36c80fe24865b2997d5afc91fdf4d1a0ea))
* **backend:** type the shared test DB/auth mock harness ([#246](https://github.com/willdady/platypus/issues/246)) ([842f628](https://github.com/willdady/platypus/commit/842f628034b366246ba9299e88c316d0ea945282))

## [1.96.0](https://github.com/willdady/platypus/compare/v1.95.1...v1.96.0) (2026-06-13)


### Features

* **docs:** deploy to Cloudflare Workers via OpenNext + slim README ([#235](https://github.com/willdady/platypus/issues/235)) ([f736ef9](https://github.com/willdady/platypus/commit/f736ef9b2635d9e0a84f7fa633c1f08d2f89a9f3))

## [1.95.1](https://github.com/willdady/platypus/compare/v1.95.0...v1.95.1) (2026-06-13)


### Bug Fixes

* **backend:** resolve source-level tsc errors in apps/backend ([#232](https://github.com/willdady/platypus/issues/232)) ([75c1439](https://github.com/willdady/platypus/commit/75c14394c0b2032fed06e86b9a1f1cd3111924cc))

## [1.95.0](https://github.com/willdady/platypus/compare/v1.94.0...v1.95.0) (2026-06-08)


### Features

* **docs:** add Self-Hosting section pages ([#228](https://github.com/willdady/platypus/issues/228)) ([b3d444f](https://github.com/willdady/platypus/commit/b3d444fbd9459c0dd67104dc60e97f90cf07f9d4))
* **docs:** Extending section & Reference config pages ([#230](https://github.com/willdady/platypus/issues/230)) ([c068907](https://github.com/willdady/platypus/commit/c068907d9f3ec527dba86c02a498992341b6e6ca))
* **docs:** Getting Started — quick start & first run ([#213](https://github.com/willdady/platypus/issues/213)) ([#227](https://github.com/willdady/platypus/issues/227)) ([76687b3](https://github.com/willdady/platypus/commit/76687b34f69ad8c6f80388413f6d9c4c77615ff0))
* **docs:** scaffold Nextra 4 documentation site ([#206](https://github.com/willdady/platypus/issues/206)) ([#210](https://github.com/willdady/platypus/issues/210)) ([9428886](https://github.com/willdady/platypus/commit/94288869eb938aef21d6771f6627bafbce5eee06))
* **docs:** write the Building with Platypus section ([#231](https://github.com/willdady/platypus/issues/231)) ([ee29d60](https://github.com/willdady/platypus/commit/ee29d601a68605d37bf17dee44e01c33ae0f29d3))
* **docs:** write the Concepts section ([#212](https://github.com/willdady/platypus/issues/212)) ([#229](https://github.com/willdady/platypus/issues/229)) ([e4ebece](https://github.com/willdady/platypus/commit/e4ebece6bd65952ef93504fa14b96456d0cbe3b7))


### Bug Fixes

* **docs:** use green brand accent instead of Nextra default blue ([ce9ef19](https://github.com/willdady/platypus/commit/ce9ef19802d9df08bb2d1f376ed1e4f02a25cd70))

## [1.94.0](https://github.com/willdady/platypus/compare/v1.93.0...v1.94.0) (2026-06-07)


### Features

* **backend:** migrate MCP routes onto ScopedResource ([#189](https://github.com/willdady/platypus/issues/189)) ([#196](https://github.com/willdady/platypus/issues/196)) ([c23a420](https://github.com/willdady/platypus/commit/c23a420fbccaa14c3f94cec81dd5c49c587003ae))
* **backend:** migrate Provider routes onto ScopedResource ([#190](https://github.com/willdady/platypus/issues/190)) ([#197](https://github.com/willdady/platypus/issues/197)) ([0f999ab](https://github.com/willdady/platypus/commit/0f999ab99d8d7ee34a73b15f974726cfe6296e5b))
* **backend:** migrate Skill routes onto ScopedResource ([#188](https://github.com/willdady/platypus/issues/188)) ([#198](https://github.com/willdady/platypus/issues/198)) ([814ffa5](https://github.com/willdady/platypus/commit/814ffa5f19bf78c3da4d2b1e815d169ed83d1e97))
* **backend:** ScopedResource read module + typed-error seam (proven on Agent) ([#195](https://github.com/willdady/platypus/issues/195)) ([aadd822](https://github.com/willdady/platypus/commit/aadd822244be0265371e65e9d8f122c1f984a9b6))


### Bug Fixes

* **backend:** type ScopedResource registry as the real table union ([#199](https://github.com/willdady/platypus/issues/199)) ([c036a18](https://github.com/willdady/platypus/commit/c036a189acb3294a9b74b94687ebdbfc3ccf20d3))
* **frontend:** default workspace owner to current user on create ([4ce66e1](https://github.com/willdady/platypus/commit/4ce66e18a4f7cb2330247a005da0bfb7f7a80dfd))
* **frontend:** defer org toolbar until membership loads ([35e209b](https://github.com/willdady/platypus/commit/35e209bc93611a137cb77445df3d6504a789ce0c))
* **frontend:** show current user as owner option on workspace create ([a41e3b9](https://github.com/willdady/platypus/commit/a41e3b95a8e6c482085285674d4921d01037ef84))

## [1.93.0](https://github.com/willdady/platypus/compare/v1.92.0...v1.93.0) (2026-06-07)


### Features

* blueprints on invitations + Tier 2 workspace settings ([#192](https://github.com/willdady/platypus/issues/192)) ([9007394](https://github.com/willdady/platypus/commit/900739416aa0fa079893a60e7f1dc5e4e7b3102e))

## [1.92.0](https://github.com/willdady/platypus/compare/v1.91.0...v1.92.0) (2026-06-06)


### Features

* Blueprint CRUD + apply macro (Tier 1) ([#184](https://github.com/willdady/platypus/issues/184)) ([66b9499](https://github.com/willdady/platypus/commit/66b9499e274c49df148b3b91f72d9fc6194a9e48))

## [1.91.0](https://github.com/willdady/platypus/compare/v1.90.0...v1.91.0) (2026-06-06)


### Features

* **provider:** add per-provider toggle to disable native web search ([#183](https://github.com/willdady/platypus/issues/183)) ([ddeb861](https://github.com/willdady/platypus/commit/ddeb8614cc167b0d109dffb51343feac9d294696))


### Bug Fixes

* **frontend:** resolve deferred react-hooks & no-img-element lint errors ([#181](https://github.com/willdady/platypus/issues/181)) ([a938aef](https://github.com/willdady/platypus/commit/a938aefc6b423901a35b27492204d544d06d05ed))

## [1.90.0](https://github.com/willdady/platypus/compare/v1.89.1...v1.90.0) (2026-06-02)


### Features

* org-scoped agents + promote, shared-resource editing & central attachments ([#177](https://github.com/willdady/platypus/issues/177)) ([a8af7eb](https://github.com/willdady/platypus/commit/a8af7ebd8a9ab65a43f711c87bed8382b33ed5b9))

## [1.89.1](https://github.com/willdady/platypus/compare/v1.89.0...v1.89.1) (2026-06-01)


### Bug Fixes

* **backend:** verify workspace belongs to path orgId in requireWorkspaceAccess ([#175](https://github.com/willdady/platypus/issues/175)) ([71b8cae](https://github.com/willdady/platypus/commit/71b8cae69c7ba98ad4566e73c097bd2b808f0a2d))
* **frontend:** unbreak ESLint 10 lint + clear mechanical lint errors ([#173](https://github.com/willdady/platypus/issues/173)) ([9c3132b](https://github.com/willdady/platypus/commit/9c3132b0153461ee28a1facc21960fb677892d2d))

## [1.89.0](https://github.com/willdady/platypus/compare/v1.88.0...v1.89.0) (2026-05-31)


### Features

* org-scoped Skills + Promote action for shared resources ([#155](https://github.com/willdady/platypus/issues/155)) ([#170](https://github.com/willdady/platypus/issues/170)) ([c865543](https://github.com/willdady/platypus/commit/c865543f2eb2d4b625af93a2c2eae8342fa26145))

## [1.88.0](https://github.com/willdady/platypus/compare/v1.87.0...v1.88.0) (2026-05-31)


### Features

* attachment spine + locked references for shared resources ([#154](https://github.com/willdady/platypus/issues/154)) ([#163](https://github.com/willdady/platypus/issues/163)) ([8e634c1](https://github.com/willdady/platypus/commit/8e634c187122a5f175aee2eea8ea4a637c3721f9))


### Upgrade notes

Organization-scoped **Providers** and **MCPs** now appear in a Workspace only where they are explicitly **attached** (ADR-0007). On upgrade, a migration automatically attaches every existing org-scoped Provider and MCP to all current Workspaces, so existing setups are unchanged.

**Going forward, a newly created org-scoped Provider/MCP must be attached to each Workspace** — as an org admin, open the workspace's Providers/MCP settings and use **Attach shared provider / Attach shared MCP** — before it will appear (and resolve at chat time) there.

_Local development:_ `drizzle-kit push` does not execute migration files, so the auto-attach backfill does **not** run in a push-based dev environment. After pushing, attach org-scoped resources manually via the UI.

## [1.87.0](https://github.com/willdady/platypus/compare/v1.86.0...v1.87.0) (2026-05-31)


### Features

* admin-only workspace creation + invite-time provisioning ([#161](https://github.com/willdady/platypus/issues/161)) ([8538f57](https://github.com/willdady/platypus/commit/8538f57327c80f49bfad161a1acfcb443df8269a))
* org-scoped MCP (Shared resources prerequisite) ([#159](https://github.com/willdady/platypus/issues/159)) ([59f1f64](https://github.com/willdady/platypus/commit/59f1f649c194ac69eb5607c3cf8bf4ed59ddf017))

## [1.86.0](https://github.com/willdady/platypus/compare/v1.85.1...v1.86.0) (2026-05-30)


### Features

* admin-managed sandbox reachability and credential-bearing config governance ([#151](https://github.com/willdady/platypus/issues/151)) ([417698e](https://github.com/willdady/platypus/commit/417698ef1de6bf71c1a6806fe43b6ba5e9005303))


### Bug Fixes

* **frontend:** make tool call headers and config labels text-selectable ([#145](https://github.com/willdady/platypus/issues/145)) ([129c6bb](https://github.com/willdady/platypus/commit/129c6bb7f4908d0626b958c83f01351e2aa26dea))

## [1.85.1](https://github.com/willdady/platypus/compare/v1.85.0...v1.85.1) (2026-05-28)


### Bug Fixes

* **frontend:** filter model selector by name instead of UUID ([a3014f5](https://github.com/willdady/platypus/commit/a3014f5f924a3d349ec5231d2257996be2c3b822))
* **mcp:** one-click Reauthorize via force flag, surface silent refresh as success ([#144](https://github.com/willdady/platypus/issues/144)) ([f5aa9c7](https://github.com/willdady/platypus/commit/f5aa9c760bfcafd59962f0408ccf5fdbabe1722c))

## [1.85.0](https://github.com/willdady/platypus/compare/v1.84.0...v1.85.0) (2026-05-23)


### Features

* **sandbox:** add workspace-default env vars ([6172bd7](https://github.com/willdady/platypus/commit/6172bd7ee45d540f32d04f863f690838504a3b6a))

## [1.84.0](https://github.com/willdady/platypus/compare/v1.83.2...v1.84.0) (2026-05-23)


### Features

* add Sandbox backend discovery endpoint and wire frontend to it ([7f0cd97](https://github.com/willdady/platypus/commit/7f0cd975415ceb0ad3d6a007db2a154fa16ca340))
* **backend:** add Docker reference Sandbox adapter ([0bbd422](https://github.com/willdady/platypus/commit/0bbd422eca2d012b7549e633fd893d9f3ed1445c))
* **backend:** add explicit apiMode flag to OpenAI provider ([#140](https://github.com/willdady/platypus/issues/140)) ([1b9ee1e](https://github.com/willdady/platypus/commit/1b9ee1ea4d66ff38c7f7afcf67f74d9c42dc2645))
* **backend:** add Sandbox CRUD routes ([a454104](https://github.com/willdady/platypus/commit/a454104f4759e3a69182793a19a5055e9b14b5ec))
* **backend:** add sandbox table schema ([d4f31cb](https://github.com/willdady/platypus/commit/d4f31cbc6398fd7455fdbe49df01bc22e42150e8))
* **backend:** add SandboxBackend interface and registry ([75e597a](https://github.com/willdady/platypus/commit/75e597a0144417e9dc982630e8b4443ca5c3ae05))
* **backend:** apply resource and security limits to Docker sandbox containers ([0095ca8](https://github.com/willdady/platypus/commit/0095ca8adeedd186058218c03d3529c67de3755b))
* **backend:** harden Docker adapter against shell injection + add coverage ([2dc370d](https://github.com/willdady/platypus/commit/2dc370d4b08819ce2ce98287d24dea4afbf5d017))
* **backend:** render Sandbox orientation in the system prompt ([3959a2c](https://github.com/willdady/platypus/commit/3959a2cd789ee5c56d0fa0843fde319829ad32f2))
* **backend:** tear down old adapter on Sandbox backend change ([04c523a](https://github.com/willdady/platypus/commit/04c523aa84b49bbc12540ea7dd76e554a7e017ed))
* **backend:** wire Sandbox teardown into row-delete and Workspace cascade ([9a75da0](https://github.com/willdady/platypus/commit/9a75da0888a69fd93bd7cc0702c91ea32926a5aa))
* **backend:** wire Sandbox tool set into chat-turn resolution ([44b379a](https://github.com/willdady/platypus/commit/44b379a4fd35ad62699c24b861ac87f0ed5a38ec))
* **frontend:** add per-tool icon overrides for Sandbox tools ([816eb19](https://github.com/willdady/platypus/commit/816eb1914d16f46ebc1f4045c45f63ceae35cde3))
* **frontend:** add Sandbox settings UI ([e42d3b4](https://github.com/willdady/platypus/commit/e42d3b453fbfa11fdc7a64459ee41fe0aca5ad80))
* **schemas:** add Sandbox model schemas ([4b3be4f](https://github.com/willdady/platypus/commit/4b3be4f627de730fdb5983ca5fb2ecfdf2de3bee))


### Bug Fixes

* **backend:** append access_type=offline for Google OAuth authorization URLs ([#139](https://github.com/willdady/platypus/issues/139)) ([d25cd7e](https://github.com/willdady/platypus/commit/d25cd7e9fb552e288cf4588589d804cf23f8d7d4))

## [1.83.2](https://github.com/willdady/platypus/compare/v1.83.1...v1.83.2) (2026-05-23)


### Bug Fixes

* **backend:** include configurable OAuth scope in MCP client metadata ([#134](https://github.com/willdady/platypus/issues/134)) ([7d40063](https://github.com/willdady/platypus/commit/7d40063e6e1963ba92ccfd934b2b34b2e28c8826))
* **frontend:** avoid creating duplicate MCP rows on OAuth retry ([#132](https://github.com/willdady/platypus/issues/132)) ([c46714e](https://github.com/willdady/platypus/commit/c46714e861fcc9fdad1c525a97fcb2df54235931))
* **frontend:** reset MCP OAuth authorize button when popup closes ([#131](https://github.com/willdady/platypus/issues/131)) ([9e7367b](https://github.com/willdady/platypus/commit/9e7367b597bdea358a4008b6cdce698b4f6f7303))

## [1.83.1](https://github.com/willdady/platypus/compare/v1.83.0...v1.83.1) (2026-05-23)


### Bug Fixes

* **backend:** include pinned chats in sidebar by ordering them first ([ee7401b](https://github.com/willdady/platypus/commit/ee7401b84512e3ccfde38a3f03a965e8e9d36c93))

## [1.83.0](https://github.com/willdady/platypus/compare/v1.82.3...v1.83.0) (2026-05-16)


### Features

* **schemas:** raise agent description max length to 128 ([0115670](https://github.com/willdady/platypus/commit/0115670df7e87b5f74f435b78e996a4fa39903bd))


### Bug Fixes

* **frontend:** auto-lowercase skill name input to avoid kebab-case errors ([d10c38d](https://github.com/willdady/platypus/commit/d10c38d7c41061ced7b2121dd769445311742a34))
* **frontend:** improve notification bubble contrast in light mode ([fe20494](https://github.com/willdady/platypus/commit/fe20494ef3b7130b83d0ccf8c1fb6f9069fb4ed0))

## [1.82.3](https://github.com/willdady/platypus/compare/v1.82.2...v1.82.3) (2026-05-14)


### Bug Fixes

* **backend:** heartbeat per-step timer and raise trigger timeouts ([e32e5af](https://github.com/willdady/platypus/commit/e32e5af79cc199eae3d754f26c3f078f93a548b1))

## [1.82.2](https://github.com/willdady/platypus/compare/v1.82.1...v1.82.2) (2026-05-13)


### Bug Fixes

* **backend:** log tool boundaries and recover orphaned trigger runs ([cdaa505](https://github.com/willdady/platypus/commit/cdaa505dfa6d43466cc47083eb52bd0b0a820026))

## [1.82.1](https://github.com/willdady/platypus/compare/v1.82.0...v1.82.1) (2026-05-12)


### Bug Fixes

* **backend:** bump per-step timeout on every tool call ([3888dce](https://github.com/willdady/platypus/commit/3888dce1295a203fe9a361baf8c175d9e7076699))
* **frontend:** shrink metric widget value to fit container width ([936d643](https://github.com/willdady/platypus/commit/936d6438be49d084a80d0b50b2f1dcf0469825b4))

## [1.82.0](https://github.com/willdady/platypus/compare/v1.81.0...v1.82.0) (2026-05-12)


### Features

* **frontend:** add Workspace Settings link to user dropdown menu ([c7fdc12](https://github.com/willdady/platypus/commit/c7fdc12cbffc8295500875f9c82c1564a0ac82e1))
* **frontend:** increase skill description max length to 1024 characters ([4289a39](https://github.com/willdady/platypus/commit/4289a39f2944381b15f569df0a0dcbe3a274cc71))


### Bug Fixes

* **backend:** reset per-step timeout during sub-agent activity ([18028a6](https://github.com/willdady/platypus/commit/18028a668fe51157b352d8b7f80aa57601b623de))
* **frontend:** show full agent description in skill form ([c99550b](https://github.com/willdady/platypus/commit/c99550b1459941a0db1dc2471991a811d66f6c90))
* **frontend:** show skeleton layout on trigger run history page during loading ([0cddb36](https://github.com/willdady/platypus/commit/0cddb36d6603f9d02390aaec4bd8ba4ae1f45ce4))

## [1.81.0](https://github.com/willdady/platypus/compare/v1.80.1...v1.81.0) (2026-05-10)


### Features

* **dashboards:** add bar chart widget type ([3e3db05](https://github.com/willdady/platypus/commit/3e3db056cd0ed448458d33a14dc744d427bd61ea))
* **dashboards:** add line chart widget type ([2de869d](https://github.com/willdady/platypus/commit/2de869d631d5e4cc34f2eadf583017eae3fe45d6))
* **dashboards:** add pie chart widget type ([0d898a2](https://github.com/willdady/platypus/commit/0d898a2928a0c2e3e455d3f401f00e2040190f58))


### Bug Fixes

* **dashboards:** rename Done to Save and fix select icon colours ([7c6c16d](https://github.com/willdady/platypus/commit/7c6c16d7e9a7ea59ffb9eefabd9301bfd511b774))

## [1.80.1](https://github.com/willdady/platypus/compare/v1.80.0...v1.80.1) (2026-05-09)


### Bug Fixes

* **schemas:** limit weather widget description to 100 characters ([be2cd70](https://github.com/willdady/platypus/commit/be2cd70dab4043ec52aa087545ad67b4a069e0ce))

## [1.80.0](https://github.com/willdady/platypus/compare/v1.79.0...v1.80.0) (2026-05-09)


### Features

* **frontend:** add expand/pop-out button to markdown dashboard widgets ([b335a95](https://github.com/willdady/platypus/commit/b335a95abab978fa9b048b6ad8c8cdc973937555))
* **frontend:** add weather widget to dashboards ([707287f](https://github.com/willdady/platypus/commit/707287f7d41e3d685b5d79b89d38c928d067ca7c))
* **frontend:** display assigned agent avatar and name on trigger list items ([1046cb0](https://github.com/willdady/platypus/commit/1046cb019df101c49bf166ac369269fe39189894))
* **frontend:** increase centered chat input height by one line ([ec4001e](https://github.com/willdady/platypus/commit/ec4001e29aa19e6031086844da86f91c2f61303b))
* **frontend:** show card count badge in kanban column header ([4e977e8](https://github.com/willdady/platypus/commit/4e977e8917fda1f6d7c26a5d163159ec356abb8f))


### Bug Fixes

* **frontend:** replace Popover with DropdownMenu in kanban assignee picker ([5cc3322](https://github.com/willdady/platypus/commit/5cc332249df3ad9ae381669e7e630d36bdd4abf9))

## [1.79.0](https://github.com/willdady/platypus/compare/v1.78.0...v1.79.0) (2026-05-03)


### Features

* **frontend:** add Dashboards status box to workspace home page ([b4fa4f0](https://github.com/willdady/platypus/commit/b4fa4f089c5064e64c13566c0814e3c5e5c30ccd))
* **frontend:** move dashboards above boards on workspace home page ([2fcbbdf](https://github.com/willdady/platypus/commit/2fcbbdf9232befbc8158800314c69431d1978195))


### Bug Fixes

* **frontend:** prefetch board state in SWR cache before navigating after create ([12e6ce3](https://github.com/willdady/platypus/commit/12e6ce3e9da098cac402ad76e2b703fce54cf5d5))
* **frontend:** reduce gap between workspace home status cards ([c23756c](https://github.com/willdady/platypus/commit/c23756c6b6f224d81536a0fc9b3e5ee86ca10a00))
* **frontend:** reduce inner padding on desktop workspace home status cards ([60b1cde](https://github.com/willdady/platypus/commit/60b1cdefc089afb812e502acbd04feba77fe3044))
* **frontend:** remove background tint from dashboard widget header ([c0a3b62](https://github.com/willdady/platypus/commit/c0a3b62873506dcbae62097ea116f15e9ede623f))
* **frontend:** reorder status cards to match section order with triggers last ([ab9294c](https://github.com/willdady/platypus/commit/ab9294c0f8ce7c8e771431e5eb8712cd307f9698))

## [1.78.0](https://github.com/willdady/platypus/compare/v1.77.0...v1.78.0) (2026-05-03)


### Features

* **backend:** make upsertTrigger description field required ([e0498af](https://github.com/willdady/platypus/commit/e0498afa345d1ed42249ef2a349d1db0b01d70ed))
* **frontend:** replace agent form loading text with skeleton layout ([1221f46](https://github.com/willdady/platypus/commit/1221f466b4ce23197980227e8381bf6f20a5ecb4))


### Bug Fixes

* **dashboards:** extend degree symbol styling to °C and °F ([4dd5956](https://github.com/willdady/platypus/commit/4dd5956f079b45679f3da8fa0d3bcbc2a15a0f9a))

## [1.77.0](https://github.com/willdady/platypus/compare/v1.76.0...v1.77.0) (2026-05-03)


### Features

* **frontend:** add New Dashboard to command menu ([3184a1a](https://github.com/willdady/platypus/commit/3184a1a58ac57e4c9d8c399bc54ac0d39a409860))


### Bug Fixes

* **dashboards:** eliminate skeleton flash on create and fix mobile skeleton layout ([94163ee](https://github.com/willdady/platypus/commit/94163ee40675de82bf7d26d4868316f5e8042f93))
* **dashboards:** remove grid canvas edge padding on mobile ([0e17384](https://github.com/willdady/platypus/commit/0e17384372b6d0764b3601ce1e53db34f80ad507))

## [1.76.0](https://github.com/willdady/platypus/compare/v1.75.0...v1.76.0) (2026-05-03)


### Features

* **dashboards:** improve widget editing UX ([382589d](https://github.com/willdady/platypus/commit/382589de6cd824a29782029306003b12150744db))

## [1.75.0](https://github.com/willdady/platypus/compare/v1.74.1...v1.75.0) (2026-05-03)


### Features

* **dashboards:** add dashboards feature ([a6432cb](https://github.com/willdady/platypus/commit/a6432cbef68dd731c9280d387c7097fb40d3cc9d))
* increase skill body max length from 20000 to 50000 ([e2606f1](https://github.com/willdady/platypus/commit/e2606f1dd68b48e1aa59517ca11e37eb843c4434))


### Bug Fixes

* **backend:** normalize literal \n sequences in notification body ([a825649](https://github.com/willdady/platypus/commit/a8256498b6238ba57c56ae5cc56f753f9e86a23d))

## [1.74.1](https://github.com/willdady/platypus/compare/v1.74.0...v1.74.1) (2026-05-02)


### Bug Fixes

* pin zod below 4.4.0 to restore Bedrock streaming ([936b0f0](https://github.com/willdady/platypus/commit/936b0f06cd542ca485319099140487ed6f19124b))

## [1.74.0](https://github.com/willdady/platypus/compare/v1.73.1...v1.74.0) (2026-05-02)


### Features

* **backend:** split agent-management toolset for finer assignment ([73633bd](https://github.com/willdady/platypus/commit/73633bd87c51af96309947ae7c7fb0b7efa0f396))

## [1.73.1](https://github.com/willdady/platypus/compare/v1.73.0...v1.73.1) (2026-05-02)


### Bug Fixes

* adding missing migration file ([c4fc808](https://github.com/willdady/platypus/commit/c4fc808aee72a5ebda13604cca6f5354dd22d9e2))

## [1.73.0](https://github.com/willdady/platypus/compare/v1.72.0...v1.73.0) (2026-05-02)


### Features

* **backend:** surface agent identity in headless runs ([f2b0055](https://github.com/willdady/platypus/commit/f2b0055103658da33303d464a71bee99be527c8c))
* decouple chat run lifetime from HTTP request ([#113](https://github.com/willdady/platypus/issues/113)) ([b1c20c1](https://github.com/willdady/platypus/commit/b1c20c185b080203fa6036e3a22ddf470211e338))


### Bug Fixes

* **backend:** drop dead trigger /chats handler and restore trigger route tests ([f95f231](https://github.com/willdady/platypus/commit/f95f231e52c06aca856cb10d9ae5557ab228a7c7))

## [1.72.0](https://github.com/willdady/platypus/compare/v1.71.0...v1.72.0) (2026-04-29)


### Features

* share listAgents tool across tool sets and update tools skill ([58fdc45](https://github.com/willdady/platypus/commit/58fdc455080ab6334b5c0309ca757e7b291dc7f4))


### Bug Fixes

* **frontend:** throttle kanban drag-over and broaden column highlight ([82ac856](https://github.com/willdady/platypus/commit/82ac8562579ab7e605aacdec041108751d359579))
* **frontend:** use pointerWithin for kanban card drag collision ([17ca732](https://github.com/willdady/platypus/commit/17ca7320fad496fadc2861fbd5dbae7e8f06899f))

## [1.71.0](https://github.com/willdady/platypus/compare/v1.70.0...v1.71.0) (2026-04-28)


### Features

* add assignee validation tests and API conventions skill ([efbe687](https://github.com/willdady/platypus/commit/efbe68787ade671adbe79dcaac72bd86fe4c17f6))
* **backend:** debounce event trigger execution to prevent stampedes ([864148a](https://github.com/willdady/platypus/commit/864148afbf8a01fb5d8d78b472d6fd1e7e20537b))


### Bug Fixes

* validate super admin assignees and standardize error response format ([c3eed03](https://github.com/willdady/platypus/commit/c3eed031b4041bdc06dbf125896e35bd7293729b))

## [1.70.0](https://github.com/willdady/platypus/compare/v1.69.1...v1.70.0) (2026-04-28)


### Features

* add copyCard kanban tool for single-operation card duplication ([ccb74a2](https://github.com/willdady/platypus/commit/ccb74a2956d00f9019d26719122533f2d5dffe1f))
* add getTrigger tool and slim down listTriggers response ([12107ce](https://github.com/willdady/platypus/commit/12107cee9dfff139ae57e7d0d98325d6b837166d))
* **frontend:** preload workspaces for all orgs on switcher mount ([50f6afe](https://github.com/willdady/platypus/commit/50f6afe78e33799dae6c8ba7e60466331f007072))


### Bug Fixes

* **frontend:** move Write/Preview tabs below dialog heading in expanded textarea ([0722fa7](https://github.com/willdady/platypus/commit/0722fa7007ca812c6acef3af544c53cbe3f6a033))
* prevent duplicate kanban column names within a board ([3a62790](https://github.com/willdady/platypus/commit/3a62790c4acb3e716ed7523f10d0d4e651b2af3d))
* resolve flash of placeholder names on edit workspace context screen ([9d4bf0b](https://github.com/willdady/platypus/commit/9d4bf0b31f1170ec43287b1df7e811598e47b1b3))

## [1.69.1](https://github.com/willdady/platypus/compare/v1.69.0...v1.69.1) (2026-04-27)


### Bug Fixes

* add migration for memory daily summaries schema changes ([b95065e](https://github.com/willdady/platypus/commit/b95065e79d8fe4cdc96ba94cb8c6a05c5b1c51aa))

## [1.69.0](https://github.com/willdady/platypus/compare/v1.68.0...v1.69.0) (2026-04-27)


### Features

* replace per-observation memories with daily summaries and semantic search ([361cc48](https://github.com/willdady/platypus/commit/361cc48cc82c7d996f1a0dd17ea80c7faecf45bc))

## [1.68.0](https://github.com/willdady/platypus/compare/v1.67.2...v1.68.0) (2026-04-26)


### Features

* stream sub-agent activity log and forward abort signal ([69cc92f](https://github.com/willdady/platypus/commit/69cc92ff18043c41f7e3d30a5e46dd62f226de92))


### Bug Fixes

* use totalCount from API for chat count on workspace home page ([f662ed9](https://github.com/willdady/platypus/commit/f662ed980d5b0a2f99813bdc060d46cd279fc5d8))

## [1.67.2](https://github.com/willdady/platypus/compare/v1.67.1...v1.67.2) (2026-04-25)


### Bug Fixes

* **frontend:** exclude chat routes from pull-to-refresh to fix mobile keyboard ([9bdb3d7](https://github.com/willdady/platypus/commit/9bdb3d7820558eacbcd168fcef36a93b0a26e607))

## [1.67.1](https://github.com/willdady/platypus/compare/v1.67.0...v1.67.1) (2026-04-25)


### Bug Fixes

* **frontend:** reduce pull-to-refresh sensitivity with settle-phase gesture detection ([e399f47](https://github.com/willdady/platypus/commit/e399f47355c07428c6d30ac241de606ec3008421))

## [1.67.0](https://github.com/willdady/platypus/compare/v1.66.2...v1.67.0) (2026-04-25)


### Features

* add pull-to-refresh for mobile and fix LAN dev access ([247fa35](https://github.com/willdady/platypus/commit/247fa35fd318308831af9203923d025945f1d8ab))
* **backend:** add bodyDiff parameter to upsertCard tool ([a711c32](https://github.com/willdady/platypus/commit/a711c329e0e4987ac81f944e9a74b12d88569b3e))

## [1.66.2](https://github.com/willdady/platypus/compare/v1.66.1...v1.66.2) (2026-04-24)


### Bug Fixes

* **backend:** replace streaming sub-agent with generateText to fix OOM crash ([75dc71a](https://github.com/willdady/platypus/commit/75dc71a66e6cb503d4326e47b06d35393782859d))

## [1.66.1](https://github.com/willdady/platypus/compare/v1.66.0...v1.66.1) (2026-04-23)


### Bug Fixes

* **backend:** fix MCP client leaks in sub-agents and parallelise chat setup ([58511c6](https://github.com/willdady/platypus/commit/58511c6bbad8441b607cd23319ad5a30d8ba9fe1))

## [1.66.0](https://github.com/willdady/platypus/compare/v1.65.0...v1.66.0) (2026-04-23)


### Features

* **frontend:** improve org switcher UX with skeletons and correct pre-selection ([66632b8](https://github.com/willdady/platypus/commit/66632b89c3da48a78cc812cbd256e404294d4c96))
* **skills:** increase maximum skill body length from 5000 to 20000 characters ([fb9d3f6](https://github.com/willdady/platypus/commit/fb9d3f6e47bc84dd17374de44679a7090e29603a))


### Bug Fixes

* **frontend:** block Enter key submission while response is streaming ([2400b35](https://github.com/willdady/platypus/commit/2400b3571ee41b5eeb3bbd03fbd818cf5377fdfc))

## [1.65.0](https://github.com/willdady/platypus/compare/v1.64.0...v1.65.0) (2026-04-20)


### Features

* **frontend:** add collapsible sections to workspace home page ([399f093](https://github.com/willdady/platypus/commit/399f0933764ec6054ac01abcb79efb7bc68173f2))


### Bug Fixes

* **frontend:** reduce list item spacing on mobile viewports ([aad14c2](https://github.com/willdady/platypus/commit/aad14c2c3fe6b81ee3be3d1a2bca35df9e77d316))

## [1.64.0](https://github.com/willdady/platypus/compare/v1.63.1...v1.64.0) (2026-04-18)


### Features

* add custom HTTP headers support for MCP server connections ([a0c6826](https://github.com/willdady/platypus/commit/a0c6826b8fa681ee6a054b984fae55986a37fee5))

## [1.63.1](https://github.com/willdady/platypus/compare/v1.63.0...v1.63.1) (2026-04-18)


### Bug Fixes

* **backend:** update kanban tests for deleteCard and bulkEditCards changes ([7568854](https://github.com/willdady/platypus/commit/7568854c54e926d8c435d2ad398e7bb800a36509))

## [1.63.0](https://github.com/willdady/platypus/compare/v1.62.0...v1.63.0) (2026-04-18)


### Features

* add root .env file support for Docker Compose ([af25a0a](https://github.com/willdady/platypus/commit/af25a0a35b03396b3ffdcb105353522538b6908e))
* **backend:** add bulkEditCards kanban tool ([8917110](https://github.com/willdady/platypus/commit/8917110f0ef6aee156719870dd5a76c08a418bed))
* **backend:** update deleteCard tool to support bulk deletion ([b611feb](https://github.com/willdady/platypus/commit/b611feb5f00a6475014712777b4e0544760bc82b))
* **frontend:** improve kanban card dialog title, copy button, and scroll behavior ([38d5696](https://github.com/willdady/platypus/commit/38d569697aa6845bef074276681688d8fc595181))


### Bug Fixes

* **backend:** respect X-Forwarded-Proto when constructing file URLs ([8c644f4](https://github.com/willdady/platypus/commit/8c644f44d97ddaf1c82b8ce62e9e4802f394d3a3))

## [1.62.0](https://github.com/willdady/platypus/compare/v1.61.1...v1.62.0) (2026-04-17)


### Features

* **backend:** add listModelProviders tool to agent-management toolset ([169bdb5](https://github.com/willdady/platypus/commit/169bdb5a0b6fd7081eb66d76cb3e0158026405f7))
* **frontend:** add markdown preview tab to expanded textarea modal ([ffe4448](https://github.com/willdady/platypus/commit/ffe44480036fde14f0d05378e4f9124c7a0001ee))
* **frontend:** replace kanban board loading text with skeleton layout ([db60b3c](https://github.com/willdady/platypus/commit/db60b3c2b94fb14e936bd771943747cf84961431))
* **frontend:** show agent avatar in agent and skill form toggle lists ([6d39f17](https://github.com/willdady/platypus/commit/6d39f17e0aaaff85bd6839005ad1cf158553c61f))
* **frontend:** show agent avatar in trigger form agent select ([3e0b995](https://github.com/willdady/platypus/commit/3e0b9956df4e8657bc655546d366f01a240b12ac))


### Bug Fixes

* **frontend:** defer expanded textarea changes until modal closes ([1ddcc83](https://github.com/willdady/platypus/commit/1ddcc83417bc06bc3811683606cc8ea9ed8fb8e4))
* **frontend:** show full descriptions in skills and sub-agent toggle lists ([9329b55](https://github.com/willdady/platypus/commit/9329b55ca9acdb6bdb891be0f86b383aab051a11))

## [1.61.1](https://github.com/willdady/platypus/compare/v1.61.0...v1.61.1) (2026-04-17)


### Bug Fixes

* **frontend:** prevent long unbroken strings from overflowing kanban card dialog on mobile ([2f79921](https://github.com/willdady/platypus/commit/2f7992141518982c90f901df2e5433c443c8fbda))
* **frontend:** prevent sub-agent UI from showing "Completed" while still streaming ([b5e5122](https://github.com/willdady/platypus/commit/b5e5122a5cdd98fedf1b9591cb1ae156183f63df))
* **frontend:** remove superfluous next/last run metadata from trigger list items ([527a082](https://github.com/willdady/platypus/commit/527a0822ea11185ee1454778ad5a3f77fb8a2a94))

## [1.61.0](https://github.com/willdady/platypus/compare/v1.60.0...v1.61.0) (2026-04-16)


### Features

* add deep linking for kanban cards via ?cardId query param ([7bf14bb](https://github.com/willdady/platypus/commit/7bf14bbe6b6682733b0c91ee9e756772bcda893a))
* add OpenRouter web search support and fix search flag for agents ([0b790a7](https://github.com/willdady/platypus/commit/0b790a754c0182d5fb9de496704bc379f877ae59))
* **frontend:** extract AgentAvatar component and replace initials with icons ([c6e6d29](https://github.com/willdady/platypus/commit/c6e6d2924e7a620ec730818114ec1c6defeb6440))
* **frontend:** improve kanban card dialog edit UX and mobile layout ([dc07a8a](https://github.com/willdady/platypus/commit/dc07a8a46ea4706d3e8b06bbf4d816ae41766f0b))

## [1.60.0](https://github.com/willdady/platypus/compare/v1.59.0...v1.60.0) (2026-04-13)


### Features

* **frontend:** display agent avatars in model/agent picker dropdown and trigger ([3b359db](https://github.com/willdady/platypus/commit/3b359db22f1397dc6e4466a8040bd885c116166c))
* **frontend:** display created/updated timestamps in kanban card dialog ([9d0d984](https://github.com/willdady/platypus/commit/9d0d984b6cbaa2d1f394fd580fb51cb2a9f84b01))
* **frontend:** improve agent list card layout with 3-line descriptions ([16ed27a](https://github.com/willdady/platypus/commit/16ed27abb808b8e51ebd9facedd9f4fdf577d760))

## [1.59.0](https://github.com/willdady/platypus/compare/v1.58.1...v1.59.0) (2026-04-13)


### Features

* add execution stats to trigger runs and stop creating chat records ([155ba28](https://github.com/willdady/platypus/commit/155ba28f380af4d1aab7d5e9d551258f97f14f96))


### Bug Fixes

* **frontend:** fix error dialog copy button layout on mobile viewports ([b63f8da](https://github.com/willdady/platypus/commit/b63f8da34e4225853cc7aebceb95beb7fa4e653b))
* **frontend:** prevent long unbroken strings from overflowing agent info dialog on mobile ([79e12fa](https://github.com/willdady/platypus/commit/79e12faee5536e0256302585e0e3b25e5c7038a6))

## [1.58.1](https://github.com/willdady/platypus/compare/v1.58.0...v1.58.1) (2026-04-12)


### Bug Fixes

* **frontend:** convert blob URLs to data URLs before sending attachments to backend ([388beb2](https://github.com/willdady/platypus/commit/388beb26606bb09d3f480f126caac16ce712558a))

## [1.58.0](https://github.com/willdady/platypus/compare/v1.57.0...v1.58.0) (2026-04-12)


### Features

* add card assignee, due date, and priority to kanban ([5c915e9](https://github.com/willdady/platypus/commit/5c915e9591deccbfea4da8a941c0e57a5bc85a80))
* add column filter to event triggers and extract event dispatch module ([be0e9fd](https://github.com/willdady/platypus/commit/be0e9fdd4d29da7a2cd0256ed5fc1a51ec8f13b9))
* **frontend:** group users and agents in kanban assignee picker ([750c118](https://github.com/willdady/platypus/commit/750c118a9784aac30083398728b1362e0bc17810))

## [1.57.0](https://github.com/willdady/platypus/compare/v1.56.1...v1.57.0) (2026-04-12)


### Features

* **frontend:** add "Add Webhook" option to command menu ([e502cfb](https://github.com/willdady/platypus/commit/e502cfbcc8923bf4d2783edf645cbc12a9006ae8))
* **frontend:** add delete confirmation popover to kanban card dialog ([dc8613d](https://github.com/willdady/platypus/commit/dc8613d81d988b419dbab9bad6d66477a5c61338))
* **frontend:** add fun console message with GitHub link ([6e41ac8](https://github.com/willdady/platypus/commit/6e41ac8e8d50bd399c41bf3358937aa6f934b046))
* **frontend:** move workspace settings to header and add sidebar scroll gradient ([fde703a](https://github.com/willdady/platypus/commit/fde703a83fe297f119a7971ac8c000ea06b874f0))
* **frontend:** redesign Add Column button with stacked layout and half width ([95c370f](https://github.com/willdady/platypus/commit/95c370f912ba55af900dda46a17771932972ffc4))
* **frontend:** widen kanban card dialog ([34c51fc](https://github.com/willdady/platypus/commit/34c51fc2e85c9a903ad00f37501baa5ade05ad1f))


### Bug Fixes

* **frontend:** improve kanban card dialog spacing between content and scrollbar ([5fcfcdb](https://github.com/willdady/platypus/commit/5fcfcdb7ed85b9bbb40631cb3bb08a57637647c8))
* **frontend:** swap label and value colors on org settings ID field ([8ea1ff9](https://github.com/willdady/platypus/commit/8ea1ff96eb1de5cdcba8c0da7cfeab2e4c395c8b))
* **frontend:** swap label and value colors on workspace settings ID fields ([428d88e](https://github.com/willdady/platypus/commit/428d88edd33b2718448598b7395ab087c46d1284))

## [1.56.1](https://github.com/willdady/platypus/compare/v1.56.0...v1.56.1) (2026-04-12)


### Bug Fixes

* enable sub-agent delegation for triggered runs and use camelCase tool names ([43b510f](https://github.com/willdady/platypus/commit/43b510f4b20fa7e67bd30e6b2cefa73ff1963a11))
* **frontend:** add horizontal padding to trigger runs page on mobile ([6ea4fae](https://github.com/willdady/platypus/commit/6ea4faee1a096d0746fc630f9471d4a6c1a61122))
* **frontend:** fix kanban card drop positioning and optimize drag handlers ([3ce469d](https://github.com/willdady/platypus/commit/3ce469d1df87aef020e0495b9b040c562a3841ee))
* **frontend:** use text-pretty instead of text-balance for item descriptions ([4ab8144](https://github.com/willdady/platypus/commit/4ab81440ef291b3730af93da48e18fb267c6a282))

## [1.56.0](https://github.com/willdady/platypus/compare/v1.55.2...v1.56.0) (2026-04-11)


### Features

* **backend:** add listToolSets tool to agent management ([8393359](https://github.com/willdady/platypus/commit/8393359dff6c31af809a36bcd2568f02cd9180e6))
* **frontend:** add Edit option and consistent Delete styling to list dropdowns ([3f78500](https://github.com/willdady/platypus/commit/3f7850081e1350423b3275b674291ebe55f9784e))


### Bug Fixes

* **frontend:** prevent navigation when clicking delete in skills dropdown ([dddacef](https://github.com/willdady/platypus/commit/dddacef3abe72d2a425f8577ff6a7d7034a80da7))
* **frontend:** prevent navigation when clicking dropdown items in trigger list ([9605821](https://github.com/willdady/platypus/commit/96058217dd61ae2fc82376e1c55ff1c2bf8b4e37))
* **frontend:** update web search toggle description in trigger form ([aeb66cf](https://github.com/willdady/platypus/commit/aeb66cf96bf38d7b462fb72366d7bec3b7dfada7))

## [1.55.2](https://github.com/willdady/platypus/compare/v1.55.1...v1.55.2) (2026-04-11)


### Bug Fixes

* make schedule-to-trigger migration idempotent for half-migrated databases ([92027e9](https://github.com/willdady/platypus/commit/92027e9bbbb87f65d3251e8dd62666f6d9c38234))

## [1.55.1](https://github.com/willdady/platypus/compare/v1.55.0...v1.55.1) (2026-04-11)


### Bug Fixes

* reorder migration to drop constraint before cascade dropping schedule table ([975eaa4](https://github.com/willdady/platypus/commit/975eaa4de4013bfc609d60d9e3dc6b7a4b2488bc))

## [1.55.0](https://github.com/willdady/platypus/compare/v1.54.0...v1.55.0) (2026-04-11)


### Features

* add event filters to triggers with board-scoped card events ([a4765ac](https://github.com/willdady/platypus/commit/a4765acf0046916581fd13c8c57bbed15a40ed6c))
* add webhook events for kanban card changes ([7393c51](https://github.com/willdady/platypus/commit/7393c51678c8b7587a6df0f1078d227f3fcc4c36))
* rename schedules to triggers across the full stack ([b0a2a64](https://github.com/willdady/platypus/commit/b0a2a64ddffb995d780802e0028c7d20b1254e9d))


### Bug Fixes

* **backend:** resolve TypeScript errors in isSuperAdmin calls ([8ebb472](https://github.com/willdady/platypus/commit/8ebb472f9648b0485ec05b68ce34aed99a25df80))

## [1.54.0](https://github.com/willdady/platypus/compare/v1.53.1...v1.54.0) (2026-04-11)


### Features

* **backend:** replace NDJSON memory format with TSV for token efficiency ([5cc542c](https://github.com/willdady/platypus/commit/5cc542c7bc5b3d8231f859d532f2ff09df0b44d5))
* support multiple webhooks per workspace ([0170dc1](https://github.com/willdady/platypus/commit/0170dc12331348403ca8c1d76396aad0892e469a))


### Bug Fixes

* **backend:** remove deprecated OpenRouter :online search suffix ([4adb852](https://github.com/willdady/platypus/commit/4adb852fc5389c415acf9dd5942249e772a2e8ce))
* **frontend:** update model selector placeholder to mention agents and models ([0fd0f75](https://github.com/willdady/platypus/commit/0fd0f750b7efea8ce57582f5c28e2f8dbfc4a46e))

## [1.53.1](https://github.com/willdady/platypus/compare/v1.53.0...v1.53.1) (2026-04-08)


### Bug Fixes

* **frontend:** fix inconsistent kanban column drag-and-drop reordering ([ae6a9d0](https://github.com/willdady/platypus/commit/ae6a9d0c86ac5bf89f13bc5f881f9d358b57b74d))
* **frontend:** prevent 'Unknown Organization' flash on contexts settings page ([b6d714e](https://github.com/willdady/platypus/commit/b6d714ee2ab5a5a36135adf8439acc1a0f1d5e20))
* **frontend:** prevent agent info dialog footer from being clipped on mobile ([b9de935](https://github.com/willdady/platypus/commit/b9de9354b927759b7e3fb01953ec8ac2a5794929))
* **frontend:** simplify workspace home skeleton and match final layout ([2f15729](https://github.com/willdady/platypus/commit/2f1572992192eb182d86140c92366efab4348ccf))
* **frontend:** use muted foreground color for context form field values ([7c0b54b](https://github.com/willdady/platypus/commit/7c0b54b2257668d497d36df1ae7b78a43a0406bd))

## [1.53.0](https://github.com/willdady/platypus/compare/v1.52.0...v1.53.0) (2026-04-07)


### Features

* display sub-agents in agent info dialog ([081d143](https://github.com/willdady/platypus/commit/081d143f4cf11d70ae5279a5ae26e55d57054618))


### Bug Fixes

* inline file URLs before convertToModelMessages to fix follow-up chat attachments ([d2f318a](https://github.com/willdady/platypus/commit/d2f318ac37e656841133d6abf490788d916ca11e))
* prevent long strings from overflowing error dialog ([0648446](https://github.com/willdady/platypus/commit/06484466bc07ea8ec18ffcab1548590ef9146338))
* skip external link warning for same-domain links ([0c421ff](https://github.com/willdady/platypus/commit/0c421ff87f634e4e2a208f41fc6789d1cf66a03c))

## [1.52.0](https://github.com/willdady/platypus/compare/v1.51.0...v1.52.0) (2026-04-06)


### Features

* add web search support for scheduled agents ([56a541f](https://github.com/willdady/platypus/commit/56a541f035b73824a00f9451d92dcc66f28b4281))

## [1.51.0](https://github.com/willdady/platypus/compare/v1.50.0...v1.51.0) (2026-04-06)


### Features

* add webhook support with per-event toggles ([830e288](https://github.com/willdady/platypus/commit/830e2885872f51af9e07f5bda8a702917a01e3c1))

## [1.50.0](https://github.com/willdady/platypus/compare/v1.49.0...v1.50.0) (2026-04-04)


### Features

* remove Web Push notification feature ([ad9d3ba](https://github.com/willdady/platypus/commit/ad9d3ba3584b2c512067c7a4e3da5fe7a4936d22))


### Bug Fixes

* **frontend:** prevent flash of empty providers state on page refresh ([b3de713](https://github.com/willdady/platypus/commit/b3de713b378b40459c8d48959fa3a61737063ce6))

## [1.49.0](https://github.com/willdady/platypus/compare/v1.48.0...v1.49.0) (2026-04-04)


### Features

* add Web Push notification support ([1498311](https://github.com/willdady/platypus/commit/14983111ef3ec33c992bbc758d2785603f069f40))

## [1.48.0](https://github.com/willdady/platypus/compare/v1.47.0...v1.48.0) (2026-04-03)


### Features

* add OAuth 2.1 authentication for MCP servers ([c258068](https://github.com/willdady/platypus/commit/c258068018cf4d10935f81399f3c1fd4cd8da3f3))

## [1.47.0](https://github.com/willdady/platypus/compare/v1.46.0...v1.47.0) (2026-04-02)


### Features

* **frontend:** add tabbed layout for kanban card dialog on mobile ([b267365](https://github.com/willdady/platypus/commit/b2673653e96c47f0e7ee47920dea41885a051e56))

## [1.46.0](https://github.com/willdady/platypus/compare/v1.45.1...v1.46.0) (2026-04-01)


### Features

* add resource URLs to tool responses ([7f1fa3f](https://github.com/willdady/platypus/commit/7f1fa3f9e9d2a65ec543ba84acb945289790b61b))


### Bug Fixes

* **frontend:** allow dropping cards onto empty kanban columns ([f2b6e2e](https://github.com/willdady/platypus/commit/f2b6e2e7c6103ec2f353ed58b2bb397190edce04))
* **frontend:** make notification dismiss button always visible ([e0c69e1](https://github.com/willdady/platypus/commit/e0c69e1d5e40ba0fbf2a797e954d454be0c60c26))
* **frontend:** make toggle grids single column on mobile ([7582093](https://github.com/willdady/platypus/commit/7582093bebe59e2b1725f24d9764aca6aa728ddf))

## [1.45.1](https://github.com/willdady/platypus/compare/v1.45.0...v1.45.1) (2026-03-31)


### Bug Fixes

* **backend:** return proper error response when chat context resolution fails ([aa1739f](https://github.com/willdady/platypus/commit/aa1739f2b0e9a3148b3c2b163baf26914b55542e))

## [1.45.0](https://github.com/willdady/platypus/compare/v1.44.1...v1.45.0) (2026-03-30)


### Features

* **frontend:** show agent count on skill items with warning styling ([3c2866f](https://github.com/willdady/platypus/commit/3c2866f1a12927eb17a68087753c2b4c68e80219))


### Bug Fixes

* **frontend:** hide scrollbar on mobile workspace stats ([9c85f3d](https://github.com/willdady/platypus/commit/9c85f3d78a1775a9ceb57f6f318d1868748eec5b))

## [1.44.1](https://github.com/willdady/platypus/compare/v1.44.0...v1.44.1) (2026-03-29)


### Bug Fixes

* **backend:** address security, quality, and testing issues ([edf0c98](https://github.com/willdady/platypus/commit/edf0c980137a3c0d6df71729f1b9b7c0705ae172))
* **frontend:** hide scrollbar on workspace stats overflow ([cf0c1a4](https://github.com/willdady/platypus/commit/cf0c1a40569adbc707a170818e08f1b0289a4b60))
* **frontend:** prevent stale SWR data from overwriting streamed messages ([5454289](https://github.com/willdady/platypus/commit/54542892514e82c873f04283a8418c68e66fc848))

## [1.44.0](https://github.com/willdady/platypus/compare/v1.43.0...v1.44.0) (2026-03-29)


### Features

* **frontend:** make app installable as a PWA ([c7b9f4d](https://github.com/willdady/platypus/commit/c7b9f4d5623a4300ebbb0502c61382a7d0695cd1))
* replace tag cloud filtering with search input in sidebar ([111731b](https://github.com/willdady/platypus/commit/111731bf97d18831a774812907f7184dfd85c150))


### Bug Fixes

* **backend:** scope agent CRUD queries by workspaceId to prevent cross-workspace access ([60f3bf6](https://github.com/willdady/platypus/commit/60f3bf62e3146ff37bca4c94993f83ff4c976f02))
* **frontend:** address critical and warning code quality issues ([21e3209](https://github.com/willdady/platypus/commit/21e3209e4e0cd98cad13b3cad6a20a898e29c31d))
* **frontend:** disable autofocus on kanban card edit dialog comment input ([424d9a3](https://github.com/willdady/platypus/commit/424d9a32a7e730703bdd28b932329f28a4b64dfc))
* **frontend:** make workspace home stats compact on mobile ([6e72901](https://github.com/willdady/platypus/commit/6e72901b7dd15905a68c53b5d7002920882aecb8))
* **frontend:** navigate to workspace home after schedule save/delete ([d434c9f](https://github.com/willdady/platypus/commit/d434c9f4a91e82929a335dfb1903d3ee69905d4e))
* **frontend:** use dvh instead of vh for mobile viewport height ([13c5a86](https://github.com/willdady/platypus/commit/13c5a86a769f2e3ef56ceb652497b5861016aba0))

## [1.43.0](https://github.com/willdady/platypus/compare/v1.42.0...v1.43.0) (2026-03-29)


### Features

* add notifications toolset for agent-to-user communication ([7b94549](https://github.com/willdady/platypus/commit/7b94549b1a2a7528c41c72b32461b6b27631b361))
* **frontend:** disable kanban drag on touch devices and add column move menu ([91bf2b2](https://github.com/willdady/platypus/commit/91bf2b27b27ba291cd145f2d1b19ca461acede40))
* **frontend:** increase default agent max steps to 30 and auto-focus board name input ([2e5bfca](https://github.com/willdady/platypus/commit/2e5bfca2b238a4976f7c133823497f0837082ed6))
* **frontend:** sort workspace home lists alphabetically by name ([c27acb9](https://github.com/willdady/platypus/commit/c27acb98f82f5ed20d6552a41f09cdb0d8f26f95))


### Bug Fixes

* **frontend:** fix mobile scroll disabled after switching org ([8fb4946](https://github.com/willdady/platypus/commit/8fb494637a9f2f642f1af8d38516a0c1ee74fdf9))
* **frontend:** use single column layout for workspace IDs on small screens ([07d7ae8](https://github.com/willdady/platypus/commit/07d7ae833a07304d09d3d24a89822a405cb62862))

## [1.42.0](https://github.com/willdady/platypus/compare/v1.41.0...v1.42.0) (2026-03-28)


### Features

* add human-friendly tool names, per-toolset icons, and labels to tool UI ([15b5017](https://github.com/willdady/platypus/commit/15b50171c34f84b026e9504cca48f1f8a42b5127))
* **frontend:** replace workspace loading text with skeleton UI ([b73a242](https://github.com/willdady/platypus/commit/b73a2428414070aab0c3a5e5485f779886ede068))


### Bug Fixes

* **frontend:** remove extra margin between icon and text on Add Label button ([6ecf892](https://github.com/willdady/platypus/commit/6ecf892412cb96e978cef577cbcf541cbfb8bb1c))
* **frontend:** replace full page reload with client-side navigation after auth ([c968b98](https://github.com/willdady/platypus/commit/c968b984226d54b150f6d60b9fbc227ea547aa57))

## [1.41.0](https://github.com/willdady/platypus/compare/v1.40.2...v1.41.0) (2026-03-28)


### Features

* **backend:** add skill management tool set for agents ([3e510dc](https://github.com/willdady/platypus/commit/3e510dcabf109402b0dfb20ce56856b5b5da017e))
* **backend:** combine skill and agent management into single tool set ([45b2808](https://github.com/willdady/platypus/commit/45b28089147689bdcd487c67a03b21ce69a3c3a0))
* **frontend:** add column selector to kanban card edit dialog ([75c564a](https://github.com/willdady/platypus/commit/75c564a6082e4b985a6b4d9096c3745bf1026025))
* **frontend:** add label selection to kanban Add Card dialog ([728f875](https://github.com/willdady/platypus/commit/728f8758fb18cce252ec5b73ee27051129bac8db))
* show agent avatar next to assistant messages in chat ([e7748a5](https://github.com/willdady/platypus/commit/e7748a50f3a37cb6e410b2d9dfed2a0993a39720))


### Bug Fixes

* **frontend:** fix board deletion UX and standardise confirmation dialogs ([e249279](https://github.com/willdady/platypus/commit/e249279922d9d328e492774ecbf7aa1c63590e66))
* **frontend:** fix mobile sidebar closing on workspace switch ([911e80d](https://github.com/willdady/platypus/commit/911e80d0a058369d0d03e2c01eabaf2a66c04b37))
* **frontend:** improve agent card responsive layout and kanban dialog mobile view ([3019a53](https://github.com/willdady/platypus/commit/3019a53f2092edf74a1201da0625dd0ca24eca30))
* **frontend:** make Enter key insert newline on mobile chat input ([c3998d8](https://github.com/willdady/platypus/commit/c3998d8f34d49de779e39cbb5bf60057595c9fef))

## [1.40.2](https://github.com/willdady/platypus/compare/v1.40.1...v1.40.2) (2026-03-22)


### Bug Fixes

* **frontend:** use dynamic viewport height to fix mobile scroll and hidden header ([5722f8d](https://github.com/willdady/platypus/commit/5722f8dcfaf4f3e190a9f2d67a97bf7856d5f92f))

## [1.40.1](https://github.com/willdady/platypus/compare/v1.40.0...v1.40.1) (2026-03-22)


### Bug Fixes

* **frontend:** standardise create/edit page layout across breakpoints ([fd776fd](https://github.com/willdady/platypus/commit/fd776fdd1a283b29ef9e6e8c654fb2fdaa10c515))
* **frontend:** truncate long model ids in selector button on mobile ([eb79b69](https://github.com/willdady/platypus/commit/eb79b69eeaa2e8de6e2a975c6a05c2dd889035c1))
* **frontend:** wrap sidebar header items in SidebarMenu to fix list marker artifacts on Android Chrome ([2590bfd](https://github.com/willdady/platypus/commit/2590bfdc84fdb878976a7f28471379198ad54324))

## [1.40.0](https://github.com/willdady/platypus/compare/v1.39.2...v1.40.0) (2026-03-22)


### Features

* **frontend:** add tooltips to chat input buttons ([9fcf275](https://github.com/willdady/platypus/commit/9fcf275119d5b513fcf784021ff2a9fdc5fe1708))
* **frontend:** collapse sidebar on mobile when clicking New Chat ([b5dbb7a](https://github.com/willdady/platypus/commit/b5dbb7aa8da698de895f14670f1ff1cf30e5b207))


### Bug Fixes

* **frontend:** hide Kbd component on mobile ([139e189](https://github.com/willdady/platypus/commit/139e189f9a039b2151fa292297893ae8c8cf6966))
* **frontend:** position workspace dropdown at bottom on mobile ([8cf69ce](https://github.com/willdady/platypus/commit/8cf69ce8e0c2949f6ed09a192f627348317f8f13))
* **frontend:** show summary panels in two columns at md breakpoint ([12e4abb](https://github.com/willdady/platypus/commit/12e4abb2edfe0f474c1ee67c962f0ca04563ed96))
* reduce horizontal padding on mobile workspace home ([4665383](https://github.com/willdady/platypus/commit/46653831001ba559b76f158b5327b829e6db9cd2))

## [1.39.2](https://github.com/willdady/platypus/compare/v1.39.1...v1.39.2) (2026-03-21)


### Bug Fixes

* **backend:** install optional deps to fix sharp on linuxmusl-arm64 ([88ccea3](https://github.com/willdady/platypus/commit/88ccea301406b8f644a2be2869138892fdf824ee))

## [1.39.1](https://github.com/willdady/platypus/compare/v1.39.0...v1.39.1) (2026-03-21)


### Bug Fixes

* **frontend:** remove invalid props spread on Streamdown in ReasoningContent ([15a184d](https://github.com/willdady/platypus/commit/15a184df432ef7385dde445a425697a42d454282))

## [1.39.0](https://github.com/willdady/platypus/compare/v1.38.0...v1.39.0) (2026-03-21)


### Features

* **agents:** add avatar upload support ([09fc4bb](https://github.com/willdady/platypus/commit/09fc4bbbe3034b5c746e7123d2de85174a1fcea3))
* **frontend:** add board switcher dropdown to Kanban board header ([5a0bfc1](https://github.com/willdady/platypus/commit/5a0bfc13532824bc2923cb2f9589055a2d52e7da))

## [1.38.0](https://github.com/willdady/platypus/compare/v1.37.0...v1.38.0) (2026-03-21)


### Features

* **frontend:** improve tag cloud UX on workspace home page ([c9af11c](https://github.com/willdady/platypus/commit/c9af11ca6fcdee0b4999322086187a83fe8148fe))
* **skills:** move agent-skill association logic to backend ([117d49a](https://github.com/willdady/platypus/commit/117d49a96d0a1b26131d92aaba7c03e6d1b9af4f))


### Bug Fixes

* **frontend:** clear tag filter when edited chat no longer matches active filter ([0208181](https://github.com/willdady/platypus/commit/0208181ff98705962924d3cce69a5353497efa46))
* **frontend:** revalidate SWR cache after provider update to prevent stale form data ([a1b7f2b](https://github.com/willdady/platypus/commit/a1b7f2b1625a005859e8baa7f25d3195460fd2f9))

## [1.37.0](https://github.com/willdady/platypus/compare/v1.36.0...v1.37.0) (2026-03-08)


### Features

* **backend:** refactor toolset registration to support factory functions ([a32939b](https://github.com/willdady/platypus/commit/a32939b3f21ca2d30d15d8840c861096de7727e7))
* **backend:** replace conversion tool pairs with bi-directional tools and remove geometry toolset ([395a3de](https://github.com/willdady/platypus/commit/395a3de9c126991cae5bd022da977689c8d69114))
* **frontend:** add kanban boards and schedules to command palette ([2b4ed1c](https://github.com/willdady/platypus/commit/2b4ed1ceb0b90c678c8e7dfe787d3736ec3e6f31))

## [1.36.0](https://github.com/willdady/platypus/compare/v1.35.0...v1.36.0) (2026-03-08)


### Features

* **backend:** replace addComment with upsertComment and add deleteComment kanban tools ([6ccf1c2](https://github.com/willdady/platypus/commit/6ccf1c25b3d60c8a670e8a8c428db201f5faacee))


### Bug Fixes

* **backend:** pass correct agent ID when loading sub-agent tools ([6829a94](https://github.com/willdady/platypus/commit/6829a94804b01ad916d246bb6b85b3fc4da6a34d))

## [1.35.0](https://github.com/willdady/platypus/compare/v1.34.0...v1.35.0) (2026-03-07)


### Features

* add kanban card comments with agent tool support ([6362598](https://github.com/willdady/platypus/commit/6362598fb08dda1cc5f6209a6758d351c2ab537f))

## [1.34.0](https://github.com/willdady/platypus/compare/v1.33.0...v1.34.0) (2026-03-02)


### Features

* add kanban board feature for visual work management ([eff4e56](https://github.com/willdady/platypus/commit/eff4e5613225bedf400b9f3a53eedd8d0e77b968))

## [1.33.0](https://github.com/willdady/platypus/compare/v1.32.0...v1.33.0) (2026-03-01)


### Features

* add schedule feature for automated agent execution ([9d6086e](https://github.com/willdady/platypus/commit/9d6086e0dcafc81e90c144d877e58981a0e83934))
* **backend:** add storage backend for chat file attachments ([42112b1](https://github.com/willdady/platypus/commit/42112b1c34da9c83c52e78af44ab925c34cc4562))

## [1.32.0](https://github.com/willdady/platypus/compare/v1.31.1...v1.32.0) (2026-02-22)


### Features

* **backend:** add web-fetch tool set ([dbb66f5](https://github.com/willdady/platypus/commit/dbb66f512aefe2365fedfeb36bd595aec38cda8f))
* **frontend:** add reveal/hide toggle for API key field in provider form ([5aa81cf](https://github.com/willdady/platypus/commit/5aa81cff4f7d9233cd3a97f15b2053facc746b5c))
* **frontend:** show sub-agent count on agents list items ([42c47fe](https://github.com/willdady/platypus/commit/42c47fe55aa65b5c33ed81265ac10dd0e8c0a300))


### Bug Fixes

* **frontend:** clear tag filters when last filtered chat is deleted ([eb1a12d](https://github.com/willdady/platypus/commit/eb1a12dccf6c92d9e44a26f526b78701ccd91411))
* improve chat error handling and error dialog UX ([6b61f57](https://github.com/willdady/platypus/commit/6b61f577d2508319258ebd6cda7b8237c9c1e37e))

## [1.31.1](https://github.com/willdady/platypus/compare/v1.31.0...v1.31.1) (2026-02-16)


### Bug Fixes

* delete orphaned workspaces before setting owner_id NOT NULL constraint ([872dbed](https://github.com/willdady/platypus/commit/872dbedec07b513be0892c653eebd3386f6ce541))

## [1.31.0](https://github.com/willdady/platypus/compare/v1.30.0...v1.31.0) (2026-02-15)


### Features

* migrate sub-agents to AI SDK native implementation ([c54990c](https://github.com/willdady/platypus/commit/c54990c7f5c3bf1b5db4b2af4c4688dc594b787a))

## [1.30.0](https://github.com/willdady/platypus/compare/v1.29.0...v1.30.0) (2026-02-15)


### Features

* add tag-based chat filtering ([c16253d](https://github.com/willdady/platypus/commit/c16253d41ba86adb02d1435d1eb2aff21d5117ca))
* include existing workspace tags in generate-metadata prompt ([cf26e1a](https://github.com/willdady/platypus/commit/cf26e1a861fbad1bf24633e55d3fc38923f11d61))


### Bug Fixes

* revalidate chat list in sidebar after mutations ([2b3fbdc](https://github.com/willdady/platypus/commit/2b3fbdc3be2ea2d95aff4db078ed23417ceb6e51))

## [1.29.0](https://github.com/willdady/platypus/compare/v1.28.0...v1.29.0) (2026-02-14)


### Features

* implement automatic memory extraction system ([d563b73](https://github.com/willdady/platypus/commit/d563b7327f353ff1a8fa5076934c9fb7629c8539))


### Bug Fixes

* **tests:** update tests for memory feature and provider schema ([6db28bb](https://github.com/willdady/platypus/commit/6db28bb90c023f6e31955e8640ed16bc6406bd3c))

## [1.28.0](https://github.com/willdady/platypus/compare/v1.27.0...v1.28.0) (2026-02-14)


### Features

* change workspaces to single-user ownership model ([e1a3e9f](https://github.com/willdady/platypus/commit/e1a3e9fc28ef7d424baabb512f5f1a1e5f31de08))

## [1.27.0](https://github.com/willdady/platypus/compare/v1.26.3...v1.27.0) (2026-02-09)


### Features

* removed the elicitation toolset ([0b12ac9](https://github.com/willdady/platypus/commit/0b12ac9e548edf3ef7d50bbf7f2b33bc5271df76))

## [1.26.3](https://github.com/willdady/platypus/compare/v1.26.2...v1.26.3) (2026-02-09)


### Bug Fixes

* make askFollowupQuestion a client-side tool to prevent infinite resubmission ([537337e](https://github.com/willdady/platypus/commit/537337ec1a6023c3f9f4b2accb642dbe84d1ea08))

## [1.26.2](https://github.com/willdady/platypus/compare/v1.26.1...v1.26.2) (2026-02-08)


### Bug Fixes

* add missing icon to workspace contexts header ([9adb35a](https://github.com/willdady/platypus/commit/9adb35ad6553474e37aba744426609e274a9ce18))
* resolve performance issues with chat refetching and sub-agent panel ([b9a116b](https://github.com/willdady/platypus/commit/b9a116b5b493fe6ad49d83cb922b36d2564a2228))

## [1.26.1](https://github.com/willdady/platypus/compare/v1.26.0...v1.26.1) (2026-02-08)


### Bug Fixes

* missing database migration files ([7ebf435](https://github.com/willdady/platypus/commit/7ebf435f8e177a372e290d37f24fdb9b490052cd))

## [1.26.0](https://github.com/willdady/platypus/compare/v1.25.0...v1.26.0) (2026-02-08)


### Features

* added experimental sub-agents feature ([57a096e](https://github.com/willdady/platypus/commit/57a096e7a7abf0ad7b4b738b7b9c5c1081eca54c))

## [1.25.0](https://github.com/willdady/platypus/compare/v1.24.1...v1.25.0) (2026-02-07)


### Features

* add workspace-level task model provider configuration ([3dc91aa](https://github.com/willdady/platypus/commit/3dc91aa8715b58ec0427aef0d8defa2f9c7f9279))
* **backend:** updated metadata prompt to avoid ambiguous tag words ([a392ee1](https://github.com/willdady/platypus/commit/a392ee10a666d5f88dcf348ea71fb5732f0bf562))

## [1.24.1](https://github.com/willdady/platypus/compare/v1.24.0...v1.24.1) (2026-02-02)


### Bug Fixes

* **frontend:** expandable textareas no longer occaisionally animate on mount ([d2d8c5e](https://github.com/willdady/platypus/commit/d2d8c5e32a25159dd65f0b4e7c35f5dfa740ae45))
* resolve multiple UI issues and improve form components ([11937d5](https://github.com/willdady/platypus/commit/11937d5b46713508061b5dbd8de74937104b0da7))

## [1.24.0](https://github.com/willdady/platypus/compare/v1.23.1...v1.24.0) (2026-02-01)


### Features

* allow empty context and enforce 1000 char limit ([c4e1398](https://github.com/willdady/platypus/commit/c4e13981b08982c8fb3a84d659c284fb1a58f088))

## [1.23.1](https://github.com/willdady/platypus/compare/v1.23.0...v1.23.1) (2026-02-01)


### Bug Fixes

* add missing database migration files ([a7e42f8](https://github.com/willdady/platypus/commit/a7e42f859975c8fec18dd410f0754ed4ed790e78))

## [1.23.0](https://github.com/willdady/platypus/compare/v1.22.0...v1.23.0) (2026-02-01)


### Features

* add user context management system ([1bce7c3](https://github.com/willdady/platypus/commit/1bce7c308e6b7cf9475ac5c9b23e0a5b374b7747))


### Bug Fixes

* **backend:** failing test ([ba88e2d](https://github.com/willdady/platypus/commit/ba88e2d6242bb481bd3421016059c7e9686a7e29))
* **frontend:** links in chat messages now render with cursor pointer ([2fb183c](https://github.com/willdady/platypus/commit/2fb183cd72080a6ae97da4c5f39e2daa53147f32))
* **frontend:** now setting button cursor style globally ([7700fca](https://github.com/willdady/platypus/commit/7700fca7d9cec6b9f81b6a36d16d10294b362570))

## [1.22.0](https://github.com/willdady/platypus/compare/v1.21.1...v1.22.0) (2026-01-29)


### Features

* chats are now "pinned" instead of "starred" ([a4cd0ae](https://github.com/willdady/platypus/commit/a4cd0ae28a5b94ae974f35cb8705a85563eca705))

## [1.21.1](https://github.com/willdady/platypus/compare/v1.21.0...v1.21.1) (2026-01-29)


### Bug Fixes

* **backend:** missing migration files ([98ca688](https://github.com/willdady/platypus/commit/98ca6888efc3b23a3d36265103c0b9b05ee257c2))

## [1.21.0](https://github.com/willdady/platypus/compare/v1.20.0...v1.21.0) (2026-01-29)


### Features

* admins can now change passwords and delete users ([379aef3](https://github.com/willdady/platypus/commit/379aef31405c019299b2d3b18b02f9e27b8683eb))


### Bug Fixes

* failing tests after making Agent description field mandatory ([f1a44ac](https://github.com/willdady/platypus/commit/f1a44ac46b17d2b443c78c3e9da762a70ed879b6))

## [1.20.0](https://github.com/willdady/platypus/compare/v1.19.0...v1.20.0) (2026-01-27)


### Features

* **backend:** chat loop now ends when the `askFollowupQuestion` tool is called. ([4d12b08](https://github.com/willdady/platypus/commit/4d12b0877784231f157f009c4d8d02b89eac01cb))
* **frontend:** display tool set and skill counts on agent cards ([66ea7b3](https://github.com/willdady/platypus/commit/66ea7b31188a1e2de2cea47e3db805f9a46c143a))

## [1.19.0](https://github.com/willdady/platypus/compare/v1.18.1...v1.19.0) (2026-01-23)


### Features

* **agent:** add configurable input placeholder text ([36c21f0](https://github.com/willdady/platypus/commit/36c21f05567a75a9bf32bc2fe2868fcd350f1ac5))
* **frontend:** add Skills count panel to workspace home page ([8c26afa](https://github.com/willdady/platypus/commit/8c26afa95d73ea03ba4b047ae3f945f9cda5b4f5))


### Bug Fixes

* **frontend:** Skill toggle on the Agent edit page now correctly shows the Skill description instead of the body ([bc19036](https://github.com/willdady/platypus/commit/bc1903639e463c8fc57623f7271b6356f7201ce8))

## [1.18.1](https://github.com/willdady/platypus/compare/v1.18.0...v1.18.1) (2026-01-21)


### Bug Fixes

* clicking submit immediately after paste-to-prompt now works as expected ([1aaf361](https://github.com/willdady/platypus/commit/1aaf361983ebf4f1eb671def1c37e71ea58e9e52))

## [1.18.0](https://github.com/willdady/platypus/compare/v1.17.0...v1.18.0) (2026-01-10)


### Features

* **frontend:** agents can now be cloned easily ([c175e49](https://github.com/willdady/platypus/commit/c175e49682dad3062a769338fc83a9fbb662653e))


### Bug Fixes

* **frontend:** clicking the chat submit button when in the streaming state now correctly cancels the stream ([b03f2eb](https://github.com/willdady/platypus/commit/b03f2eb3e4f695b512cd81daace69f51cf04cdeb))

## [1.17.0](https://github.com/willdady/platypus/compare/v1.16.0...v1.17.0) (2026-01-08)


### Features

* changed default ports for frontend and backend ([1670146](https://github.com/willdady/platypus/commit/167014669103cdb5f7775f09a3f771e9a7661930))
* **frontend:** active workspace name now appears in browser title ([a4864ba](https://github.com/willdady/platypus/commit/a4864ba02d0cf9e50085bb36ec0cf80665c1ccd7))
* **skills:** body max length increased from 2000 to 5000 characters ([e432efb](https://github.com/willdady/platypus/commit/e432efb5e5995b54ceacc7cef8701e6cedbcb5b2))
* **tool:** optimised askFollowupQuestion to spend fewer tokens ([a4f2dcb](https://github.com/willdady/platypus/commit/a4f2dcb412348bbe1684432ddc7c93a82df842c4))

## [1.16.0](https://github.com/willdady/platypus/compare/v1.15.0...v1.16.0) (2026-01-07)


### Features

* **backend:** add time tools ([60e8186](https://github.com/willdady/platypus/commit/60e81864116f92156f02c695df34da638fcf2c9a))
* **frontend:** agents now appear in command menu ([f176f97](https://github.com/willdady/platypus/commit/f176f976fedd9f6957ea2004f5ff74ef7e283b68))

## [1.15.0](https://github.com/willdady/platypus/compare/v1.14.1...v1.15.0) (2026-01-07)


### Features

* **frontend:** new chats now default to the previously used agent or model ([cb78842](https://github.com/willdady/platypus/commit/cb78842a0964c4a0dd87cee3e520fce84e586967))

## [1.14.1](https://github.com/willdady/platypus/compare/v1.14.0...v1.14.1) (2026-01-06)


### Bug Fixes

* **frontend:** message actions only appear on last message once streaming stops ([1640921](https://github.com/willdady/platypus/commit/164092120aa364602b9e201a3669d8831b8129fa))

## [1.14.0](https://github.com/willdady/platypus/compare/v1.13.1...v1.14.0) (2026-01-04)


### Features

* **backend:** the user's name and id and now included in the system prompt ([a021f82](https://github.com/willdady/platypus/commit/a021f82527644f0f40186fbaeb4974313b9efbb8))
* **frontend:** add description to workspace context field ([7bfab80](https://github.com/willdady/platypus/commit/7bfab80fdad48a758b637241811ea22fba5087e3))
* **frontend:** implement route-based organization selection and fix layout flicker ([3015c71](https://github.com/willdady/platypus/commit/3015c711d0029bc7215cb96dd9df1131fe300fd0))
* **frontend:** reduced backdrop blur on ExpandableTextarea ([aadde9e](https://github.com/willdady/platypus/commit/aadde9ee597e0948e10c3d829872c2afb7e1b869))


### Bug Fixes

* **frontend:** organizations are sorted alphabetically ([b8421cd](https://github.com/willdady/platypus/commit/b8421cd98dc3152e0933029740ed732c341b38bf))
* **frontend:** workspaces are sorted alphabetically ([93e4dc5](https://github.com/willdady/platypus/commit/93e4dc5de7623fe76ddbf4f675b20c450994a7ca))

## [1.13.1](https://github.com/willdady/platypus/compare/v1.13.0...v1.13.1) (2026-01-03)


### Bug Fixes

* **frontend:** frontend docker image failing to build ([c87315d](https://github.com/willdady/platypus/commit/c87315d4faa1226ca74cbb589493b25175398c0f))

## [1.13.0](https://github.com/willdady/platypus/compare/v1.12.0...v1.13.0) (2026-01-03)


### Features

* **ai-sdk:** upgrading to latest version ([6ca4598](https://github.com/willdady/platypus/commit/6ca459844ce8c5722f84510ad0960b3bebced6b4))
* **backend:** add askFollowupQuestion elicitation tool ([858c12f](https://github.com/willdady/platypus/commit/858c12f5c6f9626425e80587cf2054a652be6f95))
* **frontend:** added UI for the loadSkill tool ([a6d5688](https://github.com/willdady/platypus/commit/a6d5688582ec6567d6748bef3c871c37bad2cfe7))
* **frontend:** implement AskFollowupQuestionTool component and integration ([3a76fe0](https://github.com/willdady/platypus/commit/3a76fe04badcf684d76193bcc3c92a21e940c205))
* **frontend:** support rendering images in chat messages and unify message actions ([beb3dbe](https://github.com/willdady/platypus/commit/beb3dbe9174eb0ea6fd497c88ddd78b3931eeb1c))
* **provider:** added Anthropic ([8fced03](https://github.com/willdady/platypus/commit/8fced0373c480a648a8426b4571f5e990490ad4b))
* **schemas:** minor tweaks to skill field length requirements ([e2a04b9](https://github.com/willdady/platypus/commit/e2a04b9a9c7227a51293deae3cc48fdb3e94b6a8))

## [1.12.0](https://github.com/willdady/platypus/compare/v1.11.0...v1.12.0) (2026-01-01)


### Features

* **frontend:** add support for editing chat tags with TagInput component ([6dc7862](https://github.com/willdady/platypus/commit/6dc78622979d25a8778b12997a33ac4779b6ba95))
* **frontend:** users can now change their name via settings screen ([aa6ee9d](https://github.com/willdady/platypus/commit/aa6ee9d3b7b54f10fffe21a22e4554c0f0b2e330))

## [1.11.0](https://github.com/willdady/platypus/compare/v1.10.0...v1.11.0) (2025-12-31)


### Features

* **frontend:** add ExpandableTextarea component with full-screen mode ([820f6b3](https://github.com/willdady/platypus/commit/820f6b3b256cde03ab6cd76812b31b5620099017))
* **frontend:** style tweaks on Org picker screen ([60bb48b](https://github.com/willdady/platypus/commit/60bb48b41bc713fd867276978f9982bb372d880b))
* **frontend:** updated CSS theme ([316965f](https://github.com/willdady/platypus/commit/316965f818e0cfbac78bf7df0964fc752adf90eb))


### Bug Fixes

* **frontend:** mode toggle dropdown now uses cursor pointer ([c62c34c](https://github.com/willdady/platypus/commit/c62c34c7ba7a5eb19675f4f51f59526df2193b2a))

## [1.10.0](https://github.com/willdady/platypus/compare/v1.9.0...v1.10.0) (2025-12-31)


### Features

* **frontend:** add new agent and skill options to command menu ([02a030f](https://github.com/willdady/platypus/commit/02a030f25bdabac3aae200de831be1bca52af8ba))
* **frontend:** create reusable TextareaWithCounter component and use in forms ([dc98771](https://github.com/willdady/platypus/commit/dc98771f427108acb8e91b3e7b3f722e25ca1c57))
* **frontend:** fix font variables and apply mono-spaced font to workspace context ([965a54e](https://github.com/willdady/platypus/commit/965a54e950524349bff6eefd47e629364a4662c0))
* **frontend:** remove quick action buttons from workspace home ([5f8b784](https://github.com/willdady/platypus/commit/5f8b784f7b7774fa7ef90ea69b3a48144be4c2e2))


### Bug Fixes

* **backend:** enforce kebab-case and deduplicate tags in generate-metadata ([cbe87d7](https://github.com/willdady/platypus/commit/cbe87d798f6364cddba2060eab3e7cacd1f35999))
* **schemas:** allow null for optional workspace context ([2ea8903](https://github.com/willdady/platypus/commit/2ea8903b5a22377b7a09e962388a5a0227b2d2ba))

## [1.9.0](https://github.com/willdady/platypus/compare/v1.8.0...v1.9.0) (2025-12-30)


### Features

* **skills:** can now create skills and assign them to agents! ([dc8c7c3](https://github.com/willdady/platypus/commit/dc8c7c307ef0b2de6a5c1905d80a153cc116d166))


### Bug Fixes

* **ui:** regression where chat model select was unselected when starting a new chat ([6f1bfd1](https://github.com/willdady/platypus/commit/6f1bfd1858626e6ca89ed2af21fc5f4a55fbd219))

## [1.8.0](https://github.com/willdady/platypus/compare/v1.7.0...v1.8.0) (2025-12-30)


### Features

* **workspace:** added "context" field to workspace ([8d2a113](https://github.com/willdady/platypus/commit/8d2a113dbb7746ffce86dd5003e5d708fa0e0183))

## [1.7.0](https://github.com/willdady/platypus/compare/v1.6.2...v1.7.0) (2025-12-29)


### Features

* **agents:** description field now limited to a maximum of 96 characters ([d82c53b](https://github.com/willdady/platypus/commit/d82c53b97e93c61904fafc9c7824dbd5b5407c7f))
* **ui:** added dedicated empty state when an Org has no Workspaces ([8ee9262](https://github.com/willdady/platypus/commit/8ee926298ebc051b51fcdcf4e654db1157a29b3c))


### Bug Fixes

* **backend:** truncate generated chat titles before writing to database ([9211908](https://github.com/willdady/platypus/commit/9211908f78a4ec71c21ccfeaa6f990dee55abc5c))
* **ui:** organization menu items now correctly show cursor pointer on hover ([72a1377](https://github.com/willdady/platypus/commit/72a13770766abb56666aae742b6270260e02b6e4))

## [1.6.2](https://github.com/willdady/platypus/compare/v1.6.1...v1.6.2) (2025-12-28)


### Bug Fixes

* **agents:** starting a chat from an agent's "New Chat" button selects the agent on the chat screen model picker ([c4487c4](https://github.com/willdady/platypus/commit/c4487c4f1014e89ba9617992c298f8f2d31993ba))

## [1.6.1](https://github.com/willdady/platypus/compare/v1.6.0...v1.6.1) (2025-12-28)


### Bug Fixes

* **ui:** incorrect navigation to missing page after submitting agent creation form ([53a892b](https://github.com/willdady/platypus/commit/53a892bf10a822248e1ac737cdc26cba6ad0b985))
* **ui:** sign-in/up forms now show cursor pointer on submit buttons ([edcf559](https://github.com/willdady/platypus/commit/edcf5596a0fa5df6e78132fb7ea8a2367925d0cc))

## [1.6.0](https://github.com/willdady/platypus/compare/v1.5.1...v1.6.0) (2025-12-28)


### Features

* **providers:** add org-scoped providers in addtion to existing workspace-scoped providers ([215b010](https://github.com/willdady/platypus/commit/215b0101d8f9960cffd50fb66bd513a4edafdf61))
* **ui:** add "Profile Settings" option to command menu ([4ad7f96](https://github.com/willdady/platypus/commit/4ad7f96d2951ff1b80d2e39989cb34ce94a1e088))
* **ui:** added Home button to Org settings screens ([8e2c2ad](https://github.com/willdady/platypus/commit/8e2c2adb6d7159cc84cc259a999c1439560068ec))


### Bug Fixes

* **spelling:** renamed all occurances of "organisation" to US spelling "organization" ([a1022dc](https://github.com/willdady/platypus/commit/a1022dc14c473402e64b5b90e38799b5fd1a2d12))

## [1.5.1](https://github.com/willdady/platypus/compare/v1.5.0...v1.5.1) (2025-12-27)


### Bug Fixes

* **ui:** base URL on provider form no longer pre-fills when selecting OpenRouter as provider type ([f4453b9](https://github.com/willdady/platypus/commit/f4453b96e24cf75c5c55e2a2cf754b0f914f109a))
* **ui:** chat screen not sending credentials to backend ([fba0340](https://github.com/willdady/platypus/commit/fba0340c54adb34fae5d5ec1208c72265cc1100f))

## [1.5.0](https://github.com/willdady/platypus/compare/v1.4.0...v1.5.0) (2025-12-27)


### Features

* **testing:** add Vitest and tests for backend routes and middleware ([d6fa43f](https://github.com/willdady/platypus/commit/d6fa43f5ec2af96d08b0385f5f8156f284fd6265))
* **ui:** added not-found page ([be04735](https://github.com/willdady/platypus/commit/be04735a02e828d870c5b06aac4de407906ce4eb))
* updated next.js to 16.1.1 ([53cc9ac](https://github.com/willdady/platypus/commit/53cc9acba2575988c9a69e243758c4480ea8be99))


### Bug Fixes

* **ui:** navigating to an Org when not signed-in now correctly redirects to sign-in page ([d8d59fb](https://github.com/willdady/platypus/commit/d8d59fb03a8f1932199ca27e1f0b7a4eeaf88ce9))

## [1.4.0](https://github.com/willdady/platypus/compare/v1.3.0...v1.4.0) (2025-12-26)


### Features

* **backend:** adding logging library ([0b6ac70](https://github.com/willdady/platypus/commit/0b6ac7098eed6f1edf0ff066d836db13c39ee8c6))
* **ui:** improved empty states for the Providers and MCP settings screens ([ab61b9d](https://github.com/willdady/platypus/commit/ab61b9d5865cb339d1e826aab462bb90930192ea))


### Bug Fixes

* **backend:** setting NODE_ENV=production in Dockerfile ([e3bfd77](https://github.com/willdady/platypus/commit/e3bfd779aef22e04aaffc9e5165dc57cf7395d47))

## [1.3.0](https://github.com/willdady/platypus/compare/v1.2.0...v1.3.0) (2025-12-26)


### Features

* **auth:** add better-auth ([527269d](https://github.com/willdady/platypus/commit/527269d8c3bd0c8dfefd351c8ec7ab60bcfc3a8b))
* **auth:** default admin username and password now configurable via env vars ([72c79aa](https://github.com/willdady/platypus/commit/72c79aaf04483a16eff6d77503986ac16957529b))
* **authz:** add middlewares to backend routes ([a62eca2](https://github.com/willdady/platypus/commit/a62eca254c781b2ba416fdd47d8788758353d616))
* **routing:** routes are now hierarchical ([8c9824b](https://github.com/willdady/platypus/commit/8c9824bcfca2962661c7bbf85eabcf38be076b90))
* super admins now denoted via field on user table instead of env var ([7958fb2](https://github.com/willdady/platypus/commit/7958fb2aa149b532073db1b8de0ecd5ca5c1b3a7))
* **ui:** add user settings screen ([e00ecb8](https://github.com/willdady/platypus/commit/e00ecb821d6604545fc35cda7838e6e6e798ff6d))
* **ui:** added bottom margin to settings pages ([883a22f](https://github.com/willdady/platypus/commit/883a22f81978b6206e308a7269b58450ee3e363f))
* **ui:** improved the Org switcher UI ([bc9f4a4](https://github.com/willdady/platypus/commit/bc9f4a4ba4a79936f6b157f88f9d58965476dfd3))
* **ui:** ProtectedRoute component now renders permission errors. ([289af70](https://github.com/willdady/platypus/commit/289af70b9accad674a20d5fed6796d3af52780f5))
* **ui:** updated Org settings page ([37eff32](https://github.com/willdady/platypus/commit/37eff32baceb6e2e40dc988f9a254af59c9a3802))
* **user-management:** add member management ([ce3cda2](https://github.com/willdady/platypus/commit/ce3cda2c26128ec09adb4de8e4573019d87b2ff2))
* **user-management:** org admins can now invite users to workspaces ([c9d0b4b](https://github.com/willdady/platypus/commit/c9d0b4b54234314bf35b1c9b1cd1847cb5409211))

## [1.2.0](https://github.com/willdady/platypus/compare/v1.1.0...v1.2.0) (2025-12-22)

### Features

- **backend:** add indexes to tables with foreign keys ([db6f340](https://github.com/willdady/platypus/commit/db6f3403db0502b039bfe5a2c92a1b76f156af7f))
- **ui:** add `About` option to command menu ([086a3a9](https://github.com/willdady/platypus/commit/086a3a90bf49ed29dceab6c018886c2809f69a4e))

## [1.1.0](https://github.com/willdady/platypus/compare/v1.0.1...v1.1.0) (2025-12-22)

### Features

- docker images now tagged with root `package.json` version ([ea8fa9d](https://github.com/willdady/platypus/commit/ea8fa9d28e2e87f984b8555bbab9dca3acacac95))
- **frontend:** improved URL joining ([324bc7a](https://github.com/willdady/platypus/commit/324bc7a6a9170c305f58a6c48741f9191e5d567c))
- **ui:** add About page showing current version and link to Github project ([55b9114](https://github.com/willdady/platypus/commit/55b91144eef9d604a0659e0808d6ed71c7797b6f))

### Bug Fixes

- missnamed example ENV file in frontend app ([0e6ee10](https://github.com/willdady/platypus/commit/0e6ee10bce41610f969380e81ac8038b6bb57a90))
- **ui:** forcing RootLayout to be dynamic so environment variables don't get baked in. ([44867f4](https://github.com/willdady/platypus/commit/44867f4fee12b168c1776584ac75188f5b2bd682))

## 1.0.1 (2025-12-21)

### Features

- `generate-title` endpoint now also generates up-to 5 tags ([7edc4a7](https://github.com/willdady/platypus/commit/7edc4a7e9478d18eda49dcd8f68dc29588c5ee8f))
- `title` field removed from `chatUpdateSchema` ([d37fc17](https://github.com/willdady/platypus/commit/d37fc1711dd316c083c346a7c563fae5d0b88e2b))
- added "tags" field to chat table ([e4e0dee](https://github.com/willdady/platypus/commit/e4e0dee58c3e467c6bb6a37b557259a5fcaefa61))
- added "Test Connection" button to MCP form ([432ab2f](https://github.com/willdady/platypus/commit/432ab2f6dce2fe7e85a2bd57417cb9fe967b6db9))
- added `description` field to agent table and added agents list screen ([0b1bc6f](https://github.com/willdady/platypus/commit/0b1bc6f296ea58fc112ef1dc89749591631dc817))
- added `headers` field to provider form ([f8cbea3](https://github.com/willdady/platypus/commit/f8cbea3b26cc13595f27f2cb0fd4fbbf79eb2194))
- added `modelId` field to `Agent` table ([84a7451](https://github.com/willdady/platypus/commit/84a74514c9764cedb41dfc7d761416990333af5e))
- added `modelIds` field to provider schema ([7e56999](https://github.com/willdady/platypus/commit/7e56999dce5e5e5dc1e9a75a37e49d7bd2a7ab92))
- added `taskModelId` field to provider table ([d68ee33](https://github.com/willdady/platypus/commit/d68ee33f4c5fee40d995eb5cd68a47dd33b00899))
- added 2x additional fields to agent table, schemas and ui ([fd59496](https://github.com/willdady/platypus/commit/fd594963b4aedd96e91648f1d1aa442ca5af2471))
- added 2x additional OpenAI-specific fields to the Provider table ([99adebb](https://github.com/willdady/platypus/commit/99adebb28725b5cbdf2830cd4d005448c0545bf7))
- added agent create button to AgentsList ([076790e](https://github.com/willdady/platypus/commit/076790eadfa358bb1846cf34e11ab6b8878574b7))
- added agent edit page ([f48a55e](https://github.com/willdady/platypus/commit/f48a55e23139571614371b2928a0c59f73f0e014))
- added Bedrock provider ([c05f379](https://github.com/willdady/platypus/commit/c05f379e3cd3078e1173eda32c2b47b7fc34cc11))
- added delete chat functionality ([0656896](https://github.com/willdady/platypus/commit/065689672b7e081734d2edc209c3137fa8a18628))
- added delete confirmation dialogs to provider and mcp forms ([714d8af](https://github.com/willdady/platypus/commit/714d8af43ed7b79f98304eba0f5bdd290983d2c2))
- added Docker Compose config and initial Drizzle migration files ([c31eb67](https://github.com/willdady/platypus/commit/c31eb6785a32fc1d9cf86aea9d1db4069603749a))
- added model picker to Chat component ([07eddfc](https://github.com/willdady/platypus/commit/07eddfce1e626b4ca1ab948c75a60b165223a6be))
- added new workspace list on org page ([f0735d8](https://github.com/willdady/platypus/commit/f0735d824571febdc0e95972b1c807c9df8ab901))
- added providers endpoints ([ac67d87](https://github.com/willdady/platypus/commit/ac67d87a30f2cc15f22b6b9c76b9b1cf7db7af1e))
- added Reasoning to Chat component ([f10c7f0](https://github.com/willdady/platypus/commit/f10c7f0e87cdf93f1cc87e4b50efe1b0aa5816e5))
- added tools jsonb field to Agent table ([1c66e97](https://github.com/willdady/platypus/commit/1c66e9726197356538fea26e63f8a2bfec6c2a8b))
- added workspace select to sidebar ([0dd5c7b](https://github.com/willdady/platypus/commit/0dd5c7b18d2eb07ea0d46abc0dec3480dc3ebe04))
- adding 4 fields to Agent table ([411c9c0](https://github.com/willdady/platypus/commit/411c9c05954606319b764661c7c7502eba5b0f77))
- adding AGENTS.md derived from CLAUDE.md ([16495ca](https://github.com/willdady/platypus/commit/16495ca8c737df12fb47e2203cf4e09edf98ed38))
- additional fields on chat table ([8cf8bc1](https://github.com/willdady/platypus/commit/8cf8bc1a01815ab02e0cc16a0d6e80af4fdd25fb))
- **agent-form:** added missing seed field and updated layout ([9b000db](https://github.com/willdady/platypus/commit/9b000db68fb386bda59f27297fc5233ce92f6d2e))
- all existing forms now auto-focus first text input ([11f003b](https://github.com/willdady/platypus/commit/11f003bb48b17753cc5f4a78f80a07a9dde54f24))
- backend now creates tables at startup ([6afe804](https://github.com/willdady/platypus/commit/6afe80450ae0dc24bd6899e7f82f42e0606e554b))
- backend routes now take query parameters ([b8d1240](https://github.com/willdady/platypus/commit/b8d12400096ff59a9a0fec951a50ee1c37c78aa8))
- **backend:** added `/chat/tags` endpoint ([c3dfb84](https://github.com/willdady/platypus/commit/c3dfb8496a00fbce13d0021b50a095e76f798e8b))
- **backend:** added chat list route ([b026440](https://github.com/willdady/platypus/commit/b026440dbbb120ab6b9dd6a7b674dc758fba759c))
- **backend:** added chat PUT endpoint ([f59c465](https://github.com/willdady/platypus/commit/f59c4656e933f1e6e9a0edf69fa6d9114993f96e))
- **backend:** added Dockerfile for backend app ([e3ecceb](https://github.com/willdady/platypus/commit/e3ecceb4ceec89ac9f8a3460496cef7385c31cd7))
- **backend:** added max length to generated chat title ([89edc0c](https://github.com/willdady/platypus/commit/89edc0c85fd9264a054dd599229b19c01933e8fa))
- **backend:** improved "default" Org and Workspace creation ([7227549](https://github.com/willdady/platypus/commit/7227549e2a5bbbe03ca52e86b1679e44830402fb))
- **backend:** removed validation from `generate-metadata` LLM call ([7940735](https://github.com/willdady/platypus/commit/79407351e384d1021aa6caa95495f5639b48f005))
- base url field now pre-fills when switching to OpenRouter provider ([e1767df](https://github.com/willdady/platypus/commit/e1767dfcfa03d8464d106fb33d821b7bcdf53231))
- can now "star" chats ([8aebb7e](https://github.com/willdady/platypus/commit/8aebb7e4065e24c64886e379951d5d2badcfae0a))
- can now categorise tools ([14b819f](https://github.com/willdady/platypus/commit/14b819fbf0cc6d098d84f595c273965a391f34e8))
- can now configure chat settings from chat screen ([ac07398](https://github.com/willdady/platypus/commit/ac073985acfb0303a83a94d5dbae1f147b30fabb))
- can now edit existing user messages ([7b00158](https://github.com/willdady/platypus/commit/7b00158dd31df1ecc4e5d2b5724ae0736c315bac))
- can now renamed Workspace from settings page ([a2dbde1](https://github.com/willdady/platypus/commit/a2dbde1b1869691c73c1c5cc9127771e47804b4e))
- can now select agent from chat screen ([db2efca](https://github.com/willdady/platypus/commit/db2efca24324c282d57c13a82297fa136505ef6c))
- chat component now renders sources ([aab19a9](https://github.com/willdady/platypus/commit/aab19a9c7f89943624063c10c93b63ae3d70ccb8))
- chat component now shows alert if no providers are configured ([49644ef](https://github.com/willdady/platypus/commit/49644efb37ccd181dda7d955bb7e939ecf56a4aa))
- chat list now revalidates after first chat response ([368ae7d](https://github.com/willdady/platypus/commit/368ae7d4378331340ce0cd9917bd66287144061e))
- chat now uses models from providers ([b10f688](https://github.com/willdady/platypus/commit/b10f6881826a646919d2beb122a8414ab5576f52))
- chat UI now supports attachments ([64de7e0](https://github.com/willdady/platypus/commit/64de7e0b8d2b1d52654f886c0fbd24ff3d57a5a2))
- **chat-ui:** added regenerate action to last assistant message ([e5823d8](https://github.com/willdady/platypus/commit/e5823d80760a7e6df5b466ac9733f160ec3a5b45))
- chats are now filtered and sorted by `createdAt` ([1971d4f](https://github.com/willdady/platypus/commit/1971d4fcf6e86d693670ee1d27e373c27f51c41a))
- chats now group in sidebar ([09c8bf4](https://github.com/willdady/platypus/commit/09c8bf404d79201093e928b31becd6df157b0e7e))
- chats now persist to the database ([a1729a6](https://github.com/willdady/platypus/commit/a1729a6e5cb0fa5ec4b7939358f6f8e42028451b))
- deleted 2x unneeded provider fields ([81241cc](https://github.com/willdady/platypus/commit/81241ccb9eba59850f23d77a41e3976220d0c53d))
- deleted the `agent_tool` m2m table as it's not needed ([fcbfc53](https://github.com/willdady/platypus/commit/fcbfc53483e1075f139151b53f0c868641ed22c6))
- fixed position settings menu on workspace settings layout ([e29af5b](https://github.com/willdady/platypus/commit/e29af5ba6fe5267a49bcd89888001814ef8af4d7))
- frontend now reads backend URL from env ([6a7512b](https://github.com/willdady/platypus/commit/6a7512b882dbad91fc47a3fc7dce2a3b9c9b5ecf))
- **frontend:** added docker build scripts ([51e81bd](https://github.com/willdady/platypus/commit/51e81bdbd0f189c5e39b689cd76cf82fd71a6715))
- **frontend:** adding pointer state to buttons ([dc81f5e](https://github.com/willdady/platypus/commit/dc81f5e21f8ba10d636364fa806ecbe45476ab8a))
- **frontend:** backend url now set via context on root layout ([aebe4cc](https://github.com/willdady/platypus/commit/aebe4ccb37f5786ef3a359682801b9f859c10c42))
- **frontend:** chat screen now has responsive width ([f97feb1](https://github.com/willdady/platypus/commit/f97feb1723498e462af99c10535d3556c19a62c7))
- **frontend:** improved style on workspace picker page ([730d69b](https://github.com/willdady/platypus/commit/730d69b2c034be6493b088cf0d7acc2866cd08cd))
- **frontend:** moved chat to it's own component ([985d124](https://github.com/willdady/platypus/commit/985d124b97eea77cc110eb529e5d45e0ce8b5c20))
- **frontend:** stubbed initial pages ([49e1090](https://github.com/willdady/platypus/commit/49e1090a4c664ba2918b1d7810bb494b4f90a89e))
- **frontend:** stubbed MCP page ([b2a319c](https://github.com/willdady/platypus/commit/b2a319c6923d95c44bd781681947f920510d5cc4))
- implemented mcp routes and UI ([46bf4d8](https://github.com/willdady/platypus/commit/46bf4d8a01632ee9710d45373ba093d0e433e91e))
- implemented title generation endpoint ([3128491](https://github.com/willdady/platypus/commit/3128491d245e921cc5a995b5ce220270326f7603))
- implementing tools list endpoint ([1dfde35](https://github.com/willdady/platypus/commit/1dfde350984e74f5e135410cce77ba8edcec9758))
- improved chat rename error handling ([3ccbb6d](https://github.com/willdady/platypus/commit/3ccbb6ded6216c468e6f55430dfd6ba04169af78))
- improved prompt input styling ([3bfc913](https://github.com/willdady/platypus/commit/3bfc9138b7ed481885cdc3501cec90f2e0a66a2f))
- list item margins ([fd4e375](https://github.com/willdady/platypus/commit/fd4e3757240a41e29515b922b879510b03944604))
- MCP servers can now be enabled on agents ([a243122](https://github.com/willdady/platypus/commit/a243122001856e216518a2f4ad44def445adce07))
- more consistent Alert styling ([1a6b71c](https://github.com/willdady/platypus/commit/1a6b71c9e735057b378ce7ddd16fe5bfe7fe2463))
- moved fetches to server components ([c8161a5](https://github.com/willdady/platypus/commit/c8161a587440cd9f9aa829542040519771e25f88))
- moved provider headers field inside collapsible component ([1bb8601](https://github.com/willdady/platypus/commit/1bb8601c5b6281a5ad8648d5ffea307c6717341e))
- navigating to `/{orgId}/workspace` now redirects to `/{orgId}` ([2dd6d78](https://github.com/willdady/platypus/commit/2dd6d7802d21e40648b37719e21787cb91604308))
- pinning Postgres to v17 due to issue with Drizzle on Postgres v18 ([3ff9603](https://github.com/willdady/platypus/commit/3ff960325501efd01369592ad142ed6f67e37957))
- provider and mcp list components now show alert when none are configured ([3237c89](https://github.com/willdady/platypus/commit/3237c898002b788bb7627a633abb4746bfd5a031))
- provider and model ids now persist to chat table ([bd03bf5](https://github.com/willdady/platypus/commit/bd03bf5593414aaf4d886647157bb2cc0daff235))
- **provider:** added `extraBody` field to provider table for use with OpenRouter ([c61c326](https://github.com/willdady/platypus/commit/c61c326dc0a31f07839463de0d0349bc52198af4))
- **provider:** added Google provider ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- quick chat endpoint now uses the model from the request ([83fc187](https://github.com/willdady/platypus/commit/83fc187797a10fbe923c9e3077214ca2dfa5210f))
- reduced the max width of the chat UI ([2e99392](https://github.com/willdady/platypus/commit/2e993924fc880b60cd0a756f18e6dc9d2fa837b5))
- removed `shadcn-io` ai components ([81d9a95](https://github.com/willdady/platypus/commit/81d9a95d454b73109d21501dd641632edc16af15))
- removed models routes and updated AgentForm to use providers ([b180a03](https://github.com/willdady/platypus/commit/b180a03712f3dd85de7fd93651cca255b662587c))
- removing Tool table ([ef4093f](https://github.com/willdady/platypus/commit/ef4093ff34796e664d568e6ed5d1df96244eaf67))
- render errors returned from `useChat` ([d259221](https://github.com/willdady/platypus/commit/d259221232504926a4ef8024725d2d40929ed908))
- **search:** added search toggle ([cd452fe](https://github.com/willdady/platypus/commit/cd452fe57b97ecc7198bfafe32c349cc40964fcb))
- sort model ids before writing to provider table ([7a149bf](https://github.com/willdady/platypus/commit/7a149bf099a82908510858a10a63a25688a61675))
- starting a chat from the agent list now works as expected ([72fc86c](https://github.com/willdady/platypus/commit/72fc86c2f75c01843222cb38553b5dcd900b5c78))
- stubbed Agent form ([3b86cee](https://github.com/willdady/platypus/commit/3b86cee37c26524258a548a65600c7e4fe897108))
- stubbed providers form ([ab8b4d9](https://github.com/willdady/platypus/commit/ab8b4d98650260a8823afab7a460f0d42c00b4c5))
- style and formatting updates ([b674d2d](https://github.com/willdady/platypus/commit/b674d2d4079ae61f4c4e53beb0863a734e6002f7))
- style updates ([116b232](https://github.com/willdady/platypus/commit/116b232a88b2b89eb9a0f7f4bc6667b586120bf6))
- tool calls now render in chat ([c92fcd3](https://github.com/willdady/platypus/commit/c92fcd32f0dd7cf3268bd8a7181fc9bc5a9d0110))
- tools are now defined as sets, not individual tools ([973fdaf](https://github.com/willdady/platypus/commit/973fdaf2e26c19e9a51a53ede426ba294ba94a57))
- **ui:** "advanced" fields on chat settings dialog are now collapsed by default ([343c2e4](https://github.com/willdady/platypus/commit/343c2e45540c83a059c43d5db2586a40b8dff53e))
- **ui:** accordion on app home page now open by default when there is only 1 Org ([6255283](https://github.com/willdady/platypus/commit/6255283ea367f70211132b749950fa707ea79a82))
- **ui:** add accordion layout to app home page ([45684d0](https://github.com/willdady/platypus/commit/45684d0978e817788c338474ed46de254fb41993))
- **ui:** added agent info dialog to Chat component ([2fa607f](https://github.com/willdady/platypus/commit/2fa607fdef8e7d279c044931d5edb1d6580b905c))
- **ui:** added confirmation dialog for deleting workspace ([e4d10cb](https://github.com/willdady/platypus/commit/e4d10cbc00344d26ad9efc7445bd062115e520c4))
- **ui:** added copy-to-clipboard buttons to workspace settings page ([aec9a1e](https://github.com/willdady/platypus/commit/aec9a1e9f10de91fffa76da99f7899c114dfe786))
- **ui:** added edit button to agent info dialog ([e8dd210](https://github.com/willdady/platypus/commit/e8dd210cb0b98afc495023027ca88fbe2d92884c))
- **ui:** added global command pallete ([9efb803](https://github.com/willdady/platypus/commit/9efb803e4a953c30d9899729f623e39a68629910))
- **ui:** added icons to app sidebar groups ([5287bd5](https://github.com/willdady/platypus/commit/5287bd507aa2861aa6d27567b22f68234b87ba4c))
- **ui:** added separator before footer in AppSidebar ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- **ui:** added TagCloud to workspace home page ([e72285c](https://github.com/willdady/platypus/commit/e72285cd32d1b0e69e2678fdf4b5108fd8262047))
- **ui:** added workspace home page; removed dedicated agents page ([e1be019](https://github.com/willdady/platypus/commit/e1be0195fa47bcf72532a8276d979b0da358986a))
- **ui:** AgentInfoDialog now shows provider ([9cc7e60](https://github.com/willdady/platypus/commit/9cc7e6022350e65b8ce9ecbd4f838b6722cb6a3f))
- **ui:** changed model picker component on chat page ([9e35596](https://github.com/willdady/platypus/commit/9e35596342eca8ae3328816933bbf6d39437a553))
- **ui:** chat input now vertically centred on empty chats ([0361d48](https://github.com/willdady/platypus/commit/0361d48cc12de3c057acce09f25b70c1f485e99a))
- **ui:** chat textarea now auto focuses ([aa7dd5a](https://github.com/willdady/platypus/commit/aa7dd5a46308192f5741f7e34f5396e97e689a16))
- **ui:** dedicated Back button which goes back in route history ([4336171](https://github.com/willdady/platypus/commit/4336171820d212fd9d7b77619fa3847cde8265bc))
- **ui:** implement organization management ([da941a9](https://github.com/willdady/platypus/commit/da941a93b400ef527dd350e39ea24b1388b4cc93))
- **ui:** major refactor of Chat component into sub components and hooks ([6dd983e](https://github.com/willdady/platypus/commit/6dd983e8bb87f55195eeb5a4323a0751e333fd3a))
- **ui:** message actions now use muted text colour ([f0beeaa](https://github.com/willdady/platypus/commit/f0beeaae4bc3cd2a9a1074c142f2537d0b43ba5b))
- **ui:** message text is now selected when clicking edit message button ([c08a93e](https://github.com/willdady/platypus/commit/c08a93e2ab38d5997c6048ac71ce003b8545cdd1))
- **ui:** now showing info toast when clicking copy-to-clipboard buttons ([a60e5bd](https://github.com/willdady/platypus/commit/a60e5bdd457851876c099a59c9d9efeaa4aabd0b))
- **ui:** prompt input now focuses when model selector is closed ([c72bc9a](https://github.com/willdady/platypus/commit/c72bc9a8664b289d4e756627f626625efc319b17))
- **ui:** updated app Home page ([54c3697](https://github.com/willdady/platypus/commit/54c369734218ea6af509310efeebafcaffb141df))
- **ui:** updated favicon ([a066a3c](https://github.com/willdady/platypus/commit/a066a3c959e29b19364d519cbdc9b9a518106f7d))
- update chat UI to use models from providers ([7971400](https://github.com/willdady/platypus/commit/79714003489091065ca21bcabbd46045ec071c9e))
- updated forms to show field errors and tweaked Zod validation schemas ([27cffc2](https://github.com/willdady/platypus/commit/27cffc2ec1a5872f40391bb5a3cb3628f196549c))
- updated workspace switcher UI ([345d670](https://github.com/willdady/platypus/commit/345d670597b506d38f7a58b53f64882218e15e8a))
- updates to Agent form ([e1517ad](https://github.com/willdady/platypus/commit/e1517ad29310392bc46bf81f422a2025aba265bb))
- updates to providers settings page ([8411473](https://github.com/willdady/platypus/commit/8411473c8bd7e5f8be346afaa098cd7215f823a6))
- updates to workspace settings screen ([b7861a6](https://github.com/willdady/platypus/commit/b7861a6c21d14e1aae51d433ab2328015b54bfa9))
- using official vercel ai-elements ([0dc183b](https://github.com/willdady/platypus/commit/0dc183bb6463d86776f97d45a558b534d4617cf3))

### Bug Fixes

- adding `modelId` field to Agent zod schemas ([66429b8](https://github.com/willdady/platypus/commit/66429b8e0e25298505a3f7edec9d03572706ee0e))
- **app-sidebar:** long chat titles now truncate ([150a94b](https://github.com/willdady/platypus/commit/150a94bf73b8219e85802bda3dc5a01b66853927))
- **backend:** compose file incorrectly calling `/tools` endpoint with missing required parameter. ([d165071](https://github.com/willdady/platypus/commit/d16507151c79056e8fbb7374b2663234feaed676))
- **backend:** missing chat message id generation required for chat persistance ([e7d0831](https://github.com/willdady/platypus/commit/e7d08312beabe84cacc466282be995479487a34c))
- broken model input on AgentForm ([0cc43d3](https://github.com/willdady/platypus/commit/0cc43d3f950f9445ab1c8dc0b6f18b948abcae61))
- chat page responsiveness ([1a0fbe4](https://github.com/willdady/platypus/commit/1a0fbe4e7a7a78e1901734d9e119ca37e62a8666))
- **chat-ui:** model select now correctly renders model ids which contain ":" ([2b10241](https://github.com/willdady/platypus/commit/2b10241b99bfd81293ae877df41bf65f06856b83))
- correctly use the selected agent's provider id when generating metadata ([53d69d8](https://github.com/willdady/platypus/commit/53d69d84c464fed1608d087b9c387ad6fa6cd318))
- **css:** muted and secondary colours no longer identical ([7f0f726](https://github.com/willdady/platypus/commit/7f0f7265a44fe6d4a61b24f273b73521e3af5b07))
- **frontend:** no longer regenerate chat title uneccssarily ([fbb1da5](https://github.com/willdady/platypus/commit/fbb1da50819b8c573dbcbd213b789595ece3c1d8))
- incorrect `use*` hook ordering ([e5a08ca](https://github.com/willdady/platypus/commit/e5a08cacef2fcccbf1ed2a22e3d0fefb3fabaeac))
- message persistance now working correctly ([ab23f5f](https://github.com/willdady/platypus/commit/ab23f5f64df8538d37333e74653b05db87f45d0e))
- missing await ([5f6a4ec](https://github.com/willdady/platypus/commit/5f6a4ec6e4437f1d4297443b53d226d1031df705))
- navigating to a non-existant workspace now returns 404 ([c7d0993](https://github.com/willdady/platypus/commit/c7d0993856c9a92c648e5d55b8a2227df82d101a))
- no longer render 0 sources on chat component ([64eed0b](https://github.com/willdady/platypus/commit/64eed0b24cf78c87d3f5b1f337b715c9a45e6880))
- selecting models containing ":" now works correctly on AgentForm ([1fdeb74](https://github.com/willdady/platypus/commit/1fdeb7485a88366762a1f4db88d864deb3d59ae3))
- **ui:** AgentInfoDialog content padding ([31008ca](https://github.com/willdady/platypus/commit/31008cad8c6f888be8867675d6f5f9e12ee56aae))
- **ui:** AgentList now warns if no Providers are defined before warning about no Agents being defined ([c29371d](https://github.com/willdady/platypus/commit/c29371d633a08fdc26dd23057eeb9cfd9ef84bdb))
- **ui:** AgentsList no longer renders alert when there are 0 agents ([a44341e](https://github.com/willdady/platypus/commit/a44341e7e8f724e939f1c78899a304da6465d514))
- **ui:** broken code styling in chat UI ([dbd7e81](https://github.com/willdady/platypus/commit/dbd7e813b94d9686b27e35db6bb6632a3669ec76))
- **ui:** home page is now a client component as fetch failed at build-time ([295ff8b](https://github.com/willdady/platypus/commit/295ff8b2b659da49a2e9740d8139f0d643b98d36))
- **ui:** prevent message code blocks with long lines from breaking conversation layout ([9a5fdda](https://github.com/willdady/platypus/commit/9a5fddac5674d364bdddb94692bf3e24064f37f0))

### Miscellaneous Chores

- release 1.0.1 ([7f7c808](https://github.com/willdady/platypus/commit/7f7c808794edfd23572048d46f1d87e8245afbd4))

## 1.0.0 (2025-12-21)

### Features

- `generate-title` endpoint now also generates up-to 5 tags ([7edc4a7](https://github.com/willdady/platypus/commit/7edc4a7e9478d18eda49dcd8f68dc29588c5ee8f))
- `title` field removed from `chatUpdateSchema` ([d37fc17](https://github.com/willdady/platypus/commit/d37fc1711dd316c083c346a7c563fae5d0b88e2b))
- added "tags" field to chat table ([e4e0dee](https://github.com/willdady/platypus/commit/e4e0dee58c3e467c6bb6a37b557259a5fcaefa61))
- added "Test Connection" button to MCP form ([432ab2f](https://github.com/willdady/platypus/commit/432ab2f6dce2fe7e85a2bd57417cb9fe967b6db9))
- added `description` field to agent table and added agents list screen ([0b1bc6f](https://github.com/willdady/platypus/commit/0b1bc6f296ea58fc112ef1dc89749591631dc817))
- added `headers` field to provider form ([f8cbea3](https://github.com/willdady/platypus/commit/f8cbea3b26cc13595f27f2cb0fd4fbbf79eb2194))
- added `modelId` field to `Agent` table ([84a7451](https://github.com/willdady/platypus/commit/84a74514c9764cedb41dfc7d761416990333af5e))
- added `modelIds` field to provider schema ([7e56999](https://github.com/willdady/platypus/commit/7e56999dce5e5e5dc1e9a75a37e49d7bd2a7ab92))
- added `taskModelId` field to provider table ([d68ee33](https://github.com/willdady/platypus/commit/d68ee33f4c5fee40d995eb5cd68a47dd33b00899))
- added 2x additional fields to agent table, schemas and ui ([fd59496](https://github.com/willdady/platypus/commit/fd594963b4aedd96e91648f1d1aa442ca5af2471))
- added 2x additional OpenAI-specific fields to the Provider table ([99adebb](https://github.com/willdady/platypus/commit/99adebb28725b5cbdf2830cd4d005448c0545bf7))
- added agent create button to AgentsList ([076790e](https://github.com/willdady/platypus/commit/076790eadfa358bb1846cf34e11ab6b8878574b7))
- added agent edit page ([f48a55e](https://github.com/willdady/platypus/commit/f48a55e23139571614371b2928a0c59f73f0e014))
- added Bedrock provider ([c05f379](https://github.com/willdady/platypus/commit/c05f379e3cd3078e1173eda32c2b47b7fc34cc11))
- added delete chat functionality ([0656896](https://github.com/willdady/platypus/commit/065689672b7e081734d2edc209c3137fa8a18628))
- added delete confirmation dialogs to provider and mcp forms ([714d8af](https://github.com/willdady/platypus/commit/714d8af43ed7b79f98304eba0f5bdd290983d2c2))
- added Docker Compose config and initial Drizzle migration files ([c31eb67](https://github.com/willdady/platypus/commit/c31eb6785a32fc1d9cf86aea9d1db4069603749a))
- added model picker to Chat component ([07eddfc](https://github.com/willdady/platypus/commit/07eddfce1e626b4ca1ab948c75a60b165223a6be))
- added new workspace list on org page ([f0735d8](https://github.com/willdady/platypus/commit/f0735d824571febdc0e95972b1c807c9df8ab901))
- added providers endpoints ([ac67d87](https://github.com/willdady/platypus/commit/ac67d87a30f2cc15f22b6b9c76b9b1cf7db7af1e))
- added Reasoning to Chat component ([f10c7f0](https://github.com/willdady/platypus/commit/f10c7f0e87cdf93f1cc87e4b50efe1b0aa5816e5))
- added tools jsonb field to Agent table ([1c66e97](https://github.com/willdady/platypus/commit/1c66e9726197356538fea26e63f8a2bfec6c2a8b))
- added workspace select to sidebar ([0dd5c7b](https://github.com/willdady/platypus/commit/0dd5c7b18d2eb07ea0d46abc0dec3480dc3ebe04))
- adding 4 fields to Agent table ([411c9c0](https://github.com/willdady/platypus/commit/411c9c05954606319b764661c7c7502eba5b0f77))
- adding AGENTS.md derived from CLAUDE.md ([16495ca](https://github.com/willdady/platypus/commit/16495ca8c737df12fb47e2203cf4e09edf98ed38))
- additional fields on chat table ([8cf8bc1](https://github.com/willdady/platypus/commit/8cf8bc1a01815ab02e0cc16a0d6e80af4fdd25fb))
- **agent-form:** added missing seed field and updated layout ([9b000db](https://github.com/willdady/platypus/commit/9b000db68fb386bda59f27297fc5233ce92f6d2e))
- all existing forms now auto-focus first text input ([11f003b](https://github.com/willdady/platypus/commit/11f003bb48b17753cc5f4a78f80a07a9dde54f24))
- backend now creates tables at startup ([6afe804](https://github.com/willdady/platypus/commit/6afe80450ae0dc24bd6899e7f82f42e0606e554b))
- backend routes now take query parameters ([b8d1240](https://github.com/willdady/platypus/commit/b8d12400096ff59a9a0fec951a50ee1c37c78aa8))
- **backend:** added `/chat/tags` endpoint ([c3dfb84](https://github.com/willdady/platypus/commit/c3dfb8496a00fbce13d0021b50a095e76f798e8b))
- **backend:** added chat list route ([b026440](https://github.com/willdady/platypus/commit/b026440dbbb120ab6b9dd6a7b674dc758fba759c))
- **backend:** added chat PUT endpoint ([f59c465](https://github.com/willdady/platypus/commit/f59c4656e933f1e6e9a0edf69fa6d9114993f96e))
- **backend:** added Dockerfile for backend app ([e3ecceb](https://github.com/willdady/platypus/commit/e3ecceb4ceec89ac9f8a3460496cef7385c31cd7))
- **backend:** added max length to generated chat title ([89edc0c](https://github.com/willdady/platypus/commit/89edc0c85fd9264a054dd599229b19c01933e8fa))
- **backend:** improved "default" Org and Workspace creation ([7227549](https://github.com/willdady/platypus/commit/7227549e2a5bbbe03ca52e86b1679e44830402fb))
- **backend:** removed validation from `generate-metadata` LLM call ([7940735](https://github.com/willdady/platypus/commit/79407351e384d1021aa6caa95495f5639b48f005))
- base url field now pre-fills when switching to OpenRouter provider ([e1767df](https://github.com/willdady/platypus/commit/e1767dfcfa03d8464d106fb33d821b7bcdf53231))
- can now "star" chats ([8aebb7e](https://github.com/willdady/platypus/commit/8aebb7e4065e24c64886e379951d5d2badcfae0a))
- can now categorise tools ([14b819f](https://github.com/willdady/platypus/commit/14b819fbf0cc6d098d84f595c273965a391f34e8))
- can now configure chat settings from chat screen ([ac07398](https://github.com/willdady/platypus/commit/ac073985acfb0303a83a94d5dbae1f147b30fabb))
- can now edit existing user messages ([7b00158](https://github.com/willdady/platypus/commit/7b00158dd31df1ecc4e5d2b5724ae0736c315bac))
- can now renamed Workspace from settings page ([a2dbde1](https://github.com/willdady/platypus/commit/a2dbde1b1869691c73c1c5cc9127771e47804b4e))
- can now select agent from chat screen ([db2efca](https://github.com/willdady/platypus/commit/db2efca24324c282d57c13a82297fa136505ef6c))
- chat component now renders sources ([aab19a9](https://github.com/willdady/platypus/commit/aab19a9c7f89943624063c10c93b63ae3d70ccb8))
- chat component now shows alert if no providers are configured ([49644ef](https://github.com/willdady/platypus/commit/49644efb37ccd181dda7d955bb7e939ecf56a4aa))
- chat list now revalidates after first chat response ([368ae7d](https://github.com/willdady/platypus/commit/368ae7d4378331340ce0cd9917bd66287144061e))
- chat now uses models from providers ([b10f688](https://github.com/willdady/platypus/commit/b10f6881826a646919d2beb122a8414ab5576f52))
- chat UI now supports attachments ([64de7e0](https://github.com/willdady/platypus/commit/64de7e0b8d2b1d52654f886c0fbd24ff3d57a5a2))
- **chat-ui:** added regenerate action to last assistant message ([e5823d8](https://github.com/willdady/platypus/commit/e5823d80760a7e6df5b466ac9733f160ec3a5b45))
- chats are now filtered and sorted by `createdAt` ([1971d4f](https://github.com/willdady/platypus/commit/1971d4fcf6e86d693670ee1d27e373c27f51c41a))
- chats now group in sidebar ([09c8bf4](https://github.com/willdady/platypus/commit/09c8bf404d79201093e928b31becd6df157b0e7e))
- chats now persist to the database ([a1729a6](https://github.com/willdady/platypus/commit/a1729a6e5cb0fa5ec4b7939358f6f8e42028451b))
- deleted 2x unneeded provider fields ([81241cc](https://github.com/willdady/platypus/commit/81241ccb9eba59850f23d77a41e3976220d0c53d))
- deleted the `agent_tool` m2m table as it's not needed ([fcbfc53](https://github.com/willdady/platypus/commit/fcbfc53483e1075f139151b53f0c868641ed22c6))
- fixed position settings menu on workspace settings layout ([e29af5b](https://github.com/willdady/platypus/commit/e29af5ba6fe5267a49bcd89888001814ef8af4d7))
- frontend now reads backend URL from env ([6a7512b](https://github.com/willdady/platypus/commit/6a7512b882dbad91fc47a3fc7dce2a3b9c9b5ecf))
- **frontend:** added docker build scripts ([51e81bd](https://github.com/willdady/platypus/commit/51e81bdbd0f189c5e39b689cd76cf82fd71a6715))
- **frontend:** adding pointer state to buttons ([dc81f5e](https://github.com/willdady/platypus/commit/dc81f5e21f8ba10d636364fa806ecbe45476ab8a))
- **frontend:** backend url now set via context on root layout ([aebe4cc](https://github.com/willdady/platypus/commit/aebe4ccb37f5786ef3a359682801b9f859c10c42))
- **frontend:** chat screen now has responsive width ([f97feb1](https://github.com/willdady/platypus/commit/f97feb1723498e462af99c10535d3556c19a62c7))
- **frontend:** improved style on workspace picker page ([730d69b](https://github.com/willdady/platypus/commit/730d69b2c034be6493b088cf0d7acc2866cd08cd))
- **frontend:** moved chat to it's own component ([985d124](https://github.com/willdady/platypus/commit/985d124b97eea77cc110eb529e5d45e0ce8b5c20))
- **frontend:** stubbed initial pages ([49e1090](https://github.com/willdady/platypus/commit/49e1090a4c664ba2918b1d7810bb494b4f90a89e))
- **frontend:** stubbed MCP page ([b2a319c](https://github.com/willdady/platypus/commit/b2a319c6923d95c44bd781681947f920510d5cc4))
- implemented mcp routes and UI ([46bf4d8](https://github.com/willdady/platypus/commit/46bf4d8a01632ee9710d45373ba093d0e433e91e))
- implemented title generation endpoint ([3128491](https://github.com/willdady/platypus/commit/3128491d245e921cc5a995b5ce220270326f7603))
- implementing tools list endpoint ([1dfde35](https://github.com/willdady/platypus/commit/1dfde350984e74f5e135410cce77ba8edcec9758))
- improved chat rename error handling ([3ccbb6d](https://github.com/willdady/platypus/commit/3ccbb6ded6216c468e6f55430dfd6ba04169af78))
- improved prompt input styling ([3bfc913](https://github.com/willdady/platypus/commit/3bfc9138b7ed481885cdc3501cec90f2e0a66a2f))
- list item margins ([fd4e375](https://github.com/willdady/platypus/commit/fd4e3757240a41e29515b922b879510b03944604))
- MCP servers can now be enabled on agents ([a243122](https://github.com/willdady/platypus/commit/a243122001856e216518a2f4ad44def445adce07))
- more consistent Alert styling ([1a6b71c](https://github.com/willdady/platypus/commit/1a6b71c9e735057b378ce7ddd16fe5bfe7fe2463))
- moved fetches to server components ([c8161a5](https://github.com/willdady/platypus/commit/c8161a587440cd9f9aa829542040519771e25f88))
- moved provider headers field inside collapsible component ([1bb8601](https://github.com/willdady/platypus/commit/1bb8601c5b6281a5ad8648d5ffea307c6717341e))
- navigating to `/{orgId}/workspace` now redirects to `/{orgId}` ([2dd6d78](https://github.com/willdady/platypus/commit/2dd6d7802d21e40648b37719e21787cb91604308))
- pinning Postgres to v17 due to issue with Drizzle on Postgres v18 ([3ff9603](https://github.com/willdady/platypus/commit/3ff960325501efd01369592ad142ed6f67e37957))
- provider and mcp list components now show alert when none are configured ([3237c89](https://github.com/willdady/platypus/commit/3237c898002b788bb7627a633abb4746bfd5a031))
- provider and model ids now persist to chat table ([bd03bf5](https://github.com/willdady/platypus/commit/bd03bf5593414aaf4d886647157bb2cc0daff235))
- **provider:** added `extraBody` field to provider table for use with OpenRouter ([c61c326](https://github.com/willdady/platypus/commit/c61c326dc0a31f07839463de0d0349bc52198af4))
- **provider:** added Google provider ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- quick chat endpoint now uses the model from the request ([83fc187](https://github.com/willdady/platypus/commit/83fc187797a10fbe923c9e3077214ca2dfa5210f))
- reduced the max width of the chat UI ([2e99392](https://github.com/willdady/platypus/commit/2e993924fc880b60cd0a756f18e6dc9d2fa837b5))
- removed `shadcn-io` ai components ([81d9a95](https://github.com/willdady/platypus/commit/81d9a95d454b73109d21501dd641632edc16af15))
- removed models routes and updated AgentForm to use providers ([b180a03](https://github.com/willdady/platypus/commit/b180a03712f3dd85de7fd93651cca255b662587c))
- removing Tool table ([ef4093f](https://github.com/willdady/platypus/commit/ef4093ff34796e664d568e6ed5d1df96244eaf67))
- render errors returned from `useChat` ([d259221](https://github.com/willdady/platypus/commit/d259221232504926a4ef8024725d2d40929ed908))
- **search:** added search toggle ([cd452fe](https://github.com/willdady/platypus/commit/cd452fe57b97ecc7198bfafe32c349cc40964fcb))
- sort model ids before writing to provider table ([7a149bf](https://github.com/willdady/platypus/commit/7a149bf099a82908510858a10a63a25688a61675))
- starting a chat from the agent list now works as expected ([72fc86c](https://github.com/willdady/platypus/commit/72fc86c2f75c01843222cb38553b5dcd900b5c78))
- stubbed Agent form ([3b86cee](https://github.com/willdady/platypus/commit/3b86cee37c26524258a548a65600c7e4fe897108))
- stubbed providers form ([ab8b4d9](https://github.com/willdady/platypus/commit/ab8b4d98650260a8823afab7a460f0d42c00b4c5))
- style and formatting updates ([b674d2d](https://github.com/willdady/platypus/commit/b674d2d4079ae61f4c4e53beb0863a734e6002f7))
- style updates ([116b232](https://github.com/willdady/platypus/commit/116b232a88b2b89eb9a0f7f4bc6667b586120bf6))
- tool calls now render in chat ([c92fcd3](https://github.com/willdady/platypus/commit/c92fcd32f0dd7cf3268bd8a7181fc9bc5a9d0110))
- tools are now defined as sets, not individual tools ([973fdaf](https://github.com/willdady/platypus/commit/973fdaf2e26c19e9a51a53ede426ba294ba94a57))
- **ui:** "advanced" fields on chat settings dialog are now collapsed by default ([343c2e4](https://github.com/willdady/platypus/commit/343c2e45540c83a059c43d5db2586a40b8dff53e))
- **ui:** accordion on app home page now open by default when there is only 1 Org ([6255283](https://github.com/willdady/platypus/commit/6255283ea367f70211132b749950fa707ea79a82))
- **ui:** add accordion layout to app home page ([45684d0](https://github.com/willdady/platypus/commit/45684d0978e817788c338474ed46de254fb41993))
- **ui:** added agent info dialog to Chat component ([2fa607f](https://github.com/willdady/platypus/commit/2fa607fdef8e7d279c044931d5edb1d6580b905c))
- **ui:** added confirmation dialog for deleting workspace ([e4d10cb](https://github.com/willdady/platypus/commit/e4d10cbc00344d26ad9efc7445bd062115e520c4))
- **ui:** added copy-to-clipboard buttons to workspace settings page ([aec9a1e](https://github.com/willdady/platypus/commit/aec9a1e9f10de91fffa76da99f7899c114dfe786))
- **ui:** added edit button to agent info dialog ([e8dd210](https://github.com/willdady/platypus/commit/e8dd210cb0b98afc495023027ca88fbe2d92884c))
- **ui:** added global command pallete ([9efb803](https://github.com/willdady/platypus/commit/9efb803e4a953c30d9899729f623e39a68629910))
- **ui:** added icons to app sidebar groups ([5287bd5](https://github.com/willdady/platypus/commit/5287bd507aa2861aa6d27567b22f68234b87ba4c))
- **ui:** added separator before footer in AppSidebar ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- **ui:** added TagCloud to workspace home page ([e72285c](https://github.com/willdady/platypus/commit/e72285cd32d1b0e69e2678fdf4b5108fd8262047))
- **ui:** added workspace home page; removed dedicated agents page ([e1be019](https://github.com/willdady/platypus/commit/e1be0195fa47bcf72532a8276d979b0da358986a))
- **ui:** AgentInfoDialog now shows provider ([9cc7e60](https://github.com/willdady/platypus/commit/9cc7e6022350e65b8ce9ecbd4f838b6722cb6a3f))
- **ui:** changed model picker component on chat page ([9e35596](https://github.com/willdady/platypus/commit/9e35596342eca8ae3328816933bbf6d39437a553))
- **ui:** chat input now vertically centred on empty chats ([0361d48](https://github.com/willdady/platypus/commit/0361d48cc12de3c057acce09f25b70c1f485e99a))
- **ui:** chat textarea now auto focuses ([aa7dd5a](https://github.com/willdady/platypus/commit/aa7dd5a46308192f5741f7e34f5396e97e689a16))
- **ui:** dedicated Back button which goes back in route history ([4336171](https://github.com/willdady/platypus/commit/4336171820d212fd9d7b77619fa3847cde8265bc))
- **ui:** implement organization management ([da941a9](https://github.com/willdady/platypus/commit/da941a93b400ef527dd350e39ea24b1388b4cc93))
- **ui:** major refactor of Chat component into sub components and hooks ([6dd983e](https://github.com/willdady/platypus/commit/6dd983e8bb87f55195eeb5a4323a0751e333fd3a))
- **ui:** message actions now use muted text colour ([f0beeaa](https://github.com/willdady/platypus/commit/f0beeaae4bc3cd2a9a1074c142f2537d0b43ba5b))
- **ui:** message text is now selected when clicking edit message button ([c08a93e](https://github.com/willdady/platypus/commit/c08a93e2ab38d5997c6048ac71ce003b8545cdd1))
- **ui:** now showing info toast when clicking copy-to-clipboard buttons ([a60e5bd](https://github.com/willdady/platypus/commit/a60e5bdd457851876c099a59c9d9efeaa4aabd0b))
- **ui:** prompt input now focuses when model selector is closed ([c72bc9a](https://github.com/willdady/platypus/commit/c72bc9a8664b289d4e756627f626625efc319b17))
- **ui:** updated app Home page ([54c3697](https://github.com/willdady/platypus/commit/54c369734218ea6af509310efeebafcaffb141df))
- **ui:** updated favicon ([a066a3c](https://github.com/willdady/platypus/commit/a066a3c959e29b19364d519cbdc9b9a518106f7d))
- update chat UI to use models from providers ([7971400](https://github.com/willdady/platypus/commit/79714003489091065ca21bcabbd46045ec071c9e))
- updated forms to show field errors and tweaked Zod validation schemas ([27cffc2](https://github.com/willdady/platypus/commit/27cffc2ec1a5872f40391bb5a3cb3628f196549c))
- updated workspace switcher UI ([345d670](https://github.com/willdady/platypus/commit/345d670597b506d38f7a58b53f64882218e15e8a))
- updates to Agent form ([e1517ad](https://github.com/willdady/platypus/commit/e1517ad29310392bc46bf81f422a2025aba265bb))
- updates to providers settings page ([8411473](https://github.com/willdady/platypus/commit/8411473c8bd7e5f8be346afaa098cd7215f823a6))
- updates to workspace settings screen ([b7861a6](https://github.com/willdady/platypus/commit/b7861a6c21d14e1aae51d433ab2328015b54bfa9))
- using official vercel ai-elements ([0dc183b](https://github.com/willdady/platypus/commit/0dc183bb6463d86776f97d45a558b534d4617cf3))

### Bug Fixes

- adding `modelId` field to Agent zod schemas ([66429b8](https://github.com/willdady/platypus/commit/66429b8e0e25298505a3f7edec9d03572706ee0e))
- **app-sidebar:** long chat titles now truncate ([150a94b](https://github.com/willdady/platypus/commit/150a94bf73b8219e85802bda3dc5a01b66853927))
- **backend:** compose file incorrectly calling `/tools` endpoint with missing required parameter. ([d165071](https://github.com/willdady/platypus/commit/d16507151c79056e8fbb7374b2663234feaed676))
- **backend:** missing chat message id generation required for chat persistance ([e7d0831](https://github.com/willdady/platypus/commit/e7d08312beabe84cacc466282be995479487a34c))
- broken model input on AgentForm ([0cc43d3](https://github.com/willdady/platypus/commit/0cc43d3f950f9445ab1c8dc0b6f18b948abcae61))
- chat page responsiveness ([1a0fbe4](https://github.com/willdady/platypus/commit/1a0fbe4e7a7a78e1901734d9e119ca37e62a8666))
- **chat-ui:** model select now correctly renders model ids which contain ":" ([2b10241](https://github.com/willdady/platypus/commit/2b10241b99bfd81293ae877df41bf65f06856b83))
- correctly use the selected agent's provider id when generating metadata ([53d69d8](https://github.com/willdady/platypus/commit/53d69d84c464fed1608d087b9c387ad6fa6cd318))
- **css:** muted and secondary colours no longer identical ([7f0f726](https://github.com/willdady/platypus/commit/7f0f7265a44fe6d4a61b24f273b73521e3af5b07))
- **frontend:** no longer regenerate chat title uneccssarily ([fbb1da5](https://github.com/willdady/platypus/commit/fbb1da50819b8c573dbcbd213b789595ece3c1d8))
- incorrect `use*` hook ordering ([e5a08ca](https://github.com/willdady/platypus/commit/e5a08cacef2fcccbf1ed2a22e3d0fefb3fabaeac))
- message persistance now working correctly ([ab23f5f](https://github.com/willdady/platypus/commit/ab23f5f64df8538d37333e74653b05db87f45d0e))
- missing await ([5f6a4ec](https://github.com/willdady/platypus/commit/5f6a4ec6e4437f1d4297443b53d226d1031df705))
- navigating to a non-existant workspace now returns 404 ([c7d0993](https://github.com/willdady/platypus/commit/c7d0993856c9a92c648e5d55b8a2227df82d101a))
- no longer render 0 sources on chat component ([64eed0b](https://github.com/willdady/platypus/commit/64eed0b24cf78c87d3f5b1f337b715c9a45e6880))
- selecting models containing ":" now works correctly on AgentForm ([1fdeb74](https://github.com/willdady/platypus/commit/1fdeb7485a88366762a1f4db88d864deb3d59ae3))
- **ui:** AgentInfoDialog content padding ([31008ca](https://github.com/willdady/platypus/commit/31008cad8c6f888be8867675d6f5f9e12ee56aae))
- **ui:** AgentList now warns if no Providers are defined before warning about no Agents being defined ([c29371d](https://github.com/willdady/platypus/commit/c29371d633a08fdc26dd23057eeb9cfd9ef84bdb))
- **ui:** AgentsList no longer renders alert when there are 0 agents ([a44341e](https://github.com/willdady/platypus/commit/a44341e7e8f724e939f1c78899a304da6465d514))
- **ui:** broken code styling in chat UI ([dbd7e81](https://github.com/willdady/platypus/commit/dbd7e813b94d9686b27e35db6bb6632a3669ec76))
- **ui:** home page is now a client component as fetch failed at build-time ([295ff8b](https://github.com/willdady/platypus/commit/295ff8b2b659da49a2e9740d8139f0d643b98d36))
- **ui:** prevent message code blocks with long lines from breaking conversation layout ([9a5fdda](https://github.com/willdady/platypus/commit/9a5fddac5674d364bdddb94692bf3e24064f37f0))

## 1.0.0 (2025-12-21)

### Features

- `generate-title` endpoint now also generates up-to 5 tags ([7edc4a7](https://github.com/willdady/platypus/commit/7edc4a7e9478d18eda49dcd8f68dc29588c5ee8f))
- `title` field removed from `chatUpdateSchema` ([d37fc17](https://github.com/willdady/platypus/commit/d37fc1711dd316c083c346a7c563fae5d0b88e2b))
- added "tags" field to chat table ([e4e0dee](https://github.com/willdady/platypus/commit/e4e0dee58c3e467c6bb6a37b557259a5fcaefa61))
- added "Test Connection" button to MCP form ([432ab2f](https://github.com/willdady/platypus/commit/432ab2f6dce2fe7e85a2bd57417cb9fe967b6db9))
- added `description` field to agent table and added agents list screen ([0b1bc6f](https://github.com/willdady/platypus/commit/0b1bc6f296ea58fc112ef1dc89749591631dc817))
- added `headers` field to provider form ([f8cbea3](https://github.com/willdady/platypus/commit/f8cbea3b26cc13595f27f2cb0fd4fbbf79eb2194))
- added `modelId` field to `Agent` table ([84a7451](https://github.com/willdady/platypus/commit/84a74514c9764cedb41dfc7d761416990333af5e))
- added `modelIds` field to provider schema ([7e56999](https://github.com/willdady/platypus/commit/7e56999dce5e5e5dc1e9a75a37e49d7bd2a7ab92))
- added `taskModelId` field to provider table ([d68ee33](https://github.com/willdady/platypus/commit/d68ee33f4c5fee40d995eb5cd68a47dd33b00899))
- added 2x additional fields to agent table, schemas and ui ([fd59496](https://github.com/willdady/platypus/commit/fd594963b4aedd96e91648f1d1aa442ca5af2471))
- added 2x additional OpenAI-specific fields to the Provider table ([99adebb](https://github.com/willdady/platypus/commit/99adebb28725b5cbdf2830cd4d005448c0545bf7))
- added agent create button to AgentsList ([076790e](https://github.com/willdady/platypus/commit/076790eadfa358bb1846cf34e11ab6b8878574b7))
- added agent edit page ([f48a55e](https://github.com/willdady/platypus/commit/f48a55e23139571614371b2928a0c59f73f0e014))
- added Bedrock provider ([c05f379](https://github.com/willdady/platypus/commit/c05f379e3cd3078e1173eda32c2b47b7fc34cc11))
- added delete chat functionality ([0656896](https://github.com/willdady/platypus/commit/065689672b7e081734d2edc209c3137fa8a18628))
- added delete confirmation dialogs to provider and mcp forms ([714d8af](https://github.com/willdady/platypus/commit/714d8af43ed7b79f98304eba0f5bdd290983d2c2))
- added Docker Compose config and initial Drizzle migration files ([c31eb67](https://github.com/willdady/platypus/commit/c31eb6785a32fc1d9cf86aea9d1db4069603749a))
- added model picker to Chat component ([07eddfc](https://github.com/willdady/platypus/commit/07eddfce1e626b4ca1ab948c75a60b165223a6be))
- added new workspace list on org page ([f0735d8](https://github.com/willdady/platypus/commit/f0735d824571febdc0e95972b1c807c9df8ab901))
- added providers endpoints ([ac67d87](https://github.com/willdady/platypus/commit/ac67d87a30f2cc15f22b6b9c76b9b1cf7db7af1e))
- added Reasoning to Chat component ([f10c7f0](https://github.com/willdady/platypus/commit/f10c7f0e87cdf93f1cc87e4b50efe1b0aa5816e5))
- added tools jsonb field to Agent table ([1c66e97](https://github.com/willdady/platypus/commit/1c66e9726197356538fea26e63f8a2bfec6c2a8b))
- added workspace select to sidebar ([0dd5c7b](https://github.com/willdady/platypus/commit/0dd5c7b18d2eb07ea0d46abc0dec3480dc3ebe04))
- adding 4 fields to Agent table ([411c9c0](https://github.com/willdady/platypus/commit/411c9c05954606319b764661c7c7502eba5b0f77))
- adding AGENTS.md derived from CLAUDE.md ([16495ca](https://github.com/willdady/platypus/commit/16495ca8c737df12fb47e2203cf4e09edf98ed38))
- additional fields on chat table ([8cf8bc1](https://github.com/willdady/platypus/commit/8cf8bc1a01815ab02e0cc16a0d6e80af4fdd25fb))
- **agent-form:** added missing seed field and updated layout ([9b000db](https://github.com/willdady/platypus/commit/9b000db68fb386bda59f27297fc5233ce92f6d2e))
- all existing forms now auto-focus first text input ([11f003b](https://github.com/willdady/platypus/commit/11f003bb48b17753cc5f4a78f80a07a9dde54f24))
- backend now creates tables at startup ([6afe804](https://github.com/willdady/platypus/commit/6afe80450ae0dc24bd6899e7f82f42e0606e554b))
- backend routes now take query parameters ([b8d1240](https://github.com/willdady/platypus/commit/b8d12400096ff59a9a0fec951a50ee1c37c78aa8))
- **backend:** added `/chat/tags` endpoint ([c3dfb84](https://github.com/willdady/platypus/commit/c3dfb8496a00fbce13d0021b50a095e76f798e8b))
- **backend:** added chat list route ([b026440](https://github.com/willdady/platypus/commit/b026440dbbb120ab6b9dd6a7b674dc758fba759c))
- **backend:** added chat PUT endpoint ([f59c465](https://github.com/willdady/platypus/commit/f59c4656e933f1e6e9a0edf69fa6d9114993f96e))
- **backend:** added Dockerfile for backend app ([e3ecceb](https://github.com/willdady/platypus/commit/e3ecceb4ceec89ac9f8a3460496cef7385c31cd7))
- **backend:** added max length to generated chat title ([89edc0c](https://github.com/willdady/platypus/commit/89edc0c85fd9264a054dd599229b19c01933e8fa))
- **backend:** improved "default" Org and Workspace creation ([7227549](https://github.com/willdady/platypus/commit/7227549e2a5bbbe03ca52e86b1679e44830402fb))
- **backend:** removed validation from `generate-metadata` LLM call ([7940735](https://github.com/willdady/platypus/commit/79407351e384d1021aa6caa95495f5639b48f005))
- base url field now pre-fills when switching to OpenRouter provider ([e1767df](https://github.com/willdady/platypus/commit/e1767dfcfa03d8464d106fb33d821b7bcdf53231))
- can now "star" chats ([8aebb7e](https://github.com/willdady/platypus/commit/8aebb7e4065e24c64886e379951d5d2badcfae0a))
- can now categorise tools ([14b819f](https://github.com/willdady/platypus/commit/14b819fbf0cc6d098d84f595c273965a391f34e8))
- can now configure chat settings from chat screen ([ac07398](https://github.com/willdady/platypus/commit/ac073985acfb0303a83a94d5dbae1f147b30fabb))
- can now edit existing user messages ([7b00158](https://github.com/willdady/platypus/commit/7b00158dd31df1ecc4e5d2b5724ae0736c315bac))
- can now renamed Workspace from settings page ([a2dbde1](https://github.com/willdady/platypus/commit/a2dbde1b1869691c73c1c5cc9127771e47804b4e))
- can now select agent from chat screen ([db2efca](https://github.com/willdady/platypus/commit/db2efca24324c282d57c13a82297fa136505ef6c))
- chat component now renders sources ([aab19a9](https://github.com/willdady/platypus/commit/aab19a9c7f89943624063c10c93b63ae3d70ccb8))
- chat component now shows alert if no providers are configured ([49644ef](https://github.com/willdady/platypus/commit/49644efb37ccd181dda7d955bb7e939ecf56a4aa))
- chat list now revalidates after first chat response ([368ae7d](https://github.com/willdady/platypus/commit/368ae7d4378331340ce0cd9917bd66287144061e))
- chat now uses models from providers ([b10f688](https://github.com/willdady/platypus/commit/b10f6881826a646919d2beb122a8414ab5576f52))
- chat UI now supports attachments ([64de7e0](https://github.com/willdady/platypus/commit/64de7e0b8d2b1d52654f886c0fbd24ff3d57a5a2))
- **chat-ui:** added regenerate action to last assistant message ([e5823d8](https://github.com/willdady/platypus/commit/e5823d80760a7e6df5b466ac9733f160ec3a5b45))
- chats are now filtered and sorted by `createdAt` ([1971d4f](https://github.com/willdady/platypus/commit/1971d4fcf6e86d693670ee1d27e373c27f51c41a))
- chats now group in sidebar ([09c8bf4](https://github.com/willdady/platypus/commit/09c8bf404d79201093e928b31becd6df157b0e7e))
- chats now persist to the database ([a1729a6](https://github.com/willdady/platypus/commit/a1729a6e5cb0fa5ec4b7939358f6f8e42028451b))
- deleted 2x unneeded provider fields ([81241cc](https://github.com/willdady/platypus/commit/81241ccb9eba59850f23d77a41e3976220d0c53d))
- deleted the `agent_tool` m2m table as it's not needed ([fcbfc53](https://github.com/willdady/platypus/commit/fcbfc53483e1075f139151b53f0c868641ed22c6))
- fixed position settings menu on workspace settings layout ([e29af5b](https://github.com/willdady/platypus/commit/e29af5ba6fe5267a49bcd89888001814ef8af4d7))
- frontend now reads backend URL from env ([6a7512b](https://github.com/willdady/platypus/commit/6a7512b882dbad91fc47a3fc7dce2a3b9c9b5ecf))
- **frontend:** added docker build scripts ([51e81bd](https://github.com/willdady/platypus/commit/51e81bdbd0f189c5e39b689cd76cf82fd71a6715))
- **frontend:** adding pointer state to buttons ([dc81f5e](https://github.com/willdady/platypus/commit/dc81f5e21f8ba10d636364fa806ecbe45476ab8a))
- **frontend:** backend url now set via context on root layout ([aebe4cc](https://github.com/willdady/platypus/commit/aebe4ccb37f5786ef3a359682801b9f859c10c42))
- **frontend:** chat screen now has responsive width ([f97feb1](https://github.com/willdady/platypus/commit/f97feb1723498e462af99c10535d3556c19a62c7))
- **frontend:** improved style on workspace picker page ([730d69b](https://github.com/willdady/platypus/commit/730d69b2c034be6493b088cf0d7acc2866cd08cd))
- **frontend:** moved chat to it's own component ([985d124](https://github.com/willdady/platypus/commit/985d124b97eea77cc110eb529e5d45e0ce8b5c20))
- **frontend:** stubbed initial pages ([49e1090](https://github.com/willdady/platypus/commit/49e1090a4c664ba2918b1d7810bb494b4f90a89e))
- **frontend:** stubbed MCP page ([b2a319c](https://github.com/willdady/platypus/commit/b2a319c6923d95c44bd781681947f920510d5cc4))
- implemented mcp routes and UI ([46bf4d8](https://github.com/willdady/platypus/commit/46bf4d8a01632ee9710d45373ba093d0e433e91e))
- implemented title generation endpoint ([3128491](https://github.com/willdady/platypus/commit/3128491d245e921cc5a995b5ce220270326f7603))
- implementing tools list endpoint ([1dfde35](https://github.com/willdady/platypus/commit/1dfde350984e74f5e135410cce77ba8edcec9758))
- improved chat rename error handling ([3ccbb6d](https://github.com/willdady/platypus/commit/3ccbb6ded6216c468e6f55430dfd6ba04169af78))
- improved prompt input styling ([3bfc913](https://github.com/willdady/platypus/commit/3bfc9138b7ed481885cdc3501cec90f2e0a66a2f))
- list item margins ([fd4e375](https://github.com/willdady/platypus/commit/fd4e3757240a41e29515b922b879510b03944604))
- MCP servers can now be enabled on agents ([a243122](https://github.com/willdady/platypus/commit/a243122001856e216518a2f4ad44def445adce07))
- more consistent Alert styling ([1a6b71c](https://github.com/willdady/platypus/commit/1a6b71c9e735057b378ce7ddd16fe5bfe7fe2463))
- moved fetches to server components ([c8161a5](https://github.com/willdady/platypus/commit/c8161a587440cd9f9aa829542040519771e25f88))
- moved provider headers field inside collapsible component ([1bb8601](https://github.com/willdady/platypus/commit/1bb8601c5b6281a5ad8648d5ffea307c6717341e))
- navigating to `/{orgId}/workspace` now redirects to `/{orgId}` ([2dd6d78](https://github.com/willdady/platypus/commit/2dd6d7802d21e40648b37719e21787cb91604308))
- pinning Postgres to v17 due to issue with Drizzle on Postgres v18 ([3ff9603](https://github.com/willdady/platypus/commit/3ff960325501efd01369592ad142ed6f67e37957))
- provider and mcp list components now show alert when none are configured ([3237c89](https://github.com/willdady/platypus/commit/3237c898002b788bb7627a633abb4746bfd5a031))
- provider and model ids now persist to chat table ([bd03bf5](https://github.com/willdady/platypus/commit/bd03bf5593414aaf4d886647157bb2cc0daff235))
- **provider:** added `extraBody` field to provider table for use with OpenRouter ([c61c326](https://github.com/willdady/platypus/commit/c61c326dc0a31f07839463de0d0349bc52198af4))
- **provider:** added Google provider ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- quick chat endpoint now uses the model from the request ([83fc187](https://github.com/willdady/platypus/commit/83fc187797a10fbe923c9e3077214ca2dfa5210f))
- reduced the max width of the chat UI ([2e99392](https://github.com/willdady/platypus/commit/2e993924fc880b60cd0a756f18e6dc9d2fa837b5))
- removed `shadcn-io` ai components ([81d9a95](https://github.com/willdady/platypus/commit/81d9a95d454b73109d21501dd641632edc16af15))
- removed models routes and updated AgentForm to use providers ([b180a03](https://github.com/willdady/platypus/commit/b180a03712f3dd85de7fd93651cca255b662587c))
- removing Tool table ([ef4093f](https://github.com/willdady/platypus/commit/ef4093ff34796e664d568e6ed5d1df96244eaf67))
- render errors returned from `useChat` ([d259221](https://github.com/willdady/platypus/commit/d259221232504926a4ef8024725d2d40929ed908))
- **search:** added search toggle ([cd452fe](https://github.com/willdady/platypus/commit/cd452fe57b97ecc7198bfafe32c349cc40964fcb))
- sort model ids before writing to provider table ([7a149bf](https://github.com/willdady/platypus/commit/7a149bf099a82908510858a10a63a25688a61675))
- starting a chat from the agent list now works as expected ([72fc86c](https://github.com/willdady/platypus/commit/72fc86c2f75c01843222cb38553b5dcd900b5c78))
- stubbed Agent form ([3b86cee](https://github.com/willdady/platypus/commit/3b86cee37c26524258a548a65600c7e4fe897108))
- stubbed providers form ([ab8b4d9](https://github.com/willdady/platypus/commit/ab8b4d98650260a8823afab7a460f0d42c00b4c5))
- style and formatting updates ([b674d2d](https://github.com/willdady/platypus/commit/b674d2d4079ae61f4c4e53beb0863a734e6002f7))
- style updates ([116b232](https://github.com/willdady/platypus/commit/116b232a88b2b89eb9a0f7f4bc6667b586120bf6))
- tool calls now render in chat ([c92fcd3](https://github.com/willdady/platypus/commit/c92fcd32f0dd7cf3268bd8a7181fc9bc5a9d0110))
- tools are now defined as sets, not individual tools ([973fdaf](https://github.com/willdady/platypus/commit/973fdaf2e26c19e9a51a53ede426ba294ba94a57))
- **ui:** "advanced" fields on chat settings dialog are now collapsed by default ([343c2e4](https://github.com/willdady/platypus/commit/343c2e45540c83a059c43d5db2586a40b8dff53e))
- **ui:** accordion on app home page now open by default when there is only 1 Org ([6255283](https://github.com/willdady/platypus/commit/6255283ea367f70211132b749950fa707ea79a82))
- **ui:** add accordion layout to app home page ([45684d0](https://github.com/willdady/platypus/commit/45684d0978e817788c338474ed46de254fb41993))
- **ui:** added agent info dialog to Chat component ([2fa607f](https://github.com/willdady/platypus/commit/2fa607fdef8e7d279c044931d5edb1d6580b905c))
- **ui:** added confirmation dialog for deleting workspace ([e4d10cb](https://github.com/willdady/platypus/commit/e4d10cbc00344d26ad9efc7445bd062115e520c4))
- **ui:** added copy-to-clipboard buttons to workspace settings page ([aec9a1e](https://github.com/willdady/platypus/commit/aec9a1e9f10de91fffa76da99f7899c114dfe786))
- **ui:** added edit button to agent info dialog ([e8dd210](https://github.com/willdady/platypus/commit/e8dd210cb0b98afc495023027ca88fbe2d92884c))
- **ui:** added global command pallete ([9efb803](https://github.com/willdady/platypus/commit/9efb803e4a953c30d9899729f623e39a68629910))
- **ui:** added icons to app sidebar groups ([5287bd5](https://github.com/willdady/platypus/commit/5287bd507aa2861aa6d27567b22f68234b87ba4c))
- **ui:** added separator before footer in AppSidebar ([6546cc5](https://github.com/willdady/platypus/commit/6546cc5d8438e8e9193d0664bdda47ccd5b36f1e))
- **ui:** added TagCloud to workspace home page ([e72285c](https://github.com/willdady/platypus/commit/e72285cd32d1b0e69e2678fdf4b5108fd8262047))
- **ui:** added workspace home page; removed dedicated agents page ([e1be019](https://github.com/willdady/platypus/commit/e1be0195fa47bcf72532a8276d979b0da358986a))
- **ui:** AgentInfoDialog now shows provider ([9cc7e60](https://github.com/willdady/platypus/commit/9cc7e6022350e65b8ce9ecbd4f838b6722cb6a3f))
- **ui:** changed model picker component on chat page ([9e35596](https://github.com/willdady/platypus/commit/9e35596342eca8ae3328816933bbf6d39437a553))
- **ui:** chat input now vertically centred on empty chats ([0361d48](https://github.com/willdady/platypus/commit/0361d48cc12de3c057acce09f25b70c1f485e99a))
- **ui:** chat textarea now auto focuses ([aa7dd5a](https://github.com/willdady/platypus/commit/aa7dd5a46308192f5741f7e34f5396e97e689a16))
- **ui:** dedicated Back button which goes back in route history ([4336171](https://github.com/willdady/platypus/commit/4336171820d212fd9d7b77619fa3847cde8265bc))
- **ui:** implement organization management ([da941a9](https://github.com/willdady/platypus/commit/da941a93b400ef527dd350e39ea24b1388b4cc93))
- **ui:** major refactor of Chat component into sub components and hooks ([6dd983e](https://github.com/willdady/platypus/commit/6dd983e8bb87f55195eeb5a4323a0751e333fd3a))
- **ui:** message actions now use muted text colour ([f0beeaa](https://github.com/willdady/platypus/commit/f0beeaae4bc3cd2a9a1074c142f2537d0b43ba5b))
- **ui:** message text is now selected when clicking edit message button ([c08a93e](https://github.com/willdady/platypus/commit/c08a93e2ab38d5997c6048ac71ce003b8545cdd1))
- **ui:** now showing info toast when clicking copy-to-clipboard buttons ([a60e5bd](https://github.com/willdady/platypus/commit/a60e5bdd457851876c099a59c9d9efeaa4aabd0b))
- **ui:** prompt input now focuses when model selector is closed ([c72bc9a](https://github.com/willdady/platypus/commit/c72bc9a8664b289d4e756627f626625efc319b17))
- **ui:** updated app Home page ([54c3697](https://github.com/willdady/platypus/commit/54c369734218ea6af509310efeebafcaffb141df))
- **ui:** updated favicon ([a066a3c](https://github.com/willdady/platypus/commit/a066a3c959e29b19364d519cbdc9b9a518106f7d))
- update chat UI to use models from providers ([7971400](https://github.com/willdady/platypus/commit/79714003489091065ca21bcabbd46045ec071c9e))
- updated forms to show field errors and tweaked Zod validation schemas ([27cffc2](https://github.com/willdady/platypus/commit/27cffc2ec1a5872f40391bb5a3cb3628f196549c))
- updated workspace switcher UI ([345d670](https://github.com/willdady/platypus/commit/345d670597b506d38f7a58b53f64882218e15e8a))
- updates to Agent form ([e1517ad](https://github.com/willdady/platypus/commit/e1517ad29310392bc46bf81f422a2025aba265bb))
- updates to providers settings page ([8411473](https://github.com/willdady/platypus/commit/8411473c8bd7e5f8be346afaa098cd7215f823a6))
- updates to workspace settings screen ([b7861a6](https://github.com/willdady/platypus/commit/b7861a6c21d14e1aae51d433ab2328015b54bfa9))
- using official vercel ai-elements ([0dc183b](https://github.com/willdady/platypus/commit/0dc183bb6463d86776f97d45a558b534d4617cf3))

### Bug Fixes

- adding `modelId` field to Agent zod schemas ([66429b8](https://github.com/willdady/platypus/commit/66429b8e0e25298505a3f7edec9d03572706ee0e))
- **app-sidebar:** long chat titles now truncate ([150a94b](https://github.com/willdady/platypus/commit/150a94bf73b8219e85802bda3dc5a01b66853927))
- **backend:** compose file incorrectly calling `/tools` endpoint with missing required parameter. ([d165071](https://github.com/willdady/platypus/commit/d16507151c79056e8fbb7374b2663234feaed676))
- **backend:** missing chat message id generation required for chat persistance ([e7d0831](https://github.com/willdady/platypus/commit/e7d08312beabe84cacc466282be995479487a34c))
- broken model input on AgentForm ([0cc43d3](https://github.com/willdady/platypus/commit/0cc43d3f950f9445ab1c8dc0b6f18b948abcae61))
- chat page responsiveness ([1a0fbe4](https://github.com/willdady/platypus/commit/1a0fbe4e7a7a78e1901734d9e119ca37e62a8666))
- **chat-ui:** model select now correctly renders model ids which contain ":" ([2b10241](https://github.com/willdady/platypus/commit/2b10241b99bfd81293ae877df41bf65f06856b83))
- correctly use the selected agent's provider id when generating metadata ([53d69d8](https://github.com/willdady/platypus/commit/53d69d84c464fed1608d087b9c387ad6fa6cd318))
- **css:** muted and secondary colours no longer identical ([7f0f726](https://github.com/willdady/platypus/commit/7f0f7265a44fe6d4a61b24f273b73521e3af5b07))
- **frontend:** no longer regenerate chat title uneccssarily ([fbb1da5](https://github.com/willdady/platypus/commit/fbb1da50819b8c573dbcbd213b789595ece3c1d8))
- incorrect `use*` hook ordering ([e5a08ca](https://github.com/willdady/platypus/commit/e5a08cacef2fcccbf1ed2a22e3d0fefb3fabaeac))
- message persistance now working correctly ([ab23f5f](https://github.com/willdady/platypus/commit/ab23f5f64df8538d37333e74653b05db87f45d0e))
- missing await ([5f6a4ec](https://github.com/willdady/platypus/commit/5f6a4ec6e4437f1d4297443b53d226d1031df705))
- navigating to a non-existant workspace now returns 404 ([c7d0993](https://github.com/willdady/platypus/commit/c7d0993856c9a92c648e5d55b8a2227df82d101a))
- no longer render 0 sources on chat component ([64eed0b](https://github.com/willdady/platypus/commit/64eed0b24cf78c87d3f5b1f337b715c9a45e6880))
- selecting models containing ":" now works correctly on AgentForm ([1fdeb74](https://github.com/willdady/platypus/commit/1fdeb7485a88366762a1f4db88d864deb3d59ae3))
- **ui:** AgentInfoDialog content padding ([31008ca](https://github.com/willdady/platypus/commit/31008cad8c6f888be8867675d6f5f9e12ee56aae))
- **ui:** AgentList now warns if no Providers are defined before warning about no Agents being defined ([c29371d](https://github.com/willdady/platypus/commit/c29371d633a08fdc26dd23057eeb9cfd9ef84bdb))
- **ui:** AgentsList no longer renders alert when there are 0 agents ([a44341e](https://github.com/willdady/platypus/commit/a44341e7e8f724e939f1c78899a304da6465d514))
- **ui:** broken code styling in chat UI ([dbd7e81](https://github.com/willdady/platypus/commit/dbd7e813b94d9686b27e35db6bb6632a3669ec76))
- **ui:** home page is now a client component as fetch failed at build-time ([295ff8b](https://github.com/willdady/platypus/commit/295ff8b2b659da49a2e9740d8139f0d643b98d36))
- **ui:** prevent message code blocks with long lines from breaking conversation layout ([9a5fdda](https://github.com/willdady/platypus/commit/9a5fddac5674d364bdddb94692bf3e24064f37f0))
