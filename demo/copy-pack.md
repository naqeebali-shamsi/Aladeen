# Launch posts for 0.8.0

Ready to paste. Replace `[VIDEO]` with the public video link. Edit freely so each post sounds like you.

**Facts you can stand behind**

- Aladeen is free and open source (MIT). Install with `npm i -g aladeen`, then `aladeen connect`.
- Handoffs work in Codex, Claude Code, Claude Desktop and OMP. It also reads past sessions from Cursor, Gemini CLI and opencode.
- The video is a real run on a small made-up project, shortened. The voice is AI-generated.
- In that run, failing tests went from 3 to 0 across Codex, Claude Code and OMP.
- On the author's computer on 30 December 2026: 853 sessions, 125 failure patterns, the most common one in 29 sessions.

**Don't say**

- "Nothing leaves your machine." A note goes to the AI provider of whichever tool reads it.
- "It makes your agent better" or "it saves X hours." Nothing has been measured that shows this.
- "Read-only." It saves notes and session history, and `connect` edits tool settings.

## Product Hunt

**Tagline:** Stop in one AI coding tool, carry on in another

**First comment:**

> I switch between Codex, Claude Code and OMP, often because I've hit a limit. Every switch meant explaining the same task again: what we decided, what we'd already tried, what was left.
>
> Aladeen makes the tools do that for each other. When work pauses, the tool saves a short note. When you open the next one and say "continue", it reads the note first.
>
> The video shows a real run: one bug, three files, three tools. My favourite moment is Codex noting that simple rounding undercharged by a cent, and Claude Code reusing the version that worked.
>
> It's free and open source. Your notes stay on your computer, and each tool sends what it reads to its own AI provider, as usual. I'd love to know which tool you want supported next.

## Show HN

**Title:** Show HN: Aladeen – stop in one AI coding tool, continue in another

**Text:**

> Aladeen is a local MCP server and CLI that hands work between Codex, Claude Code, Claude Desktop and OMP. A tool calls `save_handoff` when work pauses (goal, decisions, files changed, failed attempts, next step) and `resume_project` when it starts. Projects are matched by git remote or first commit, so subfolders, worktrees and clones count as the same project.
>
> The hard part was getting a tool to look. With several other MCP servers installed, Claude Code ignored the handoff in 5 out of 5 runs when I said "Continue", because MCP tools are hidden behind a search step by default. Marking the two handoff tools as always loaded, and saying plainly when to call them, took it to 5 out of 5. That's a small test on one project, not a benchmark.
>
> It also imports past sessions from those tools plus Cursor, Gemini CLI and opencode, and groups recurring failures. It tries to be strict about evidence: most habit comparisons on my own data come back as "not enough evidence yet".
>
> Limits: it depends on the tool choosing to call it, regular Claude Desktop chats need to be told the project folder, and secret redaction can miss things. MIT, TypeScript, Node 20+.
>
> https://github.com/naqeebali-shamsi/Aladeen

## Reddit

Check each community's self-promotion rules first. Post on different days.

**r/ClaudeAI: "I made Claude Code pick up where Codex left off"**

> When I hit a limit I move to another tool, then spend the first ten minutes explaining the task again. So I built a small MCP server that passes a note between them: what was decided, what already failed, and the next step.
>
> In the video, Codex fixes the first of three files. Then I open Claude Code and only say "Continue, but stop after the next fix." It reads the note, reuses the rounding that worked and fixes the second file. [VIDEO]
>
> One thing I learned: with lots of MCP servers installed, Claude Code won't look at your tool unless it's marked to load upfront (`anthropic/alwaysLoad` in the tool's `_meta`). Useful if you build your own.
>
> Free and open source: https://github.com/naqeebali-shamsi/Aladeen

**r/ChatGPTCoding: "One bug, three files, three AI tools, no re-explaining"**

> Codex fixed the first file, Claude Code the second and OMP the third. The last prompt was one word: "Continue." Each tool read a note the previous one left. [VIDEO]
>
> It's a free, open source tool I made called Aladeen. How do you handle switching when you hit a limit?

## X

**1/3**

> Hit your limit in Codex? Open Claude Code and say "continue".
>
> Aladeen passes the work across: what was decided, what didn't work, what's next.
>
> [VIDEO]

**2/3**

> That's a real run, shortened. One bug, three files, three tools.
>
> Codex noted that simple rounding was off by a cent. Claude Code read that and reused the version that worked.

**3/3**

> Free and open source.
>
> npm i -g aladeen
> aladeen connect
>
> https://github.com/naqeebali-shamsi/Aladeen

## LinkedIn

> Many of us now use more than one AI coding tool. Moving between them usually means explaining the task again, including everything that already failed.
>
> I built Aladeen to fix that. When work pauses, the tool leaves a short note. The next tool reads it and carries on.
>
> In this 74-second demo, one bug fix passes from Codex to Claude Code to OMP. The final prompt is a single word: "Continue."
>
> It's free and open source. [VIDEO]
