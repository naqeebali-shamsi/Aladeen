# CLAUDE.md

Aladeen: CLI + MCP server that learns from AI coding session logs across tools. TypeScript, Ink TUI, published on npm.

`main` is the only branch, locally and on GitHub. Do not leave long-lived worktrees or feature branches behind.

## Run
- `npm run dashboard` - local dashboard (src/cli.tsx dashboard)
- `npm run build` - tsc + scripts/copy-dashboard-web.mjs → dist/
- `npx tsx src/cli.tsx <command>` - run any CLI command from source
- Bins: `aladeen` (dist/cli.js), `aladeen-mcp` (dist/mcp/cli.js). Node >= 20.
- Blueprint engine: `npx tsx scripts/run-blueprint.ts blueprints/<x>.json` spawns agent CLIs in git worktrees. Do not run casually.

## Check
- `npm run typecheck`, `npm run lint`, `npm test` (vitest). `prepublishOnly` runs typecheck, tests and build.
- CI only scans for secrets. Publishing to npm is manual.

## Layout
- `src/observability/ingest/` - one importer per tool, all producing `SessionTrace`
- `src/observability/project-identity.ts` - one project id across tools, worktrees and clones
- `src/intel/` - pure analyses over `SessionFacts` (types.ts is the contract; only facts.ts reads traces)
- `src/learning/` - lessons: detect, consolidate, rank, review, write, measure
- `src/mcp/`, `src/dashboard/`, `src/daemon/`, `src/engine/` - MCP server, dashboard, idle-time maintenance, blueprint runner
- `demo/` - Remotion sources and launch pages. Renders and third-party audio are gitignored and exist only on disk.

## Rules that are easy to break
- The repo is public. Never commit real prompts, paths or project names. `.aladeen/` holds real session data and stays ignored.
- "Not enough evidence yet" is the default. Only `EvidenceCheck.status === 'supported'` may be worded as a finding.
- Coaching may only judge sessions with `initiator === 'human'`.
- Nothing leaves the machine. The hive writes files the user shares by hand; there is no network code.
- `demo/launch` is live on Netlify and separate from `demo/landing`.
