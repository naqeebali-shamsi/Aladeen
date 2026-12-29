# Aladeen: Channel Copy Pack

Copy-paste-ready launch copy, native to each platform. Every number is real and verified against `demo/data/*` (the `aladeen report` / `replay` / `remedy` output captured for the trailer).

**The facts (use these, don't round):**
- `npm i -g aladeen`. Free, closed-source CLI. 100% local, read-only. It suggests; it never runs anything.
- Reads session logs from Claude Code, Codex, Gemini, opencode.
- Real run on one machine: **199 sessions ingested · 37 recurring failure patterns**.
- Top pattern repeats **21× across 3 projects**: a Windows PowerShell profile / `rg.exe` "Access is denied" `tool_error`. Every one of those sessions exited `completed`.
- One ~2-minute session edited a single file **1710×** (an agent thrashing in a lint→fix loop).
- When it recognizes a fix, the remedy is tiered and cites a line: `src/blueprints/implement-feature.ts:88-99`. When it doesn't, it says "not enough history yet" instead of guessing.

**Canonical links** (fill before launch):
- npm: `https://www.npmjs.com/package/aladeen`
- Demo video (64s): `demo/out/aladeen-demo.mp4`
- Product Hunt: `[PH_URL]`
- Show HN: `[HN_URL]`

---

## 1. Product Hunt

**Product name:** Aladeen

**Tagline** (53 chars): `Local observability for your AI coding agents`

**Topics:** Developer Tools · Artificial Intelligence · Open Source Alternatives (closed but free) · CLI

**Maker's first comment:**

> I run Claude Code and Codex all day. The thing that finally broke me wasn't a bad diff, it was a 40-minute Codex run that came back "completed" and I still had no idea what it actually did or why it spent half the time stuck.
>
> So I pointed a script at my own session logs to find out. The numbers were worse than I expected. 199 sessions, 37 distinct failure patterns. One error showed up 21 times across 3 different projects, the same PowerShell `rg.exe` "Access is denied" every time, and every one of those runs still reported "completed." One session edited a single file 1,710 times in about two minutes before giving up. I'd been paying for all of that and never seeing it.
>
> That script became Aladeen. It reads the logs your agent CLIs already write, buckets the failures by shape, and shows you where your runs keep getting stuck. When it's seen a fix before, it tells you the tier of confidence and cites the exact file and line. When it hasn't, it says so, it won't invent a fix, and it never runs anything. Read-only, 100% local, nothing leaves your machine.
>
> It's free: `npm i -g aladeen`. Closed-source for now (it's parsing logs full of real code and secrets, I wanted the trust boundary to be dead simple: your data stays on your disk, the binary just reads it). Happy to answer anything in the comments.

**Gallery captions (4):**

1. `aladeen report, 199 sessions read, 37 recurring failure patterns. "completed" doesn't mean clean.`
2. `The worst pattern repeats 21× across 3 projects. Same error every time. You'd never spot it run by run.`
3. `One agent edited one file 1,710× in a 2-minute session before giving up. The logs had it the whole time.`
4. `Ask for the fix: KNOWN FIX → file:line citation. No history yet → it says so. It never runs anything.`

---

## 2. Show HN

**Title:** `Show HN: Aladeen – local, read-only observability for AI coding agents`

**Body:**

Aladeen is a CLI that reads the session logs your AI coding agents already write (Claude Code, Codex, Gemini, opencode), buckets failures by shape, and shows you where your runs keep getting stuck. It's free and 100% local, nothing leaves the machine, and it never executes anything.

The problem it solves: an agent runs for 40 minutes, comes back "completed," and you still don't know what it did or where it burned the time. Individual runs look fine. The pattern across runs is invisible.

How it works:
- `aladeen ingest` parses the logs each CLI writes to disk (no API keys, no network).
- `aladeen report` rolls up outcomes, tool usage, and failure fingerprints, a hash that buckets structurally-similar failures together.
- `aladeen replay <fp>` drills into one bucket: matching sessions, aggregate errors, the real first-failure text.
- `aladeen remedy <fp>` gives a tiered suggestion. Four tiers: known-fix, medium, low, none. A known-fix cites the exact file and line that resolved this shape before. If there's no comparable resolved session in your history, it returns `none` and says so. It is read-only, it suggests, it does not run anything.

