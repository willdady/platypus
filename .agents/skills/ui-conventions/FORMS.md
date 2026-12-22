# Frontend Form Conventions

## The browser tab title

An edit page's tab title is a fixed `metadata` string for the page type ("Edit Agent"), never the entity's name, so it adds no server read on top of the form's own. The Board page stays "Board".

## Where a save lands

One rule covers every form: **a save returns the user to the entity's home,
and only leaves the page when the form has no home to return to.** Which of
the two applies falls out of the entity's shape in the route tree:

| Shape             | The form is…                                       | On save    | Examples                                                                          |
| ----------------- | -------------------------------------------------- | ---------- | --------------------------------------------------------------------------------- |
| Collection member | the entity's page, reached from a list             | go to list | Agents, Blueprints, Skills, Triggers, MCP, Providers, Webhooks, Workspace Context |
| Entity sub-page   | a `settings/` child of a page the entity owns      | stay       | Boards                                                                            |
| Singleton         | one per Workspace/Org/account, so there is no list | stay       | Sandbox, Organization, Workspace                                                  |
| Dialog or inline  | not a page at all                                  | stay       | Members, Invitations, Global Context, everything in Chat                          |

Read the shape off `apps/frontend/app`. `settings/webhooks/[webhookId]`
renders the webhook edit form — a webhook has no detail page, so leaving the
form means returning to `settings/webhooks`. A board does have a page, and its
form lives at `boards/[boardId]/settings`, so saving keeps you there.

Staying means `mutate()` (or `router.refresh()`) plus a `successMessage`
toast. Never `router.push` to the page you are already on.

**Every form's save and delete toasts success, even when it navigates away**:
arriving on the list is not feedback enough. The `successMessage` names the
outcome: `"<Entity> created"` / `"<Entity> updated"` / `"<Entity> deleted"`,
a function when create and edit differ (Webhook form). The one exception is a
draft inside the setup wizard (Provider, Sandbox), where the wizard advancing
is the feedback.

A list removal toasts no success: the row leaving the list is its feedback.
That holds for `useDeleteFlow`, which takes no `successMessage`, and for a
hand-built dialog like `RemoveMemberDialog`.

**Creating always navigates** — to the new entity where it has a page of its
own, otherwise to the list it now belongs to. An A2A endpoint is the one
create that lands on its own edit form, at the Access section.

**Deleting navigates away** from whatever it destroyed: to the list for a
collection member, to the parent otherwise. A singleton has nowhere else to
go, so deleting the Sandbox stays and reseeds the page.

A list is wherever the list actually renders, not a route that looks like one.
A Workspace's Agents, Skills and Triggers navigate to the Workspace home
because that is where those lists live; there is no `agents/`, `skills/` or
`triggers/` page. Shared Agents and Skills do have list pages, under the
Organization's `settings/`.

## When a save fails

`useEntityForm`'s defaults (field errors inline plus a "fix the errors" toast; other failures toast the backend's message; `conflict` inline on `name`) suit a page-level form; leave `onError` alone unless the form has its own guidance rule.

A dialog or inline action built on `useEntityForm` passes `invalidMessage: null`: its field errors are already in view, so the toast would only repeat them. A short settings page (change password, profile, sandbox) is page-level and keeps the default. A confirmation whose write isn't a form (regenerating a token or signing secret) runs on `useConfirmFlow`.

Set `conflictField` when a field other than `name` owns a `conflict` (Invitations use `email`), or `conflictField: null` to toast it when no field does (Sandbox).

Declare browser-side pre-save checks once with `check(data)` instead of wrapping `submit()` and setting field errors by hand. `check` returns the field errors (or nothing when valid); `submit()` runs it before any request, merges the errors with ones already showing, and toasts under the same default/custom/`null` `invalidMessage` rule as a server refusal. Reuse the same check for a Test connection or model test with `runCheck()` (silent by default; pass `{ toast: true }` only when that action wants the form toast), and keep a silent OAuth save on `submit({ silent: true })` so a refused `check` stays inline without a toast. A check that gates a confirmation dialog must run before opening it (Provider runs the duplicate-header check before the embedding-change dialog).

A `conflict` whose message names the records blocking the save takes
`onConflict` instead: render it in a destructive `Alert` at the top of the
form. Today that is only the Provider form. Every other failure of that form
still toasts.

## When a delete fails

A refused delete is shown **inline, in the confirm dialog, which stays open**.
The spinner stops and the user can read the message, then retry or cancel.
This holds for every delete, form or list: use `useEntityDelete` or
`useDeleteFlow` and spread its `dialogProps` onto the dialog, which carries the
open state, the confirm handler, the pending flag and the inline error. Never
toast a failed delete and close the dialog.

The one exception is `guidanceOnForbidden`, on both hooks, and it is for
Shared-resource deletes only. Deleting a Shared resource from a Workspace is
refused as `forbidden`, and the message only says where the resource is
managed: guidance, not an error the user can act on in this dialog. With the
option set, a `forbidden` refusal closes the dialog and shows the message as
an info toast. Every other refusal still stays inline.

## Leaving with unsaved changes

`useEntityForm` guards itself while its values differ from the ones it was seeded or last saved with (`isDirty`).

- A value the form sets itself — a default once options load, a reset after
  save — goes through `seedFormData`, not `setFormData`, or the untouched
  form reads as dirty.
- An edit the form keeps outside `formData` (a selection, raw JSON text, an
  avatar file) goes in `sideState`, or changing it alone never prompts.
- A surface with its own state and no `useEntityForm` (the Card dialog) calls
  `useUnsavedChangesGuard(isDirty)` and routes its own close through the
  `confirmDiscard` it returns.
- A small dialog or inline action built on `useEntityForm` (member edit,
  chat rename, issue token) passes `guardUnsavedChanges: false`: it is not a
  form the user would lose work in.
- Programmatic navigation (`router.push` after save or delete) and browser
  Back are never held. The App Router cannot block Back.

## How the form submits

Every entity form is a real `<form>` whose `onSubmit` runs the same save the
footer button does: `preventDefault()`, then the form's submit. The footer
passes `type="submit"` to `FormFooterButtons`, so Enter in any single-line
field saves once.

- A `Button` rendered from another file inside the `<form>` still needs `type="button"`; lint sees only the file with the `<form>`.
- A draft step in the Workspace wizard keeps its own Back/Next buttons and
  steps through `draft.write`; the wizard must not save twice.
- A dialog that renders its own `<form>` (the Add/Edit model dialog) stops
  the submit event, because React bubbles it through the portal to the
  surrounding form.
- A search field must not submit the form around it.

## What the button says

The label names the outcome, so it follows from the destination:

| Case                            | Label    |
| ------------------------------- | -------- |
| Create, page-level form         | `Save`   |
| Edit that navigates to the list | `Update` |
| Edit saved in place             | `Save`   |
| Adding to a surface you stay on | `Add`    |

`Update` is reserved for the edit-then-leave case — it is the word for a save
you are about to be carried away from. `Add` covers the in-place additions:
`Add column`, `Add card`.

Let the form heading name the entity and keep the button to the bare verb
(`Save`, not `Create board`). Prefer the bare verb over `Save changes` too. A
pending label keeps the button's verb (`Updating...` under `Update`).
