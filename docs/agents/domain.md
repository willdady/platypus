# Domain Docs

## Before exploring

- Read `GLOSSARY.md`.
- List every filename in `docs/adr/` (they state each decision), then read each ADR whose title touches the area you're about to work in: its resources, permissions, or Org Admin controls. Do this before recommending a design, so it follows the existing pattern.

## Use the glossary's vocabulary

When your output names a domain concept (an issue title, a refactor proposal, a hypothesis, a test name), use the term as `GLOSSARY.md` defines it, not a synonym it avoids. A concept missing from the glossary means either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Land ADR and glossary edits before handing off

ADR and `GLOSSARY.md` edits made while grilling or triaging an issue go in their own `chore:` PR, merged before the issue gets `ready-for-agent` or `ready-for-human`, so the brief never cites an ADR that isn't on `main` yet.

## Flag ADR conflicts

If your output contradicts an existing ADR, say so explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
