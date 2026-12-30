# Launching 0.8.0

Do these in order. The video and page tell people to run `aladeen connect`, which only exists from 0.8.0.

1. **Publish to npm.** Run `npm login`, then `npm publish` from the repository root.
2. **Tag the release.** Create `v0.8.0` on GitHub with the text of `docs/releases/0.8.0.md`, and attach `demo/out/aladeen-launch.mp4`.
3. **Replace the old page.** Copy `demo/out/aladeen-launch.mp4` into `demo/launch/`, then deploy that folder as it is to the existing Netlify site, aladeen-launch.netlify.app.
4. **Check it as a stranger.** Install on a computer that has never had Aladeen, run `aladeen connect`, and pass a small task between two tools.
5. **Upload the video** to YouTube, and use that link in `copy-pack.md`.
6. **Post.** Start with one community, answer the replies, fix what people hit, then post to the next.
