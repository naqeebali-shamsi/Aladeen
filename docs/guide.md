# Aladeen guide

Run commands from the project you are working on. Many accept `--repo-root <path>` to select another repository. Imported sessions live in one private store, `~/.aladeen`; lessons stay in each repository. Intelligence commands also accept `--json`; use `aladeen <command> --help` for the complete options and current defaults.

## Connect your tools

| Command | Purpose and options |
| --- | --- |
| `aladeen connect [tools...]` | Add Aladeen to every supported tool it finds, or only to the ones you name: `codex`, `omp`, `claude-code`, `claude-desktop`, or `claude` for both Claude apps. It lists each change and asks first; `--yes` skips the question. |
| `aladeen disconnect [tools...]` | Remove it again. |

`connect` adds one `aladeen` entry to each tool's settings and changes nothing else in the file. It keeps a copy of the previous version next to it, ending in `.aladeen-backup`, until you disconnect. If a file is damaged or written in a way it cannot edit safely, it skips that tool and says so. Your instruction files, such as `CLAUDE.md` and `AGENTS.md`, are not touched.

Restart each tool afterwards. When it starts, it also runs `aladeen sync` in the background. Run `connect` again after moving or reinstalling Node.js or Aladeen, because the entry names both by their full path.

The server asks the tool to load the last handoff when you start work in a project and to save one when work pauses. The AI model decides whether to follow that, so ask for a handoff yourself when it matters. Without a saved handoff, the next tool gets a short draft taken from the session logs. Claude Desktop chats have no project folder, so name the folder there.

## Import and project matching

| Command | Purpose and options |
| --- | --- |
| `aladeen sync` | Incrementally import installed sources; `--source <name...>` selects sources, `--force` reimports unchanged files, `--include-subagents` includes subagents, and `--quiet` suppresses per-file errors. |
| `aladeen sync --adopt <folder>` | Copy sessions from an older store inside a repository into your private store. They are redacted again with the current rules, and existing sessions are never overwritten. |
| `aladeen ingest <source>` | Import one source; use `--path <path>` to choose its input, `--include-subagents` to include subagents, and `--quiet` to suppress per-session output. |
| `aladeen link` | List unlinked ChatGPT sessions and project suggestions. |
| `aladeen link <session> --project <path>` | Confirm a ChatGPT session's project. Suggestions are not applied automatically. |

Source names are `claude-code`, `codex`, `omp`, `cursor`, `gemini`, `opencode`, `openclaw`, `aladeen-runs`, and `chatgpt`. ChatGPT has no default source path: use `aladeen ingest chatgpt --path <export>` with an export file or directory. Sync skips ChatGPT by default. Subagents are excluded by default where the source exposes them.

## Habits, work, and handoffs

| Command | Purpose and options |
| --- | --- |
| `aladeen coach` | Review observed habits and recurring work. |
| `aladeen coach start <practice>` | Start a coaching experiment. |
| `aladeen coach tip` | Get a tip; `--project <path>` selects the project for an experiment. |
| `aladeen coach status` | Show the active experiment's results. |
| `aladeen coach stop` | Stop the active experiment and show results. |
| `aladeen workflow` | Mine activity sequences; `--task <type>` filters the task type. |
| `aladeen threads` | Show connected sessions; use `--project <path>` and `--limit <number>` to narrow the view. |
| `aladeen switches` | Analyze switches between tools. |
| `aladeen setups` | Compare observed tool and model setups. |
| `aladeen owners` | Attribute recurring patterns; `--project <path>` filters the result. |
| `aladeen handoff save --goal <text> --next <text>` | Save a handoff; `--project <path>` and `--app <name>` identify context. Repeat `--decision <text>`, `--file <path>`, `--failed <text>`, and `--question <text>` as needed. |
| `aladeen handoff show` | Show a saved handoff and available draft; `--project <path>` selects the project. |

Practice names are `names-file`, `states-done-criteria`, `gives-context`, `single-request`, `explore-before-edit`, `plan-first`, and `verify-after-edit`. Task types are `bugfix`, `feature`, `refactor`, `review`, `test`, `docs`, `design`, `ops`, `research`, and `other`.

## Failures, lessons, and evaluation

