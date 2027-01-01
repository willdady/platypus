---
status: accepted-pending-implementation
implemented-by: "#2751"
---

# Sessions are titled, and reached from Home, not the sidebar

> **Not built yet.** Today a Session is labelled by the first line of its first
> message and cannot be renamed or searched, nothing marks a reply the User has
> not opened, and Home lists Agents, Skills and Triggers only.

ADR-0059 made Agents easy to find and left the conversations under them hard to
get back to. [Feedback on 5.0](https://github.com/willdady/platypus/issues/2743)
showed why: Sessions that open with the same instruction look identical, and
nothing says which one has finished or is waiting. Platypus now titles Sessions,
lets the User search them, and uses Home to show the ones to return to. The
sidebar still lists Agents and never Sessions, and every Session still belongs to
one Agent.

## The rules

These cover the User's own Sessions. Trigger runs, delegated tasks and A2A Sessions keep their labels and appear in none of it.

- **A title is generated once,** from the first message, alongside the first reply. It is a small request of its own to the Agent's model. The User can rename a Session, and a name they typed is never overwritten. If generation fails, the first-line label stays.
- **Two signals mark one of the User's own Sessions that needs them.** A delegated Session never has either, and its Agent gets no dot for it: its result goes to the parent Session, whose reply is the one marked. **New reply** clears when the User opens the Session. **Waiting for you** means a Tool call needs approval, and clears when it is answered. Both show on the Session's row and as a dot on its Agent in the sidebar.
- **Opening an Agent goes to the Session that needs the User.** One that is **Waiting for you** comes first, then the latest with a **New reply**, then the most recently active, as today. Opening the Agent from a waiting Session skips that one, so an unanswered approval does not trap the User there. A dot on the Agent's Sessions button says another of its Sessions needs them. This order is a first design, to be refined once it can be tried.
- **Home leads with conversations:** a message composer, **Needs you**, recent Sessions across all Agents, then Agents, Skills and Triggers.
- **The message composer names its Agent,** the last one the User talked to, and lets them pick another. There is no default Agent to set.
- **Search covers titles and message text** across every Agent in the Workspace.

## Considered Options

- **List Sessions in the sidebar.** Rejected again, for ADR-0059's reasons. Home and the signals answer the same need.
- **Renaming without generated titles.** Rejected: it leaves the User naming every conversation by hand.
- **Generate the title by continuing the conversation, to use the Provider's prompt cache.** Rejected: it would resend the System prompt and Tools to produce a few words, and the cache is unlikely to be ready while the first reply is still being written.
- **Use the memory extraction model for titles.** Rejected: it is optional, so some Workspaces would get no titles.
- **Ask a model whether a reply needs an answer.** Rejected: it can be wrong, and **New reply** already points to the Session.
- **Pinned Sessions.** Not now. Titles, the signals and search may be enough.

## Consequences

- An Agent on an expensive model pays that model's price for its titles.
- Opening a Session has to be recorded, so an unopened reply can be told apart.
- Sessions that exist when this ships count as opened, so an upgrade does not mark them all.
