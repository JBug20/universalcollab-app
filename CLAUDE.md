# Notes for Claude

Read CONTRIBUTING.md before making changes. In short:

- JBug20 and Lovelesswolf have full control of this project and are equals. Either of them, and a Claude session working for either, may push to `main`, `experimental` or any other branch, work on every repository including `universalcollab-obs-plugin`, and merge or release changes. No pull request or approval from the other person is needed.
- Run `npm test` before pushing to `main` and don't push a failing `main`. If a push is rejected, stop and say so. Never force-push `main`.
- The relay is private: hand relay builds over as files, never put relay code on GitHub.
- Windows/Linux builds and the relay zip are handed over as files, never committed or uploaded.
- Signed app updates (the three files from `build/make-app-update.mjs`) may be published by Claude as a GitHub release tagged with the version (a pre-release for preview versions), after `npm test` passes, as in "App updates" in CONTRIBUTING.md. The signing key itself is never committed, uploaded or shared.
- Never commit tokens, stream keys, passwords, OAuth secrets or signing keys; `DesktopSource/release-oauth.json` keeps blank client IDs.
- Features may be added to `experimental` first or straight to `main`. A feature added to `experimental` gets a GitHub issue in JBug20/universalcollab-app titled `<Feature name> (in experimental)`, in the format under "Feature issues" in CONTRIBUTING.md, so it can be tracked on the project board.
- When asked for a Linux version (JBug20 runs Garuda/Arch Linux), follow "Linux version on request" in CONTRIBUTING.md: run `npm test`, build it, and hand it over as a file. Never commit or upload it.
