---
status: accepted
---

# Providers belong to the Organization only

A **Provider** is a billing account and credential. Platypus is built for teams, so the Organization governs it: every Provider belongs to one Organization and only Org Admins create, edit, test, delete, attach or detach one. A Workspace sees a Provider only where an Org Admin attaches it, and reads its name and non-secret settings without ever seeing its key or custom headers. Workspace Providers are gone; the 5.0 migration converts each one into an Organization Provider attached to the Workspace it came from, keeping its id and settings and renaming it when its name is already taken in the Organization.

Two levels gave people an extra concept and a dead end: a Workspace Provider could not be shared without recreating it, and it blocked promoting any Agent that used it. An Organization Provider attached to one Workspace already covers the private case, because only Org Admins can attach one.

## Considered Options

- **Keep Workspace Providers and owner delegation.** Rejected: two billing accounts for the same vendor, a Provider that cannot be shared without duplication, and Workspace Agents blocked from promotion. A Workspace Owner could also bring a key the Organization never sanctioned.
- **Make MCP servers Organization-only too.** Rejected: MCP servers often hold a person's own login (personal email or calendar), where handing the credential to an admin is worse, not better. They keep both levels and the **Owner-managed MCP servers** delegation flag.
- **Move only default-managed Providers and keep an opt-in for owner-managed ones.** Rejected: the model stays two-level whenever someone flips the switch, and the migration still has to decide what to do with existing ones.

## Consequences

- Workspace Owners lose the option to bring their own Provider key. They see attached Providers and their models, but never a key or custom headers, and cannot add, edit or delete one.
- Owners keep **Owner-managed MCP servers**, which remains the only credential-bearing Workspace delegation.
- Workspace Provider write endpoints are removed, and Providers no longer block promoting an Agent.
- Deleting a Workspace detaches its Providers and leaves them in the Organization. Transferring a Workspace leaves its attachments in place.
- The shared scoped-resource code still serves Agents, Skills and MCP servers at either scope; Providers are the Organization-only case.
