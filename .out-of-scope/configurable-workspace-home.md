# A Choice of What Workspace Home Opens

Platypus does not let a user, or a Workspace, choose what Home opens. That
covers a per-user "Home opens: Overview / New chat" setting, whether it is kept
in the browser or on the account, and the same switch applied to the other
links into a Workspace (the Workspace list, the invitation landing, the
redirect after saving an Agent, Skill or Trigger). Every entry point opens the
same page for everyone.

This rejects the _choice_, not a particular destination. If Home should one
day open a new Chat instead of the overview, that is a change to the single
default for everyone, and it can be raised as its own request.

## Why this is out of scope

A new Chat is already one click from Home:

- **The Chats sidebar.** The overview renders inside the sidebar layout, so
  the **New chat** button at the top of the Chats sidebar is on screen
  whenever the overview is.
- **The command menu.** It has a **New chat** item, reachable from anywhere in
  the Workspace.

A preference would save that one click, and in exchange Home would mean
different things to different users. Every entry point would need two
branches, the overview would need a second way in for users who turned it off,
and docs and support answers would have to describe both modes. A
browser-stored version adds a third: the same user gets different behaviour
in different browsers, which reads as a bug.

This is the same trade-off as
[model-picker-order-controls.md](model-picker-order-controls.md): one fixed
behaviour for everyone is easier to explain, test and support than a
remembered per-user state that saves a click.

## Prior requests

- #2404: "Let a user choose what Workspace Home opens: the overview or a new
  Chat"
