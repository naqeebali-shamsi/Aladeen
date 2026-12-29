# Aladeen next release

## Added

- Import sessions from OMP, Cursor and Gemini CLI, and import ChatGPT data exports with user-confirmed project links.
- Sync installed sources incrementally, review working habits, connect work across tools with handoffs, and explore workflows and setup comparisons.
- Evaluate rankings, changing session mix and cross-project transfer. Share constrained aggregate workflow cards by file with the opt-in hive.

## Changed

- Rank lessons by how often a problem recurs. Recency only decides between equally frequent ones.
- Learn only from the current project's sessions, and list only its lessons unless you pass `--all-projects`.
- Require stronger evidence for the `verified` lesson label. Measurements remain observational, not proof of causation.
- Describe a session's ending rather than treating its entire history as its final outcome.
- Keep imported sessions in one private store, `~/.aladeen`, instead of inside each repository.
- Recognize one project across tools, subfolders, worktrees and clones by its git remote or history.
- Exclude subagents from imports by default where identifiable; opt in with `--include-subagents`.

## Fixed

- Record Codex failures that were previously classified as successes.
- Avoid misreading Claude Desktop code-session prompts.
- Redact additional recognized secret patterns. Redaction cannot guarantee that all sensitive content is removed.

## Migration

Run `aladeen sync` to import current sessions. If a repository has an older store, copy it over with `aladeen sync --adopt <folder>`. Project IDs have changed, so run `aladeen learn` to relearn from the available traces. Old lessons remain readable but are not automatically promoted into project guidance without eligible scoped evidence. Review project links and lesson decisions before applying guidance.
