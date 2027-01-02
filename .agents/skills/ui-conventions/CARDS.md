# Frontend Card Conventions

The Workspace home's Agents, Triggers and Skills cards and the Boards page's cards are the reference implementation; a new card list reads the same way.

Build every card list on `EntityCardList`: it owns the grid, the loading/error/empty ladder and the card height, so a list fills its slots rather than re-building them. A list on a settings screen (beside the settings menu) sets `singleColumn`; the two-column grid is for full-width screens.

The Workspace home's cards pass `body` with a `CardLayout`: name and actions on top, then the description, then a footer. The grid, link and ladder stay shared. Facts that don't fit on a card go in a **Details** popover opened by an ⓘ button (`CardDetails`), which also works by touch.

Card height follows the column count:

- **Two columns**: every card is one height, so neighbours line up. On a phone the grid is one column, and a card may grow (a Skill with three badges). The description box is reserved, and each `meta` line stays one line tall even when empty (`h-4`).
- **One column**: each card fits its content. A missing description or `meta` line takes no space: render nothing rather than a blank line, and leave it out of the skeleton too. Badges that don't fit beside the name wrap below it.

In both, `meta` text is `truncate`d with a `title`, and a list of names becomes a count with a tooltip (`CountTooltip`) — except a list of Agents (an Agent's Sub-Agents, the Agents that use a Skill), which shows as `AgentAvatarGroup`.

## Badges

A badge that says something about the item (Organization, Needs Sandbox, Disabled) always has an icon. A badge that only shows a value (a label, name, version or count) never does.

Check the icon at 12px on a non-retina (1x) screen. If its lines blur, they fall between pixels: shift its `viewBox` by 1 (see `OrganizationBadge`) or pick another icon.

## What clicking a card opens

**A card opens the item's main view, unless it carries an explicit primary button.** The primary button is then the card's one action, and the card itself stays a plain, non-clickable surface.

| Item    | Card click opens             | Why                                   |
| ------- | ---------------------------- | ------------------------------------- |
| Agent   | its latest Session           | talking to it is the main action      |
| Board   | the board                    | its main view                         |
| Trigger | its runs, filtered to it     | the runs are what a Trigger produces  |
| Skill   | Edit                         | it has no view beyond its settings    |

An item with no view beyond its settings opens Edit. Edit lives in the ⋮ menu too, so it is reachable from every item that has an edit page (an Artifact has none; its menu offers Rename).

## The ⋮ menu

`RowActionsMenu` owns the order and separator; leave out a prop the User lacks the permission for.

An admin table row puts its actions in `RowActionsMenu`, right-aligned in the Actions column, even with only one action. Give `remove` a `label` when the row's action is not Delete (**Revoke endpoint**, **Revoke token**).

The one exception is copying a credential the row itself owns — an invitation's link. That copy control sits inline in the Actions cell as a ghost `icon-sm` button with a **Copy invitation link** tooltip, and the menu keeps Delete alone. A credential you copy once at issue time, like a token, stays in the menu.

## Shared items

A Shared resource attached to a Workspace (`scope: "organization"`) is locked there. Its ⋮ menu has:

- **Edit in org settings**, only for a User who can manage Shared resources (`canManageSharedResource`);
- the item-specific items that still apply (Pin);
- **Clone**, for a Shared Agent, only for a User who can create one here (`canCreateAgent`);
- **Detach** in Delete's place, opening `DetachSharedDialog`.

Pass `shared` to `RowActionsMenu` for both labels. When the User has no items to offer, the card has no ⋮ button at all.

## Clone

Clone (Agents and Triggers) runs in the browser: send the ordinary create request with only the fields the create takes, never the item's identity (`id`, timestamps, `scope`) or its run and token state.

- The clone is named `<name> (copy)`, editable in the Clone dialog (`CloneDialog`).
- Tokens and other issued credentials stay with the original; a clone that needs one gets its own.
- A cloned Trigger starts disabled, so it never fires beside its original.
- A cloned Inbound Trigger has no token (`issueToken: false` on the create) until the Owner issues one.
- An Agent clone keeps only the Sub-Agents, Skills and Tool sets visible in the Workspace (the lists the cards count), and the Clone dialog's `note` says how many of each it leaves out.
- After the create, go to the clone's edit page.
