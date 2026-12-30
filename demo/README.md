# Aladeen launch video and page

| Folder | What it holds |
| --- | --- |
| `remotion/` | The 74-second launch video, built with Remotion |
| `launch/` | The launch page: deploy this folder as it is |
| `copy-pack.md`, `LAUNCH.md` | Launch posts and release steps |
| `out/` | Rendered videos (not in git) |

## Rebuild the video

Needs Node, ffmpeg, and Python with numpy.

```sh
cd demo/remotion
npm ci
npm run audio    # voice timing, music and effects
npm run render   # writes demo/out/aladeen-launch.mp4
```

The narration in `voice/` sets every cue: `npm run audio` turns it into `src/timeline.json`, which both the pictures and the sounds follow. To change a line, edit `vo-script.json`, record that line again with its character timings, and rebuild.

## What is real

The prompts, notes, test names and code come from one recorded run of Codex, Claude Code and OMP on a small made-up project. Waiting time is cut and some text is shortened. The opening "usage limit" scene is an illustration. The counts come from `aladeen report` on the author's own sessions on 30 December 2026.

The voice is generated with ElevenLabs. The music and effects are synthesised by `scripts/build-audio.py`.
