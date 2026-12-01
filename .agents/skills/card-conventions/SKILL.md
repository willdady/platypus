---
name: card-conventions
description: Card conventions for Platypus frontend lists. Use when adding or changing a list, card or ⋮ menu in apps/frontend.
---

# Frontend Card Conventions

The Workspace home's Agents, Triggers and Skills cards and the Boards page's
cards are the reference implementation; a new card list reads the same way.

Build every card list on `EntityCardList` (`components/entity-card-list.tsx`).
It owns the grid, the loading/error/empty ladder, and the one-height card, so a
list fills in the slots instead of re-building them: `media` leads the card,
`badges` fills the title row, `meta` adds the lines under the description,
`actions` puts a primary button before the menu, `menu` is the `RowActionsMenu`,
`href` is the card's click, and `isShared` adds the Organization badge and
locks the click. Use its `groups` for a Pinned section. A list on a settings
screen (beside the settings menu) sets `singleColumn`; the two-column grid is
for full-width screens.

## What clicking a card opens

**A card opens the item's main view, unless it carries an explicit primary
button.** The primary button is then the card's one action, and the card
itself stays a plain, non-clickable surface.

| Item      | Card click opens                  | Why                                             |
| --------- | --------------------------------- | ----------------------------------------------- |
| Agent     | nothing — **New chat** is primary | the visible button is the main action           |
| Board     | the board                         | its main view                                   |
| Trigger   | its runs, filtered to it          | the runs are what a Trigger produces            |
| Skill     | Edit                              | it has no view beyond its settings              |

An item with no view beyond its settings opens Edit. Edit lives in the ⋮ menu
too, so it is reachable from the card of every item that has an edit page (an
Artifact has none; its menu offers Rename).

## The ⋮ menu order

```
Edit
item-specific (Pin, Promote to organization, Manage attachments, …)
Clone
Enable / Disable
───────── separator
Delete
```

Skip the items that do not apply and keep the rest in this order. Delete
takes the destructive style.

Build every list card's, run row's and admin table row's ⋮ menu with
`RowActionsMenu` (`components/row-actions-menu.tsx`), never a hand-built
`DropdownMenu`; it enforces the order and the separator.

```tsx
<RowActionsMenu
  name={item.name}                 // "Actions for <name>"
  shared={isShared}                // Edit in org settings + Detach
  edit={{ href }}
  actions={[                       // RowAction: href (a link) or onSelect
    { label: "Pin", icon: <Pin />, onSelect, disabled },
    { label: "View runs", icon: <List />, href },
  ]}
  clone={{ onSelect }}
  toggle={{ enabled, onSelect, disabled }}
  remove={{ onSelect, label }}     // Delete unless `label`; Detach when `shared`
/>
```

Leave out a prop the User lacks the permission for; the component drops the ⋮
when nothing is left, so a list needs no "has menu" check of its own.

## Tables

An admin table row puts its actions in `RowActionsMenu`, right-aligned in the
table's Actions column — even when the row has only one action. Give `remove`
a `label` for what the row does when that is not Delete (**Revoke endpoint**,
**Revoke token**).

## Shared items

A Shared resource attached to a Workspace (`scope: "organization"`) is locked
there. Its card gets a ⋮ menu with:

- **Edit in org settings**, linking to the item in the organization settings,
  only for a User who can manage Shared resources (`canManageSharedResource`);
- the item-specific items that still apply (Pin);
- **Clone**, for a Shared Agent, only for a User who can create one here
  (`canCreateAgent`);
- separator, then **Detach**, in Delete's place.

Pass `shared` to `RowActionsMenu` for both labels.

Detach is always a named menu item that opens the shared Detach dialog
(`DetachSharedDialog`). A Shared card's own click does nothing: `isShared`
drops its `href`. When the User has no items to offer, the card has no ⋮ button
at all.

## Icons and badges

Actions live in the ⋮ menu, or in the one primary button a card may carry, so
the rest of the card is content and badges. A disabled item shows
`DisabledBadge` (`components/disabled-badge.tsx`) in its title row, as Trigger
cards do; lint rejects a hand-built `Badge` reading Disabled.

## Card height

Every card in a list is one height, whatever it holds, so a paged list keeps
its height. Reserve line boxes rather than tuning a `min-h` on the card:

- the title row is `min-h-badge`, with or without badges, and the name is
  one line: `truncate`d inside a `min-w-0` `ItemTitle`, with a `title`;
- the description always renders, clamped and reserving the same lines: two
  by default, one with `descriptionLines={1}` on `EntityCardList` and its
  skeleton (a Board's card), with `title` holding the full text;
- each line after it is one line tall even when empty (`h-4`), its text
  `truncate`d with a `title`; a list of names becomes a count with a tooltip
  (`CountTooltip`).

The list's skeleton reserves the same boxes, so it lands without a jump.

## Clone

Clone (Agents and Triggers) runs in the browser: send the ordinary create request
with only the fields the create takes, never the item's identity (`id`,
timestamps, `scope`) or its run and token state.

- The clone is named `<name> (copy)`, editable in the Clone dialog.
- Tokens and other issued credentials stay with the original; a clone that
  needs one gets its own.
- A cloned Trigger starts disabled, so it never fires beside its original.
- A cloned Inbound Trigger has no token (`issueToken: false` on the create)
  until the Owner issues one.
- An Agent clone keeps only the Sub-Agents, Skills and Tool sets visible in the
  Workspace (the lists the cards count), and the Clone dialog's `note` says how
  many of each it leaves out.
- After the create, go to the clone's edit page.
- Use `CloneDialog` (`components/clone-dialog.tsx`) for the dialog.
