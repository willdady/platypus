---
name: ui-conventions
description: Platypus frontend conventions — which shared primitive to use, empty states, button verbs, cards and ⋮ menus, where a save or delete lands, form submit and failure handling. Load before writing or changing any page, component or form in apps/frontend.
---

# Frontend UI Conventions

Lint already enforces the mechanical rules (`noValidate`, typed form buttons, `successMessage` over `toast.success`, `RowActionsMenu`, EmptyCard icon size and title punctuation, ASCII ellipsis); its messages say what to do. This covers the choices it cannot make. Read the matching file too before writing the code:

| The work touches                                                                        | Read                   |
| --------------------------------------------------------------------------------------- | ---------------------- |
| a list, card, table row, ⋮ menu, Shared item or Clone                                   | [`CARDS.md`](CARDS.md) |
| a form, its submit button, a save or delete, a confirm dialog, an edit page's tab title | [`FORMS.md`](FORMS.md) |

## Shared primitives

Reach for the shared primitive before building the need by hand (empty states have their own picker below):

| Need                                                    | Primitive                                                                     |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A page's frame: back button, header, column width       | `ResourcePage`                                                                |
| A list of entity cards                                  | `EntityCardList`                                                              |
| A table's loading / failed / empty ladder               | `TableList`                                                                   |
| A count that lists its names on hover                   | `CountTooltip`                                                                |
| A list's create controls and pagination                 | `ListFooter`                                                                  |
| A labelled text field, textarea, select or switch       | `FormTextField` / `FormTextareaField` / `FormSelectField` / `FormSwitchField` |
| A long-text field, optionally with a full-screen editor | `ExpandableTextarea`                                                          |
| A collapsed "Advanced settings" block                   | `FormAdvancedSection`                                                         |
| A write-backed entity form                              | `useEntityForm`                                                               |
| An edit form's loading / failed-to-load gate            | `DetailFormState`                                                             |
| A form's submit and Delete footer                       | `FormFooterButtons`                                                           |
| A one-shot write with a pending state                   | `useMutation`                                                                 |
| A read-only value with a copy button                    | `CopyRow`                                                                     |
| A delete behind a confirm dialog                        | `DeleteConfirmDialog` + `useDeleteFlow` (lists) or `useEntityDelete` (forms)  |
| Any other confirm before a write                        | `ConfirmDialog`                                                               |
| An inline warning / error / success message             | `Alert` (`components/ui/alert.tsx`, `variant`) + `AlertTitle` / `AlertDescription` |
| A notice inside the chat composer, above the textarea   | `ComposerNotice`                                                              |

## Empty states

Every empty state renders through one of three components, picked by what the
empty thing _is_ on the page:

| The empty thing is…                                            | Component                   | Examples                                                                                                     |
| -------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A **screen's** main content: a settings page, a top-level list | `EmptyCard`                 | Providers, MCP, Sandbox, Webhooks, A2A endpoints, Organization Skills, Blueprints, Agents, Boards, Members   |
| A **section** within a page, or a list **filtered** to nothing | `ListState variant="empty"` | Workspace home Skills / Triggers, "No skills match your filters", "No boards match your filters", A2A tokens |
| A picker or command list inside a popover                      | `CommandEmpty`              | Command menu, timezone and model pickers                                                                     |

The same list can take both: `SkillsList` shows `EmptyCard` on the
Organization Skills screen and `ListState` inside the workspace home section.
A `border-dashed` div in a diff is the tell of a hand-rolled empty state;
route it through `EmptyCard` or `ListState` instead.

A screen that **failed to load** uses `EmptyCard` too, titled
`Couldn't load …` (trigger runs, plugins, `FetchErrorNotice`). A list's read
failure is `ListError`, which stays unbordered because it also renders inside
dialogs and chat.

The `Couldn't load …` title names the subject (`Couldn't load workspace`,
not a bare `Couldn't load`). Change the title's wording in the shared
`FetchErrorNotice` (`components/fetch-error-notice.tsx`), so every screen
inherits the template; each call site supplies only its own `subject`.

### EmptyCard

