# Release (Changesets + pnpm, auto on main)

This composite GitHub Action implements a **fully automated release flow** using Changesets and pnpm, including **npm publishing and git tags**.

- Runs on **push to `main`**
- Detects pending Changesets
- Bumps versions and removes `.changeset/*.md`
- Commits and pushes version bumps back to `main`
- Publishes packages to npm
- Creates **git tags** for released packages
- Creates a **GitHub Release** per released package, with the matching `CHANGELOG.md` section as the body (prerelease semver bumps are flagged accordingly)
- Automatically **excludes `private: true` packages** from commit messages, tags, and GitHub Releases
- Does **not** open PRs or rely on `changesets/action@v1`

> ⚠️ Important: Your workflow **must skip this action when the commit author is `github-actions[bot]`** to avoid infinite loops.

---

## 🚨 Important: Who Pushes the Release Commit (and Tags)

This action performs a **direct commit and push** to your release branch after applying version bumps.
It also **pushes git tags**.

The actor used depends on how you configure `push-token`.

### How the actor is selected

| Case                     | Actor used for commit + tags                    | Notes                                  |
| ------------------------ | ----------------------------------------------- | -------------------------------------- |
| You provide `push-token` | That token’s identity (PAT or GitHub App token) | **Recommended** for protected branches |
| You omit `push-token`    | Falls back to default `GITHUB_TOKEN`            | May be blocked by branch protection    |

### Why this matters

If your branch protections require:

- Bypass permissions
- Non GitHub Actions actors
- Linear history
- No force pushes
- or special review rules

…then **`GITHUB_TOKEN` may not be allowed to push commits or tags**, and the job will fail.

### Recommended setup

- Use a **GitHub App installation token** or a **dedicated bot PAT** via `push-token`.
- If you rely on `GITHUB_TOKEN`, ensure your repo allows:
    - `Allow GitHub Actions to bypass branch protection rules`
    - `contents: write` permission in the workflow

### Example using a push-token (recommended)

```yaml
with:
    push-token: ${{ secrets.RELEASE_PUSH_TOKEN }}
```

---

## 🔐 npm Publishing: Trusted Publishing (OIDC)

The action publishes through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers): npm exchanges the job's GitHub OIDC token for a short-lived publish credential, so no npm publish token is stored.

1. Give the calling job `id-token: write`.
2. Use Node 22.14 or later (the default, `24`, works). The action upgrades npm to 11.5.1+ when the bundled one is older. With pnpm 11, use 11.0.7 or later: earlier 11.0.x releases skip OIDC when a token is configured, and the action stops on them.
3. Give each published package a `repository` field that matches the GitHub repository (add `directory` in a monorepo):

    ```json
    "repository": {
        "type": "git",
        "url": "git+https://github.com/<org>/<repo>.git",
        "directory": "packages/<name>"
    }
    ```

4. On npmjs.com, add a trusted publisher to each package (Settings → Trusted publishing → GitHub Actions), or run `npm trust github <package> --repo <org>/<repo> --file <workflow>.yml --allow-publish` (needs npm 11.15.0 or later and a 2FA login). Name the **calling** workflow file in `.github/workflows/` (e.g. `release.yml`), not this action. A new trusted publisher must be used by a publish within 2 days or it expires.
5. After the first successful publish, set the package's Publishing access to "Require two-factor authentication and disallow tokens".

Pass `npm-token` only when the install needs private packages, and give it a read-only token:

```yaml
env:
    GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    NPM_TOKEN: ${{ secrets.NPM_TOKEN }} # read-only, only for private dependencies
```

- `npm-token` authenticates installs: the action exports it as `NODE_AUTH_TOKEN`, which the `.npmrc` written by `actions/setup-node` reads. When trusted publishing is configured, npm and pnpm use OIDC for the publish itself
- `push-token` controls pushing **release commits** and **tags**

---

## Inputs

| Name                | Default                                        | Description                                                                                        |
| ------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `node-version`      | `24`                                           | Node.js version (22.14+ for trusted publishing)                                                    |
| `pnpm-version`      | `9.0.6`                                        | pnpm version                                                                                       |
| `cache`             | `pnpm`                                         | Cache strategy for `actions/setup-node`                                                            |
| `npm-registry`      | `https://registry.npmjs.org`                   | NPM registry URL                                                                                   |
| `npm-token`         |                                                | Read-only npm token for private dependencies; publishing uses trusted publishing (OIDC)           |
| `push-token`        | _(empty)_                                      | Token used to push release commits and tags. Required if branch protection blocks workflow pushes. |
| `install-command`   | `pnpm install --frozen-lockfile`               | Dependency install command                                                                         |
| `build-command`     | `pnpm build`                                   | Build command                                                                                      |
| `version-command`   | `pnpm run bump`                                | Changesets version command (bumps versions and removes `.changeset` files)                         |
| `publish-command`   | `pnpm run release`                             | Publish command                                                                                    |
| `working-directory` |                                                | Directory to run commands inside                                                                   |
| `git-user-name`     | `github-actions[bot]`                          | Git user.name for release commit                                                                   |
| `git-user-email`    | `github-actions[bot]@users.noreply.github.com` | Git user.email for release commit                                                                  |
| `commit-style`      | `normal`                                       | Commit message style: `normal` or `conventional`                                                   |
| `commit-message`    |                                                | Fully override the commit message (disables auto generation)                                       |

