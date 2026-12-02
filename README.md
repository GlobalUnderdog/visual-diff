# Visual Diff

Visual Diff compares Storybook screenshots by story ID across two Git
revisions. It can write a local Markdown report or post a comment on a GitHub
pull request. The report includes before and after screenshots and highlights
changed pixels in green.

## Install

From your Storybook project's repository, with Node.js 22 or newer and Git:

```sh
pnpm add -D github:GlobalUnderdog/visual-diff
pnpm exec visual-diff --install-browser
```

With npm, use `npm install -D github:GlobalUnderdog/visual-diff` and
`npx visual-diff --install-browser`.

On a Linux runner that needs Chromium system libraries, use
`pnpm exec visual-diff --install-browser --with-deps`.

## Compare stories

```sh
pnpm exec visual-diff --dry-run --out ./visual-diff-report
```

By default, Visual Diff compares committed `HEAD` with its merge base against
`origin/main`. Use `--base <ref>` and `--head <ref>` to choose revisions.
It installs dependencies and builds each revision in a separate Git worktree.
The build must produce a static Storybook with `index.json` and `iframe.html`.

| Flag | Default |
| --- | --- |
| `--storybook-config <path>` | `.storybook`, a tracked directory or config file used to detect Storybook at each revision |
| `--storybook-output <dir>` | `storybook-static` |
| `--install-command <command>` | `npm ci`. Pass `--install-command ''` to skip installation. |
| `--build-command <command>` | `npm run build-storybook` |
| `--story-selector <selector>` | `#storybook-root` |
| `--watch <paths...>` | Capture whenever any tracked files differ. Use trailing slashes for directory prefixes. |

Paths in these flags are relative to the Git root. The install and build
commands run in the shell from the root of each worktree. For example, in a
pnpm workspace with Storybook under `apps/web`:

```sh
pnpm exec visual-diff --dry-run --out ./visual-diff-report \
  --storybook-config apps/web/.storybook \
  --storybook-output apps/web/dist/storybook \
  --install-command 'pnpm install --frozen-lockfile' \
  --build-command 'pnpm --dir apps/web build-storybook'
```

To publish, push your branch, open a pull request, and rerun without
`--dry-run` using an authenticated GitHub CLI (`gh`). Visual Diff pushes
images to the repository's `visual-diffs` branch and creates or updates one
PR comment. Pass `--pr <number>` to select the pull request explicitly.

Use `--no-cache` to refresh screenshots. Run `visual-diff --help` for all
options.
