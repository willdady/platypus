# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies. A `ready-for-agent` or `ready-for-human` issue carries an agent brief, written per `.agents/skills/triage/AGENT-BRIEF.md`: no file paths or line numbers.
- **Read an issue**: `gh issue view <number> -R willdady/platypus --json number,title,state,labels,body,comments --jq '{number, title, state, labels: [.labels[].name], body, comments: [.comments[] | {author: .author.login, body}]}'`. `--comments` cannot combine with `--json` and prints nothing when piped.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Pass `-R willdady/platypus` so `gh` works from any directory, including the scratchpad.

## Planned breaking changes

A break that must wait for the next major, such as removing a deprecated env var, is tracked as its own issue on that major's milestone (`v<N>.0.0`, e.g. `gh issue create --milestone v4.0.0`). It is labelled `ready-for-human`, because when it lands depends on the major being cut. It is blocked by the issue that introduces the deprecation, and that issue should add a boot warning and a docs note so Operators get notice during the current major. `/pre-release-check` reads the milestone before a major ships. When a major ships, create the next one's milestone.

## Pull requests as a triage surface

**PRs as a request surface: no.** `/triage` reads this flag; external PRs are not triaged as feature requests.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run the **Read an issue** command above.