---

## Outputs

| Name          | Description                                                 |
| ------------- | ----------------------------------------------------------- |
| `published`   | `'true'` if a publish occurred                              |
| `new_version` | Example new version extracted from Changesets (best effort) |

---

## 🏷️ Git Tags

When a publish occurs, the action:

1. Creates **git tags** for each released package (from Changesets output)
   Example:

    ```text
    @technance/platform-sdk@5.2.1
    ```

2. Pushes those tags to the repository

### Private packages are excluded

Packages with `"private": true` in their `package.json` are automatically excluded from:

- The generated commit message
- Git tags
- GitHub Releases

This prevents internal-only workspaces (for example tooling packages) from being tagged or released.

---

## 📝 GitHub Releases

For each tag the action pushes, it also creates a corresponding **GitHub Release**:

- **Title** — the tag itself (`@scope/pkg@version`).
- **Body** — the matching `## <version>` section of that package's `CHANGELOG.md`, which Changesets has just regenerated. If no section is found, the body falls back to a one-line "Released `@scope/pkg@version` to the npm registry."
- **Prerelease** — flagged automatically when the new version contains a SemVer prerelease suffix (`1.2.3-alpha.0`, `1.2.3-rc.1`, …), so it doesn't replace the repo's "Latest release".
- **Idempotent** — if a release with the same tag already exists (e.g. created by hand previously), the step skips it instead of failing.

The release is created via `gh release create --verify-tag`, using the same token that pushed the tag (`push-token` if provided, otherwise `github.token`).

---

## Commit Messages

Commit messages are generated from Changesets output unless overridden.

### `commit-style: normal` (default)

- **Single package**

    ```text
    Release `@technance/worphling@10.0.2`
    ```

- **Multiple packages**

    ```text
    Release packages

    - Released `@technance/worphling@12.3.1`
    - Released `@technance/code-style@1.0.0`
    ```

- **Fallback**

    ```text
    Release package(s)
    ```

### `commit-style: conventional`

- **Single package**

    ```text
    chore: release @technance/worphling@10.0.2
    ```

- **Multiple packages**

    ```text
    chore: release packages
    ```

If `commit-message` is provided, it takes precedence and disables auto generation.

---

## Example Workflow (Recommended)

```yaml
name: Release

on:
    push:
        branches:
            - main
    workflow_dispatch:

concurrency:
    group: release-${{ github.ref }}
    cancel-in-progress: false

jobs:
    release:
        if: github.actor != 'github-actions[bot]'
        runs-on: ubuntu-latest

        permissions:
            contents: write
            id-token: write

        env:
            GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}

        steps:
            - name: Run automated release
              uses: technance-foundation/github-actions/release@main
              with:
                  node-version: "24"
                  pnpm-version: "10.15.0"
                  push-token: ${{ secrets.RELEASE_PUSH_TOKEN }}
                  git-user-name: "technance-bot"
                  git-user-email: "technance-bot@users.noreply.github.com"
```

---

## How It Works (Step by Step)

1. Checkout repository
2. Configure git identity
3. Setup Node.js and pnpm
4. Verify required tools (`jq`)
5. Make sure npm supports trusted publishing, then authenticate npm installs (if `npm-token` is provided)
6. Detect pending Changesets (creates `release.json` and `release.filtered.json`)
    - Filters out ignored packages from `.changeset/config.json`
    - Filters out any `private: true` packages by scanning `package.json` files

7. Install dependencies and build
8. Run version bump (`version-command`)
9. If changes exist:
    - Generate commit message from the filtered release list
    - Commit and push changes (release artifacts are not committed)

10. Publish packages (`publish-command`)
11. Create and push git tags (from the filtered release list)
12. Create GitHub Releases for each tag, sourcing the body from the matching `CHANGELOG.md` section
13. Set outputs and clean up artifacts

---

## Notes and Limitations

- Performs a **direct push to main**
- Does **not** open PRs
- Assumes a standard Changesets setup
- Release metadata files (`release.json`, `release.filtered.json`) are **never committed**
- If tagging fails due to permissions, publish may still succeed
- To fully prevent private/internal packages from ever being versioned, also add them to `.changeset/config.json` `ignore`