| Command | Purpose and options |
| --- | --- |
| `aladeen report` | Summarize failure patterns; `--all` includes successful sessions in the table and `--limit <n>` limits it. |
| `aladeen replay <fingerprint>` | Investigate matching sessions; `--max-sessions <n>` limits deep loading. An unambiguous fingerprint prefix works. |
| `aladeen remedy <fingerprint>` | Suggest a read-only remedy; `--max-samples <n>` limits resolved examples. |
| `aladeen remedy <fingerprint> --apply` | Run an eligible dependency-installation experiment in a worktree. `--dir <path>` selects the target and `--keep` retains the worktree. This can execute scripts and access the network; it does not verify or merge a repair. |
| `aladeen loops` | Suggest recurring workflows for automation without creating or running them; `--min-sessions <n>` and `--json` adjust the report. |
| `aladeen learn` | Mine, consolidate, rank and measure lessons. `--json` prints a machine-readable summary. |
| `aladeen learn --apply` | Write eligible reviewed guidance into an Aladeen-owned block. Use `--target <path>` or `--claude-md` to choose a destination. |
| `aladeen lessons` | List this project's lessons; `--all-projects` shows every project, `--all` includes retired lessons, `--review` previews decisions, `--json` prints JSON, and `--export-md <dir>` exports notes. |
| `aladeen eval` | Evaluate ranking using time-based held-out data and any manual labels. |
| `aladeen eval label <pattern-key> <relevance>` | Label a pattern from 0 to 3 for evaluation. |
| `aladeen eval unlabeled` | List ranked patterns that need labels. |
| `aladeen drift` | Compare the session mix over time; `--since <YYYY-MM-DD>` sets the split. |
| `aladeen transfer` | Test whether patterns and practices generalize across projects. |

Lesson review requires matching project and provider evidence and regenerated detector references. It can hold or reject lessons rather than write them. Legacy lessons remain readable but unknown-scope evidence is not automatically applied. Before/after recurrence is observational; `verified` is a stricter evidence label, not proof of causation. Review cannot authenticate transcripts or reliably detect semantic conflicts with your own instructions. An unchanged managed rule retains its application boundary. Empty approved selection can withdraw the managed block without touching surrounding text.

## Sharing with the hive

| Command | Purpose |
| --- | --- |
| `aladeen hive status` | Show whether sharing is enabled. |
| `aladeen hive join` / `aladeen hive leave` | Opt in or out. |
| `aladeen hive preview` | Inspect the proposed bundle and its digest without sharing it. |
| `aladeen hive export <file> --digest <digest>` | Export the currently previewed bundle after the transfer test supports it. |
| `aladeen hive import <file>` | Import a bundle supplied by someone else. `--replace` accepts changed content from a contributor you already imported. |
| `aladeen hive advice` | Show recommendations; `--task <type>` filters them. |

The hive is file-based: joining does not transmit anything. Export requires opt-in, a supported cross-project transfer result, and the digest of the current preview. Cards contain constrained aggregate counts, task type and practice, rather than free-text transcripts. Recommendations require at least five distinct contributor IDs. Bundles are pseudonymous: all of yours carry the same random ID until you leave and join again. This is not differential privacy, anonymity, contributor authentication, or protection against fake contributors, malicious data, inference from small groups, or unsafe sharing. Review files before sending them.

## Dashboard, maintenance, and blueprints

| Command | Purpose and options |
| --- | --- |
| `aladeen dashboard` | Open the local dashboard; `--port <n>` selects the localhost port, `--no-open` avoids opening a browser. |
| `aladeen daemon once` | Run one idle-gated maintenance pass. `--window <range>`, `--min-idle-minutes <n>`, `--min-interval-hours <n>`, `--wait`, `--check-interval-minutes <n>`, `--quiet`, `--target <path>`, `--claude-md`, and `--no-apply` control it. |
| `aladeen daemon run` | Run the maintenance loop; accepts `--window`, `--min-idle-minutes`, `--min-interval-hours`, `--check-interval-minutes`, and `--quiet`. |
| `aladeen daemon install-windows-task` | Install a Windows scheduled task; accepts `--task-name`, `--window`, `--min-idle-minutes`, `--min-interval-hours`, and `--wait-timeout-hours`. |
| `aladeen daemon compare` | Show a local-evidence self-improvement comparison. |
| `aladeen setup` | Configure a provider; `--scope <scope>` and `--repo-root <path>` select where. |
| `aladeen run <blueprint>` | Run a blueprint; `--resume <runId>`, `--local-first`, and `--skip-setup-check` adjust execution. |
| `aladeen run-local-feature <taskId> --prompt <text>` | Run the local feature blueprint; `--adapter <id>` and `--base-branch <branch>` select its setup. |
| `aladeen resume <runId> --blueprint <path>` | Resume a run; `--local-first` selects local-first options. |
| `aladeen inspect-run <runId>` | Inspect saved run status. |
| `aladeen list-runs` | List saved runs; `--no-sweep` skips the stale-run sweep. |
| `aladeen failure-patterns` | Group failed, escalated, and abandoned blueprint runs. |
| `aladeen tui` | Launch the interactive interface. |

