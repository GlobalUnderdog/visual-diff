# Visual Diff

Open the eight homepage section stories in Storybook with:

```sh
pnpm --dir apps/marketing storybook
```

`pnpm visual-diff` compares Storybook screenshots by story ID. After pushing a
PR branch, run it to post one PR comment with changed pixels highlighted in
green. Expand each comparison to see the original before and after screenshots
side by side. An added or removed story gets the available image.

```sh
pnpm visual-diff
pnpm visual-diff --dry-run
pnpm visual-diff --base <ref> --head <ref> --dry-run --out /tmp/visual-diff
```

The default comparison is the committed head against its merge-base with
`origin/main`. A revision that predates Storybook has an empty story set, so
the first report shows all eight stories as added. The script builds and
captures both revisions concurrently using separate worktrees and 1280 × 800
Chromium contexts with reduced motion. Capture and build caches live under
`~/.cache/mockatoo-visual-diff/`. Use `--no-cache` to refresh screenshots.

Coverage is the default state of each homepage section. The story screenshots
exclude page layout between sections, generated docs, and interaction states.

Published images live on the `visual-diffs` branch. Private-repo images require
access to the repository. If a process was killed and left a cache lock behind,
check that it has stopped before removing the lock file named in the error.
