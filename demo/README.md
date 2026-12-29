# Aladeen — Product Demo Pipeline

Programmatic, re-renderable product demo video for Aladeen. No manual screen recording.

**Toolchain:** TestReel (Playwright) records the live dashboard → Remotion scripts the terminal + brand scenes and stitches the dashboard clip in → one rendered MP4.

## Layout

```
demo/
  data/                 # real captured CLI output (verbatim, paths scrubbed) — source of truth for terminal scenes
  testreel/             # dashboard recording (testreel + playwright)
    dashboard.json      #   click-path definition
  remotion/             # the video project (scenes, brand, terminal component)
    public/dashboard.mp4#   TestReel output, embedded via <OffthreadVideo>
  out/aladeen-demo.mp4  # final render
```

## Rebuild

```bash
# 1. Record the dashboard clip (Aladeen must be built at repo root: `npm run build`)
node ../dist/cli.js dashboard --no-open --port 4173 &        # start the dashboard server on :4173
cd testreel && npm i && npx playwright install chromium && npm run record && cd ..
# copy the recording into the Remotion project (PowerShell shown; bash: cp):
#   Copy-Item testreel/testreel-output/*.mp4 remotion/public/dashboard.mp4 -Force

# 2. Build the audio bed (synth tension + Faah meme download) into remotion/public/audio/
powershell -File remotion/scripts/build-audio.ps1

# 3. Render both cuts (1920x1080, ~64s): clean canonical + Faah social cut
cd remotion && npm i \
  && npx remotion render AladeenDemoClean ../out/aladeen-demo.mp4 \
  && npx remotion render AladeenDemo      ../out/aladeen-demo-faah.mp4 && cd ..
```

Step 2 renders on its own even without a fresh recording — the committed `remotion/public/dashboard-poster.png` is used as a fallback (see `src/scenes/DashboardShowpiece.tsx`). The dashboard scene trims the clip's first ~5s (the dashboard's QUICK-START dialog); if you re-record and that timing shifts, adjust `trimBefore` in that scene.

Every number shown in the video is real, captured from `aladeen report / replay / remedy` over the 199 ingested sessions (the raw captures live in `data/`, which is git-ignored — it contains real project names and absolute paths). Demo tooling is isolated here so the shipped `aladeen` package's dependency tree stays clean.