Daemon maintenance may update managed guidance unless configured not to. The blueprint engine can run agents and external commands, unlike local learning analysis.

## MCP setup

`aladeen connect` does this for Codex, OMP, Claude Code and Claude Desktop. For another client, or to share the setup with a project, install Aladeen and ensure `aladeen-mcp` is on the client's PATH. Add `--sync` to its arguments to update your session history whenever it starts. For a Claude Code project, add this to `.mcp.json` in the project root:

```json
{
  "mcpServers": {
    "aladeen": {
      "type": "stdio",
      "command": "aladeen-mcp"
    }
  }
}
```

Desktop clients can start the server outside your project. Supply `project_path` to project-specific tools when needed; use the same physical project across tools. A ChatGPT desktop client that supports local stdio MCP can use the command `aladeen-mcp` in its local-server settings. The ChatGPT website requires a remote MCP server; Aladeen does not provide one.

### MCP tools

| Tool | When to use it |
| --- | --- |
| `save_handoff` | Before switching tools or ending work; save the goal, app and next step, plus optional decisions, changed files, failed attempts and questions. |
| `resume_project` | Start work from a saved handoff and available session draft. |
| `coach_tip` | Request a short habit tip; may record an experiment exposure. |
| `coach_report` | Review observed habits without request text. |
| `suggest_setup` | Compare observed setups and available hive recommendations. |
| `project_threads` | See recent project work across tools without request text. |
| `query_failure_patterns` | Find recurring failure buckets. |
| `replay_fingerprint` | Investigate a specific bucket. |
| `suggest_remedy` | Get read-only suggestions for a failure. |
| `query_lessons` | Read ranked learned lessons before starting work. |
| `suggest_loops` | Find recurring workflows that might be automated; it does not create or run them. |

The server also exposes `aladeen://digests` and `aladeen://sessions/{sessionId}` resources. These can contain sensitive session data; grant access only to trusted clients.

## Reading the evidence

- **Precision** asks how many high-ranked patterns were relevant. **Recall** asks how many relevant patterns appeared in the ranking. Both matter because a short list can be precise while missing important patterns.
- **NDCG** rewards putting more relevant patterns higher, so ordering matters as well as inclusion. Manual labels can improve evaluation, but unlabeled items do not become ground truth.
- **Drift** tests whether the mix of sessions changed between periods. A different project, model or task mix can make a before/after comparison misleading.
- **Power** asks whether there are enough observations to detect a specified difference. An inconclusive test is not evidence of no difference.
- **Holm correction** adjusts for testing multiple comparisons, reducing the chance of calling random noise a finding.
- **Shrinkage** pulls small-sample rates toward a broader prior, reducing overconfidence in extreme rates from a handful of sessions.
- **Randomized comparison days** assign a coaching experiment's project-days to advise or withhold, providing a comparison rather than assuming every observed change came from advice. This is not a guarantee of causal identification.
- **Knowledge tracing** estimates use of observable prompt practices over time; it does not measure a person's inherent skill or read their mind.
- **Process mining** summarizes observed activity transitions, variants and rework loops. A sequence in logs is not necessarily the full workflow.
- **Transfer testing** holds out projects to check whether a pattern or practice travels beyond the projects used to find it. Insufficient projects or sessions mean insufficient evidence, not a failed user.

All of these depend on the quality, coverage and timestamps of local records. They describe associations and uncertainty, not a promise that a recommendation will work.
