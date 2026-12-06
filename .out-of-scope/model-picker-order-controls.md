# Controls for Reordering or Filtering the Model Picker

Platypus does not add controls that change which group comes first in the
composer's model picker. That covers `All · Agents · Models` filter chips, a
per-user "Show models before Agents" setting, and per-user model pins. The
picker keeps one fixed order for everyone: **Pinned → Agents → one group per
Provider** (`apps/frontend/components/model-selector-dialog.tsx`).

## Why this is out of scope

The picker already handles long lists well enough:

- **Search.** The input at the top (`Search agents and models...`) matches
  Agents and models alike. Typing a few letters of a model's name gets past any
  number of Agents.
- **Scrolling.** Provider groups sit straight after the Agents. Even a
  Workspace with 20+ Agents is a short scroll away from them.
- **Pinning.** A Workspace can pin the Agents it uses most so they sit at the
  top.

Filter chips, an ordering setting and model pins each add UI that everyone
sees, plus a remembered per-user state, to save a few keystrokes or a scroll.
That doesn't earn its keep. A fixed order also means the picker looks the same
for every user, so it is easier to explain in docs and support.

## Prior requests

- #2240 (part B): "let users see models before a long Agent list". It proposed
  filter chips, a per-user ordering setting, or per-user model pins.
