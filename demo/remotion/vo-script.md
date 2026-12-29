# Aladeen demo — VO prompt (Google AI Studio TTS, emotion-cue format)

VO is the master clock: once generated, the Remotion scenes get re-timed to the ACTUAL audio,
then music (low) + SFX + J/L cuts + zoom/blur are placed against it.

Honest to shipped capability (npm 0.6.0): remedy is read-only by default; `--apply` runs a
proven Class-A known-fix in an isolated worktree. Do not overclaim.

## The prompt (paste into Google AI Studio Speech generation)

```
Read the following transcript based on the audio profile and director's note.

# Audio Profile
A dry, confident, premium voice. A senior developer who has seen it all, not a hype-man. Lower register, close-mic, unhurried.

# Director's note
Style: Restrained tech promo, credible and dry, never salesy. Pace: Measured, with space between lines. Accent: American (General).

## Scene:
A quiet recording booth, late at night. Talking straight to one burned-out developer, not a stadium.

## Sample Context:
Voiceover for a developer-tool demo. Dynamic arc: opens with quiet, knowing recognition of a recurring pain, turns at "ask for the fix," builds to a confident payoff, lands grounded and certain. The voice sits beneath on-screen UI and SFX, so it informs and reassures rather than performs. No hype, no upsell.

## Transcript:
[knowing] Your coding agents fail the same way, over and over. [quiet] You just can't see it. [assured] Aladeen reads every session you run, and finds the pattern you keep hitting. [matter-of-fact] It groups your failures by shape. [reassuring] All local. Nothing ever leaves your machine. [intrigue] Ask for the fix. [confident] If Aladeen's seen it solved, you get the exact line. And on your word, it runs that fix in a sandbox. [building] Every agent. Every failure. Every fix that worked. One screen. [grounded] Local. Read-only by default. Nothing runs without you.
```

Voice pick: a deeper, informative voice (e.g. Charon; alternates Kore / Algenib). Pick by ear.

## Beat map (for re-timing the video to the generated VO)
- ColdOpen (0-6s):      [knowing] + [quiet] lines
- Hook (6-13s):         [assured] line (199 / 4 CLIs / 37 / 21x flash on screen)
- TerminalProof (13-29s): [matter-of-fact] (~14s) + [reassuring] (~22s), gap for commands
- RemedyBeat (29-39s):  [intrigue] + [confident] lines (KNOWN FIX + --apply)
- DashboardShowpiece (39-55s): [building] line, sparse, let it breathe
- Close (55-64s):       [grounded] line over the trust pills + npm install
