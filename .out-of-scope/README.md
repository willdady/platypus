# Out of scope

One file per rejected **concept** (not per issue): why an enhancement request was declined, so the same request is answered with the earlier reasoning instead of re-litigated. Rejected enhancement PRs are recorded the same way. A request closed because the feature already exists does not belong here.

## File format

Name the file for the concept in kebab-case (`dark-mode.md`), recognisable without opening it.

```markdown
# Dark Mode

This project does not support dark mode.

## Why this is out of scope

The durable reason: scope, a technical constraint, or a strategic choice.
Not a deferral ("too busy right now"). Cite code by symbol, never by line.

## Prior requests

- #42: "Add dark mode support"
```

Each later matching request is appended to `## Prior requests`. If the decision is reversed, delete the file.
