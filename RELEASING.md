# Releasing

## One-time setup

- GitHub: **Settings → Pages → Source: GitHub Actions**, for the docs workflow.
- npmjs.com: package **Settings → Trusted publishing → GitHub Actions**, with repository `shubham0x13/ffbeast-wheel-webhid-api` and workflow `release.yml`. Leave **Allow npm publish** unchecked; releases are staged.

## Release steps

1. Add the changes since the last release to `CHANGELOG.md` under a heading for the new version, such as `## [1.0.0] - 2026-12-01`, one line per entry. Update the compare links at the bottom: point `[Unreleased]` at the new tag and add a link for the new version. Commit.
2. Bump the version and push the tag:

   ```bash
   npm version <major|minor|patch> -m "chore(release): %s"
   git push --follow-tags
   ```

3. The release workflow stages the version on npm and creates a draft GitHub release from the changelog section. Approve the npm version with 2FA in the **Staged Packages** tab on npmjs.com, or with `npm stage approve <stage-id>`.
4. Publish the draft on the repository's **Releases** page.