`components/empty-card.tsx`: `icon`, `title`, `description`, `action`.

- **Icon**: the bare Lucide icon the sidebar uses for that screen (the link
  lists in `lib/settings-links.ts`, or `components/workspace-nav.ts` for
  Boards and Artifacts). A concept keeps one icon everywhere it appears;
  MCP is `Wrench`, even on the Organization surface.
- **Title**: `No X configured` for things you set up or connect (providers,
  MCP servers, sandbox, webhooks, endpoints); `No X yet` for things users
  author or that accumulate (skills, blueprints, agents, invitations, runs).
  Two cases sit outside the rule:
  - A thing switched on at deploy time, with no in-app setup, keeps
    `installed`: "configured" would point at work that isn't there
    (`PluginsList`: "No plugins installed").
  - A wizard card that confirms a choice to leave something out keeps the
    bare noun: it reports the choice, not a missing thing ("No sandbox" in
    the Workspace wizard).
- **Description**: what the thing is for, or why you'd want one. It adds to
  the title rather than restating it. At Organization scope, say where it
  goes next: "Add a provider here, then attach it to the workspaces that
  should use it."
- **Action**: the buttons that fill the gap, main one first with the default
  (solid) variant, the rest `outline` (Attach shared, Import). The same
  buttons render once: inside the card while the list is empty, below the
  list (all `outline`) once it has rows. Build them as one `actions` element
  and place it by emptiness — see `resource-list.tsx`, `skills-list.tsx`.
- **Read-only viewer**: no button, and the description names who can act —
  "Ask an organization admin to add one." for admin-gated resources, "Only
  the workspace owner can add one." for Owner-only ones (Org Admins see other
  Workspaces read-only). A card with nothing to do, like Organization Agents
  (shared agents only arrive by Promote), explains how one arrives instead.

### ListState

One short line in the same dashed frame: `No triggers yet.`,
`No Cron triggers to show.` The section's buttons sit below it, so the line
states the fact and leaves the instruction to the buttons. They sit there in
every state, loading and failed included — the footer of a section never
blinks out. The `action` prop puts a button inside the frame, for the rare
line whose next step belongs to it alone (`Clear filters` on a filtered runs
list). An `EmptyCard` screen is the other way round: it holds the
buttons itself while empty, and the footer appears only once there are rows.

## Composer notices

Every notice above the composer's textarea is a `ComposerNotice`
(`components/composer-notice.tsx`), and its `tone` follows from what happens
on send:

| `tone`    | When                                                                          | Examples                                        |
| --------- | ----------------------------------------------------------------------------- | ----------------------------------------------- |
| `warning` | the send is blocked until the User acts, or something they chose was replaced | a file the model can't read, a deleted Agent    |
| `info`    | the send works as it stands; the notice says what will happen                 | extracted text, the text cap, no Context window |

A notice whose fix sits behind a permission links to it only for a reader who
can make the change; everyone else gets the Read-only viewer sentence from
§ EmptyCard in the link's place.

## Color and contrast

Fix a wrong color pairing in the shared primitive, not at the call site, so
every consumer inherits it. The destructive variant lives in
`components/ui/button.tsx` and `components/ui/badge.tsx`; the count bubble in
`components/notifications-dropdown.tsx` is the reference pairing.

The dark `--destructive` token is a bright red (`oklch(0.704 0.191 22.216)`),
while `--destructive-foreground` is near-white in **both** themes. An opaque
bright-red fill with that near-white label is only about **2.77:1** and fails.
The old `dark:bg-destructive/60` did not fix the pairing — compositing the
translucent red over the dark surface darkened the fill, which lifted the
ratio against the near-white text to roughly 4:1, still short of 4.5:1 and
dependent on whatever sits behind the alpha. The correct pairing is an
**opaque** `bg-destructive` fill in both themes plus `dark:text-background`
(the dark surface token, `oklch(0.2 0.004 220)`) for the label. Keep the base
`text-destructive-foreground` for light mode; do not add `dark:bg-destructive/60`
back. Ratios below are WCAG contrast of the **browser-clipped rendered sRGB**
from the tokens in `app/globals.css` (the unclamped OKLCH matrix gives
6.30 / 4.71):

