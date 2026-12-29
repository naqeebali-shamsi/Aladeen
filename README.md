# Aladeen

Aladeen learns from your AI coding sessions across tools, helps you pick up where you left off in another tool, and shows what seems to work for you. It reads local session records and keeps its learning local. It does not replace your coding agent.

_Named after the all-purpose word from_ The Dictator: _it means both positive and negative._

## Install

Requires Node.js 20 or newer.

```sh
npm install -g aladeen
```

The opencode importer also needs `sqlite3` on your PATH. Interactive features and the blueprint runner use the optional `node-pty` dependency.

## Quick start

1. Connect your tools. This shows every change before making it, and `aladeen disconnect` undoes it:

   ```sh
   aladeen connect
   ```

   Works with Codex, OMP, Claude Code and Claude Desktop. Restart them afterwards. From then on you can stop in one tool, open another in the same project and say "continue where I left off". For other tools, see [MCP setup](docs/guide.md#mcp-setup).

2. Import the sessions you already have:

   ```sh
   aladeen sync
   ```

3. See your working habits and the strength of the evidence:

   ```sh
   aladeen coach
   ```

## Supported sources

| Tool | Status |
| --- | --- |
| Claude Code and Claude Desktop code sessions | Supported through Claude Code session files. Regular Claude Desktop chats are not supported. |
| Codex, including the desktop app | Supported. |
| OMP | Supported. |
| Cursor | Supported; session timing is approximate. |
| Gemini CLI | Supported. |
| opencode | Supported; requires `sqlite3`. |
| OpenClaw | Supported; project identity may be unknown. |
| ChatGPT | Import a data export explicitly, then confirm project matches with `aladeen link`. Automatic sync does not import exports. |
| Antigravity | Not supported: conversation files are encrypted. |
| Claude Desktop chats and Perplexity | Not supported. |

Aladeen can also ingest its own blueprint runs. Formats change, and not every source records the same details.

## Find your way around

| Purpose | Commands |
| --- | --- |
| Connect your tools | `connect`, `disconnect` |
| Import sessions and match projects | `sync`, `ingest`, `link` |
| Habits and workflows | `coach`, `workflow`, `setups`, `owners`, `switches`, `threads` |
| Continue work across tools | `handoff`, plus MCP `save_handoff` and `resume_project` |
| Investigate recurring failures | `report`, `replay`, `remedy`, `loops` |
| Learn and review guidance | `learn`, `lessons` |
| Evaluate evidence | `eval`, `drift`, `transfer` |
| Share aggregate workflow cards by file | `hive` |
| View and maintain local data | `dashboard`, `daemon` |
| Run blueprints | `setup`, `run`, `run-local-feature`, `resume`, `inspect-run`, `list-runs`, `failure-patterns`, `tui` |

See the [guide](docs/guide.md) for the full command reference, MCP tools, evidence, and sharing rules.

`aladeen learn` mines lessons; `aladeen lessons --review` previews which can be written. `aladeen learn --apply` explicitly writes eligible guidance into a managed block in `AGENTS.md`. Review decisions are conservative and measurements are observational. `remedy` and `loops` normally suggest, rather than execute. The separate opt-in `remedy --apply` can run dependency installation commands in a worktree, including network access and lifecycle scripts; a successful install does not prove a repair.

## Privacy and storage

Learning and analysis run locally and contain no network code. When a connected tool reads a handoff or report, that text becomes part of its chat and goes to its AI provider. The MCP server uses local stdio; the dashboard binds to localhost. This does not mean every feature is offline: for example, an explicit repair experiment can run package-manager commands, and blueprint providers may use networks.

During import, recognized secret patterns and secret-named fields are redacted, home-directory prefixes are shortened, and tool output is truncated. Redaction is **not a guarantee**: unknown secrets, personal information, project names, paths and other sensitive content can remain. Original source logs are not changed. Handoffs and other manually supplied content can contain sensitive information; inspect data before sharing it.

Imported sessions, handoffs, coaching experiments and hive state live in one private store, `~/.aladeen` (or `ALADEEN_HOME`). Lessons stay in each repository's `.aladeen` folder, which should be ignored by git. A store created by an older version inside a repository is still readable until you run `aladeen sync`; copy its sessions over with `aladeen sync --adopt <folder>`. Protect both locations as private data.

## How evidence works

The default answer is **not enough evidence yet**. Aladeen compares observed sessions, reports counts and checks whether there is enough evidence to support a finding. A relationship is not proof that a habit caused an outcome. Changes in your tools, tasks or projects can make comparisons misleading; the guide explains the safeguards and their limits.

## Limits

- Session outcomes describe the ending of the recorded session, not whether the whole task was actually successful. Missing or imperfect logs can distort analysis.
- Cross-tool project matching and work threads are estimates; confirm ChatGPT links yourself. Handoffs only contain what was saved or inferred from available records.
- Most histories need more sessions before comparisons or transfer claims become useful. Automatic guidance does not authenticate local transcripts or detect every conflict with your instructions.
- General autonomous repair is not implemented. Shared hive cards are not a privacy guarantee or protection against malicious contributors.

## License

MIT. See [LICENSE](LICENSE).