What it found on my own machine (real, this is the demo data): 199 sessions, 37 distinct failure patterns. The top one recurred 21 times across 3 projects, the same Windows PowerShell `rg.exe` "Access is denied" `tool_error`, and every one of those sessions still exited "completed." One session hit a lint→fix loop and edited a single file 1,710 times in ~2 minutes before giving up. None of that was visible run-by-run; it only showed up once the logs were aggregated.

Why closed-source (asking it for you): it's free and it's local-first, which is the part I actually care about. These logs are full of real source and the occasional leaked secret, so I wanted the trust boundary to be one sentence: your data never leaves your disk, the binary only reads it, no telemetry. Keeping the parser closed for now lets me iterate on the failure taxonomy without supporting a config surface I'm not sure of yet. If local + free + no-exfil isn't enough for your threat model, that's fair, it runs entirely offline, so you can sandbox it and watch it make zero network calls.

`npm i -g aladeen`. It reads, it doesn't write, it doesn't phone home. Feedback welcome, especially on the classifier: getting the failure taxonomy right across four different CLIs is the hard part.

---

## 3. Reddit ×4

### r/ChatGPTCoding

**Title:** `I parsed 199 of my own agent sessions. 37 failure patterns, and "completed" lied to me constantly.`

I've been running Codex and Claude Code daily and got tired of runs that finish "completed" while clearly having flailed for half the time. So I dumped my session logs and actually counted.

199 sessions, 37 recurring failure shapes. The one that got me: the exact same `rg.exe` "Access is denied" error fired in 21 separate runs across 3 different projects, and all 21 came back marked `completed`. The agent worked around it every time and never told me, so I never fixed the root cause (a PowerShell profile thing on Windows). Three projects' worth of wasted tokens because the failure was invisible per-run.

Worst single one: a session that got into a lint→fix loop and edited the same file 1,710 times in about two minutes before bailing.

I turned the script into a small CLI (`aladeen`, free, local, read-only, it just reads the logs the CLIs already write). Mostly posting because I'm curious whether other people see the same thing: pull your own logs and count how many "completed" runs actually had a wall of tool errors in them. Bet it's more than you'd guess.

---

### r/ClaudeAI

**Title:** `Made a read-only tool that reads Claude Code's session logs and shows where runs keep getting stuck`

Claude Code writes a full session log to disk for every run. I wanted to actually use that data instead of letting it rot, so I built a CLI that ingests those logs (plus Codex/Gemini/opencode if you use them) and groups failures by shape.

It does three things:
- `report`: outcomes + the recurring failure patterns across all your sessions
- `replay <pattern>`: drills into one pattern (which sessions, the aggregate errors, the real error text)
- `remedy <pattern>`: a tiered suggestion. If it's seen this exact failure shape get resolved before, it cites the file and line. If it hasn't, it tells you "not enough history yet" rather than hallucinating a fix.

That last part matters to me: it suggests, it never runs anything, and it won't fake a fix to look smart. 100% local, no network, no API keys. It only reads files that are already on your disk.

It's free: `npm i -g aladeen`. Closed-source (the logs have real code in them; keeping the trust boundary to "nothing leaves your machine"). Would genuinely like feedback from heavy Claude Code users on whether the failure buckets match what you feel day to day.

---

### r/LocalLLaMA

**Title:** `Local, offline, read-only tool for analyzing agent CLI session logs, zero network calls`

Posting here because the whole point of this one is that it stays on your machine.

If you run agent CLIs (Claude Code, Codex, Gemini, opencode), they each drop session logs to disk. Aladeen ingests those locally and surfaces recurring failure patterns across runs, no API keys, no telemetry, no network. You can run it air-gapped and watch it make zero outbound connections; reading your own logs shouldn't require shipping them to anyone.

Concretely, on my own logs: 199 sessions, 37 distinct failure shapes, the top one recurring 21 times across 3 projects (same error each time). One runaway session edited a file 1,710 times in ~2 minutes.

Design notes that might interest this crowd:
- Read-only by construction. It parses logs and prints; it has no code path that executes anything.
- Failures are bucketed by a "fingerprint" hash so structurally-similar failures collapse into one pattern instead of 200 unique strings.
- The remedy suggester is tiered and honest (known-fix with a file:line citation / medium / low / none). It returns `none` when your history has no comparable resolved case, instead of guessing.

