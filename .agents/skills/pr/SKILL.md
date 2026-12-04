---
name: pr
description: "Use when writing a PR body."
---

The body fills `.github/PULL_REQUEST_TEMPLATE.md`: its sections, in its order, checklist ticked only for what is true. Where this skill and the template disagree, the template wins. Skip preambles, keep prose brief, and use the domain language from `GLOSSARY.md`.

## What

Lead with the smallest visual that makes the change clear, beside the short text it supports: pseudocode, a call/component/file tree, a Mermaid diagram, or a `diff` of one of those when the surrounding shape already exists. Keep only the calls, files, props and states the reviewer needs; one or two visuals, rarely more.

Then evidence it works, before and after. A screenshot is best when the change is visual and the environment allows; otherwise the exact test that failed and now passes, or the console output.

## Why

The reason for the change, then its merge danger: a **one-way door** (destructive or hard to reverse) or a **two-way door** (cheap to roll back), and the blast radius (consumers broken, layout shift, migration on upgrade).
