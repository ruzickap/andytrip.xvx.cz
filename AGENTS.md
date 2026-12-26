# AI Agent Guidelines

## Current State

- Intended stack (per `README.md`): [EmDash](https://github.com/emdash-cms/emdash)
  CMS on Cloudflare Workers for the site `andytrip.xvx.cz`.
- **No application code exists yet**: no `package.json`, `wrangler` config,
  build, or tests. Don't invent `npm`/`wrangler` commands. When you scaffold
  the app, add its real dev/build/test/deploy commands to this file.
- Everything else in the repo is shared tooling (lint, release, CI).

## Shared Files Are Synced - Edit Them Upstream

Almost every non-app file is copied here by multi-gitter from
`ruzickap/my-git-projects` (`gh-repo-defaults/my-defaults/`):
`.mega-linter.yml`, `.rumdl.toml`, `.checkov.yml`, `lychee.toml`,
`SECURITY.md`, `.github/**` (workflows, `actionlint.yaml`,
`CODEOWNERS`, issue templates).

- Local edits to these files are **overwritten** on the next sync run.
- To change one for all repos: edit it in `gh-repo-defaults/my-defaults/`.
- To keep a repo-specific version: add a
  `ruzickap/andytrip.xvx.cz)` case to
  `multi-gitter/multi-gitter-run-script.sh` in `my-git-projects` that calls
  `checkout_files <file>` (see other repos there for examples).
- `AGENTS.md` is never overwritten by the sync; keep it repo-specific.
- Action SHAs in synced workflows are bumped by the sync (`actions-up`);
  don't bump them by hand.

## Linting

- CI lint = MegaLinter **`documentation` flavor**, run on every push to a
  non-`main` branch (skipped for `chore/renovate/*` and
  `release-please--*`). Run the same locally:

  ```bash
  npx mega-linter-runner --flavor documentation
  ```

- **Gotcha:** the `documentation` flavor has no JavaScript/TypeScript linters,
  and `.mega-linter.yml` sets `FAIL_IF_MISSING_LINTER_IN_FLAVOR: true`.
  Expect CI to fail once EmDash/TS code lands, until the flavor is switched
  (e.g. `megalinter_flavor javascript` or `all`) in the multi-gitter run
  script case above. Editing `mega-linter.yml` here is reverted by the next
  sync.

- JS/TS formatting is Prettier (`*_DEFAULT_STYLE: prettier`), not `standard`.

- Markdown uses `rumdl` (`rumdl check .`, `rumdl fmt .`). Tables must use the
  `aligned-no-space` style (MD060); line length is not checked in code
  blocks.

- `bash`/`shell`/`sh` fences in **changed** `.md` files are concatenated into
  `bash_commands_from_md.sh` and run through shellcheck/shfmt. Every such
  block must be valid script: no `$` prompts, no command output. Use `text`
  or `console` fences for anything else. Don't commit
  `bash_commands_from_md.sh`.

## Releases

- `release-please` (`release-type: simple`) runs on push to `main` and owns
  `CHANGELOG.md` and `version.txt`. Don't edit them by hand; the version is
  derived from conventional commit types.