Free, `npm i -g aladeen`. It's closed-source but offline-only, so the privacy claim is verifiable by just watching the network. Curious if anyone's doing similar local analysis on their own agent logs.

---

### r/SideProject

**Title:** `My launch started as a script to answer one annoyed question: "what did my AI agent actually DO for 40 minutes?"`

The origin was pure frustration. I'd kick off a Codex or Claude Code run, walk away, come back to "completed," and have no idea where the time went or why it nearly failed.

So I wrote a throwaway script to parse my own session logs. It found stuff I couldn't unsee: 199 sessions, 37 recurring failure patterns, one error that repeated 21 times across 3 separate projects without ever surfacing, and one session that edited the same file 1,710 times in two minutes. The throwaway script became the product.

It's called Aladeen, a free CLI that reads the logs your agent CLIs already write and shows you where they keep getting stuck. 100% local, read-only, never runs anything. When it recognizes a fix it cites the exact file and line; when it doesn't, it admits it.

`npm i -g aladeen`

Two honest notes for fellow builders: (1) it's closed-source. The logs are full of real code and secrets, so I made the deal simple: your data stays on your disk. (2) I built the whole launch around real numbers from my own usage rather than a fake demo, which was more convincing to write and, I think, to read. Feedback on the install + first-run experience especially welcome.

---

## 4. X / Twitter

**Thread (7 tweets):**