- dark mode, opaque `--destructive` fill with `--background` text: **6.25:1**
- light mode, `--destructive` (out of sRGB gamut, clips to `#e7000b`) with
  `--destructive-foreground` (`#fafafa`): **4.56:1** (unchanged)

Both clear the 4.5:1 AA threshold for normal text; hover
(`bg-destructive/90`) and the focus ring stay visible. When a new variant or
token pair is added, measure the clipped rendered color the same way and
record the ratio here.

A warning box is the shared `Alert variant="warning"`
(`components/ui/alert.tsx`), not a hand-rolled
`rounded-md border border-warning bg-warning/10 …` div. The variant already
carries the border, background, foreground, icon colour and `role="alert"`.
Pass the Lucide icon as the first child, then `AlertTitle` and
`AlertDescription` (the description is a `div`, so a `<ul>` inside it is
valid). `AlertTitle` defaults to `line-clamp-1`; a long title that must wrap
adds `className="line-clamp-none"` rather than being ellipsized.

## State toggles

A button whose pressed/selected state is real state — not just a hover or a
variant choice — must expose it to assistive technology with
`aria-pressed={boolean}`. Colour and the `default`/`outline` variant alone do
not communicate the state to a screen reader. `Button` forwards `aria-pressed`
through its props. Existing examples:

- the composer Search toggle in `components/chat.tsx`
  (`PromptInputButton` with `aria-pressed={search}`);
- the Schedule Mode `Simple` / `Advanced` pair in
  `components/trigger-cron-fields.tsx`, where each button reports its own
  `scheduleMode === …`.

For a mutually exclusive pair, reporting `aria-pressed` on both buttons is
acceptable; a real `role="radiogroup"`/`radio` or tab group is an alternative
if that reads better. Keep the existing click behaviour and disabled state.

## Layout invariants

Four rules the layout sweep depends on. Keep them when you touch the
components named here.

### Composer inset and centred column

Every notice above the composer's textarea takes the inset from
`COMPOSER_NOTICE_SLOT` (`components/composer-notice.tsx`), and the composer
sits in a centred column (`components/chat.tsx`, the `max-w-4xl` wrapper).
A notice placed in the composer stretches with `self-stretch` to fill that
column; it does not size itself to its text.

### Pane and scroll gutters

An inset must live inside the element that scrolls, not on a wrapper around
it, or the scrollbar sits inside the padding. Artifact previews get their
bottom gutter from `ArtifactMarkdown`'s `gutter` prop
(`components/artifact-markdown.tsx`, `GUTTER`), which pads the scrolling
body (`components/artifact-viewer.tsx`, `ArtifactTabs`).

### Header control size and the slot held while loading

A control in the page header uses the header's size (`size="sm"` with
`h-7`, or `icon-sm`), and it keeps its slot while the page loads: a loading
or failed state renders the control disabled or in place, never removes it.
The Chat's Files button is rendered in every loading branch of
`components/chat.tsx` (`filesButton`) for this reason. Header actions portal
in through `HeaderActionsPortal` (`components/header-actions.tsx`).

### Form-validation exemptions

Every `<form>` sets `noValidate`, because the shared schemas own validation
and browser bubbles must not block a save (lint rule `formNoValidate` in
`apps/frontend/eslint.config.mjs`). The auth and password screens exempted
there are the exception: they validate with the browser's own constraints
(`required`, `type="email"`, `minLength`) and have no shared schema, so
`noValidate` would switch their validation off. The exemption list in the lint
config is the source of truth; a new form outside it is not exempt.

## Button verbs

An entry button (the one that starts the create flow) says `Add` for things
you connect to and `Create` for things you author:

| Verb     | For                                                                   |
| -------- | --------------------------------------------------------------------- |
| `Add`    | provider, MCP server, webhook, endpoint, workspace, workspace context |
| `Create` | agent, skill, blueprint, board, trigger, organization                 |

Name the noun in full (`Add MCP server`). The form's own submit button
follows [`FORMS.md`](FORMS.md) § What the button says.