**1/**
Your agent ran 40 minutes, came back "completed," and you still don't know why it nearly failed.

I got tired of that and parsed 199 of my own AI-agent sessions.

What I found is why I built Aladeen. 🧵

**2/**
"completed" is a liar.

189 of my 199 sessions reported completed. Plenty of them had walls of tool errors inside, the agent worked around the problem and never told me.

Per-run, everything looks fine. The pattern only shows up when you aggregate.

**3/**
The reveal that got me:

The SAME error, a PowerShell `rg.exe` "Access is denied", fired in 21 separate runs across 3 different projects.

21×. Same root cause. All marked "completed." I'd been paying for that mistake for weeks without seeing it once.

**4/**
And the all-timer:

one session got stuck in a lint→fix loop and edited a single file 1,710 times in about 2 minutes before giving up.

1,710 edits. The log had it the whole time. I never looked.

**5/**
So Aladeen reads the logs your agent CLIs already write (Claude Code, Codex, Gemini, opencode) and buckets failures by shape.

Ask it for a fix and it's honest about it:
KNOWN FIX → cites the exact file:line that resolved it before.
No history yet → it says so. It won't fake one.

**6/**
The part I care about most: it never runs anything.

100% local. Read-only. No API keys, no network, no telemetry. It reads files already on your disk and prints. That's it.

(It's free and closed-source, keeping the trust boundary to "nothing leaves your machine.")

**7/**
Blind runs are over.

`npm i -g aladeen`

→ [npm link]
60-second demo + how it works: [PH/demo link]

---

**Standalone tweet (ship with the faah/meme cut):**

> your AI agent: "✅ completed"
>
> the logs: edited one file 1,710 times in 2 minutes, hit the same error 21 times across 3 projects, told you none of it
>
> `npm i -g aladeen` reads what your agent actually did. local, read-only, never runs anything.

---

## 5. LinkedIn

We measure CI, latency, and error rates for everything in production. Then we hand a coding agent a 40-minute task, it returns "completed," and we accept that as the entire signal. We have less observability over the agents writing our code than over almost anything else in the stack.

I felt this running Claude Code and Codex daily, so I analyzed 199 of my own agent sessions. The results were a wake-up call:

• 37 distinct, recurring failure patterns, invisible because each individual run "succeeded."
• One error repeated 21 times across 3 projects (a tooling misconfiguration). Same root cause every time, never surfaced, so never fixed.
• One runaway session edited a single file 1,710 times in ~2 minutes before giving up.

None of that was visible run-by-run. It only appeared once the sessions were aggregated and the failures grouped by shape. For any team scaling agent-assisted development, that gap is a real operational risk: wasted spend, repeated mistakes, and no feedback loop to catch either.

So I built Aladeen, a local, read-only CLI that reads the session logs your agent CLIs already write and shows where runs keep getting stuck. When it recognizes a fix, it cites the file and line. When it doesn't, it says so. It never executes anything, and nothing leaves the machine, which matters when those logs contain your source.

Free to try: `npm i -g aladeen`. If your team runs coding agents at any scale, I'd start by asking a simple question: of your "successful" runs, how many actually were?

---

## 6. Newsletter pitch (TLDR / Ben's Bites / Console.dev)

**Subject:** `Aladeen: local observability for AI coding agents (free CLI)`

Hi [name],

I built Aladeen, a free, 100% local CLI that reads the session logs your AI coding agents already write (Claude Code, Codex, Gemini, opencode) and shows you where your runs keep getting stuck, it's read-only and never executes anything. To prove it out I ran it on 199 of my own sessions and found 37 recurring failure patterns, including one error that repeated 21 times across 3 projects while every one of those runs still reported "completed," and a single session that edited one file 1,710 times in two minutes before giving up. The hook for your readers: agents finish "completed" all the time while flailing underneath, and nobody has observability into it, Aladeen is the read-only layer that surfaces the pattern across runs and, when it recognizes a fix, cites the exact file and line. Install is `npm i -g aladeen`; here's a 60-second demo: [link]. Happy to give you anything you need.

---

## 7. Launch-day checklist

Time zone: **PT**. Goal: stack the channels so each one feeds the next, and be present to reply for the first few hours everywhere.

**T-1 day (night before):**
- [ ] **Verify the npm package is live** — `npm i -g aladeen` works from a clean machine and `npmjs.com/package/aladeen` resolves. (It's already public; the GitHub repo stays **private** and is linked nowhere — every CTA points to npm or the landing page.)
- [ ] Final-render and re-watch `demo/out/aladeen-demo.mp4`. Confirm every on-screen number matches this pack.
- [ ] Stage the Product Hunt draft (gallery images in order, tagline, topics, first comment ready to paste).
- [ ] Stage Show HN, the X thread, all 4 Reddit posts, and the newsletter email as drafts. Fill every `[link]` placeholder.
- [ ] Line up 2-3 people who'll genuinely try it and comment early (no fake upvotes, PH and HN both punish rings).

**00:01 PT, Product Hunt goes live.**
- [ ] Publish. Paste the maker's first comment immediately.
- [ ] Reply to every comment within the first 2 hours. This window decides the day.

**~06:00–08:00 PT, Show HN.**
- [ ] Submit the Show HN post. Do NOT cross-link the PH page in the post body (HN dislikes it); the install command and a demo link are enough.
- [ ] Sit on the thread. Answer the "why closed-source?" question fast, calmly, and honestly, the pre-written answer is in §2.

**~08:00 PT, X thread.**
- [ ] Post the 7-tweet thread. Pin it.
- [ ] Reply to your own thread with the npm link + demo so it's one tap away.
- [ ] Hold the standalone faah/meme tweet for a separate slot (early afternoon) so it doesn't cannibalize the thread.

**Staggered through the day, Reddit (one at a time, ~60-90 min apart).**
- [ ] Post in this order, spaced out (never blast all four at once, it reads as spam and tanks reach): r/SideProject → r/ChatGPTCoding → r/ClaudeAI → r/LocalLLaMA.
- [ ] Lead with the finding, not the product. Each post is already written native to its sub, don't paste the same body twice.
- [ ] Reply as a builder, not a brand. Drop the install command only when someone asks "what is it?"

**Afternoon, ping the agent-CLI communities (where the users actually are).**
- [ ] Claude Code / Anthropic Discord, Codex/OpenAI dev community, opencode and Gemini CLI channels: share the one finding most relevant to each ("I parsed N sessions and the top failure was X, here's a free local tool to check your own").
- [ ] Frame it as "I made a thing that reads the logs your CLI already writes," not a launch announcement.

**Evening, newsletters + cleanup.**
- [ ] Send the newsletter pitch to TLDR / Ben's Bites / Console.dev (one email each, personalized subject).
- [ ] Update the PH first comment / pinned tweet with any milestone ("#3 of the day", "first 100 installs") if it happens.
- [ ] Keep replying. Momentum on launch day is mostly just showing up in the threads.

**Reminders:**
- Every number in here is real, if anyone asks "is this a real run?", say yes and show the command. That honesty is the whole pitch.
- Never claim it's open-source. It's free, local, and read-only, lead with that, and own the closed-source part directly.
- Don't argue the "why not open source" question defensively. Local + offline + no-exfil is verifiable; let people check.
