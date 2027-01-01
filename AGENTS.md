# AI Agent Guidelines

## Current State

- [EmDash](https://github.com/emdash-cms/emdash) CMS (Astro, `cloudflare:blog`
  template) on Cloudflare Workers with D1 (database) and R2 (media), Workers
  Free plan. Content lives in D1/R2, not in git.

- Tools come from `mise.toml` (Node.js, pnpm, fnox). Use the mise tasks,
  locally and in CI:

  ```bash
  mise run dev    # local site with hot reload, local D1/R2 (.cloudflare/state/)
  mise run build  # build production; MODE=preview builds the preview
  mise run deploy # deploy the last build (needs Cloudflare credentials)
  ```

- `deploy.yml` then runs `mise run encryption-key`: sets the Worker secret
  `EMDASH_ENCRYPTION_KEY` from the Actions secret `EMDASH_ENCRYPTION_KEY_PROD`
  or `_PREVIEW` (managed in `my-git-projects` OpenTofu from KeePassXC via SSM,
  never by hand). Two steps on purpose - a pull request must never get the
  production key.

- Local admin: `http://localhost:4321/_emdash/admin`. `mise run dev` sets
  `EMDASH_ENCRYPTION_KEY` to the preview key from AWS SSM
  (`fnox get EMDASH_ENCRYPTION_KEY_PREVIEW`, `fnox.toml`, profile `my-aws`).
  `cloudflare.config.ts` declares the
  secret only in `development` mode - `astro dev` passes it to the Worker
  only when declared, while `cf deploy` fails on a declared secret that is
  not set yet. Don't add a `.env` with the key. Generate keys only with
  `pnpm exec emdash secrets generate` (`emdash_enc_v1_` format).

- `fnox.toml` also has the Cloudflare token, account ID and production key
  for local deploys (stored in SSM by `opentofu/cloudflare-github` in
  `ruzickap/my-git-projects`). All secrets are `env = false` and named like
  the GitHub secrets - read them with `fnox get` / `fnox export <KEY>`.

- `.github/workflows/deploy.yml` is repo-specific (not synced): pull requests
  deploy the shared preview Worker `andytrip-xvx-cz-preview` to
  `https://andytrip-xvx-cz-preview.mylabs.workers.dev`, push to `main`
  deploys production `andytrip-xvx-cz` to `https://andytrip.xvx.cz`. The
  Cloudflare token is passed only to the deploy, encryption key and copy
  steps, never to install or build. Renovate pull requests
  (`chore/renovate/*`) get no preview: the token can also write production,
  so new dependency versions must not run with it before review. Don't
  remove that condition.

- The preview D1 and R2 are replaced with a copy of production on every
  preview deploy (`mise run copy-prod-to-preview`, `deploy.yml`). It keeps
  preview passkeys by email, then runs the PR migrations on the copy. D1
  export can't handle FTS5 tables, so the task exports the other tables and
  rebuilds the search index from the FTS insert triggers. Never make it
  write to production.

- Longer mise tasks live in `scripts/`; `mise.toml` only calls them. mise
  runs them from the repository root.
  - `test.sh` (`mise run test`, job `test` in `deploy.yml`) checks the
    Worker bundle size (`cf deploy --prebuilt --dry-run`, at most 3000 KiB
    gzip), then runs the build
    with `astro preview` on a throwaway local D1 (`PERSIST_STATE_DIR`, read
    by `astro.config.mjs`) seeded from `seed/seed.json`, then
    `smoke-test.sh`. It needs no Cloudflare credentials, so it is the only
    check that runs on Renovate pull requests - keep it that way.
  - `smoke-test.sh <BASE_URL>` checks HTTP status codes of the main pages;
    `deploy.yml` runs it against the preview or production after deploy.
  - `copy-prod-to-preview.ts` is TypeScript run directly by Node.js (type
    stripping, so only erasable syntax - no `enum` or `namespace`). It is
    in `tsconfig.json`, so `pnpm run typecheck` checks it.
  - `destroy.sh preview|production` (`destroy-preview`, `destroy-production`)
    must pass `shellcheck` and `shfmt` (as must the other `scripts/*.sh`).

- `cloudflare.config.ts` switches Worker, D1, R2 and `EMDASH_SITE_URL` by
  `--mode preview`. Do not add `LOADER` (Worker Loader) or `sandboxRunner`:
  they need the Workers Paid plan. `EMDASH_SITE_URL` is omitted in
  `development` mode, otherwise local passkeys would bind to the prod domain.

- Keep `pnpm` in `mise.toml` and `packageManager` in `package.json` in sync.
  `pnpm-workspace.yaml` is supply-chain hardening (build scripts allowlist,
  24 h release age) - don't loosen it.

- Don't use Bun: the `cf` CLI cannot load `cloudflare.config.ts` on Bun.

- Plugin settings live in D1, not in git: enter the `cloudflare-analytics`
  values (account ID, `CLOUDFLARE_WEB_ANALYTICS_SITE_TAG`,
  `CLOUDFLARE_WEB_ANALYTICS_API_TOKEN`) in the admin, read them with
  `fnox get <KEY>`. They and the Web Analytics beacon (auto-injected by
  Cloudflare on `andytrip.xvx.cz` only, not on the preview) come from
  `opentofu/cloudflare-github` in `my-git-projects`. Secret settings are
  encrypted with the production key, so on the preview copy they can't be
  decrypted.

- `@infinitnet/cookieless-analytics` (plugin plus its integration, after
  `emdash()`) counts visits itself: a first-party script, `POST /_/e`, data
  in the `ca_*` tables of the same D1.
  - Production only (`MODE=preview` builds leave it out): `workers.dev` has
    no WAF, so the public collect path there could spend the account's
    daily D1 rows written. `copy-prod-to-preview` skips `ca_*` tables and
    deletes the plugin's daily salts from the copy.
  - Keep the `*/15` cron (its background tasks) and the WAF rate limit
    rule on its ingest paths (`opentofu/cloudflare-github` in
    `my-git-projects`). Its settings `capacityProfile = small` (Workers
    Free write guard) and `logErrorPages = false` (writes outside the guard
    and the WAF rule) were written to production D1 before the first
    deploy - keep them.
  - It adds ~0.4 MiB gzip, so the Worker is close to the 3 MiB Free limit -
    `scripts/test.sh` fails above 3000 KiB gzip.

## EmDash Rules

- All content pages must be server-rendered (`output: "server"`). No
  `getStaticPaths()` for CMS content.
- Image fields are objects (`{ src, alt }`), not strings. Use
  `<Image image={...} />` from `"emdash/ui"`.
- `entry.id` is the slug (for URLs). `entry.data.id` is the database ULID
  (for API calls like `getEntryTerms`).
- Taxonomy names in queries must match the seed's `"name"` field exactly
  (e.g., `"category"` not `"categories"`).
- `src/` is kept identical to the EmDash `cloudflare:blog` template
  (`create-emdash` of the `emdash` version in `package.json`). Don't edit it,
  not even to fix a linter finding - MegaLinter doesn't lint or scan it.
- `package.json` is kept exactly as generated by `create-emdash` (2 spaces,
  no final newline), so MegaLinter skips Prettier for it. Don't reformat
  it.
- `emdash-env.d.ts` is generated (`npx emdash types`).
- Agent skills for EmDash are in `.agents/skills/` (`building-emdash-site`,
  `creating-plugins`, `emdash-cli`). Docs MCP:
  `https://docs.emdashcms.com/mcp`.

## Shared Files Are Synced - Edit Them Upstream

Almost every non-app file is copied here by multi-gitter from
`ruzickap/my-git-projects` (`gh-repo-defaults/my-defaults/`):
`.rumdl.toml`, `.checkov.yml`, `lychee.toml`, `SECURITY.md`, `.github/**`
(workflows except `deploy.yml`, `actionlint.yaml`, `CODEOWNERS`, issue
templates).

- Exception: `.mega-linter.yml` is repo-specific (kept by `checkout_files`
  in the `ruzickap/andytrip.xvx.cz)` case of the run script). It skips
  `.agents/`, `src/` and generated files (`pnpm-lock.yaml`,
  `emdash-env.d.ts`) and disables `jscpd` and `stylelint` for the EmDash
  template style.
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

- CI lint = MegaLinter **full image** (`oxsecurity/megalinter`, set by
  `megalinter_flavor all` in the multi-gitter run script case), run on every
  push to a non-`main` branch (skipped for `chore/renovate/*` and
  `release-please--*`). Run the same locally:

  ```bash
  npx mega-linter-runner
  ```

- JS/TS formatting is Prettier (`*_DEFAULT_STYLE: prettier`), not `standard`.
  `.prettierrc.json` (tabs, width 100) matches the EmDash template.

- `pnpm-workspace.yaml` `overrides` force fixed versions of vulnerable
  transitive dependencies (`css-what`, `domutils`, `parse5`) - remove them
  once upstream (`svgo`, `emdash`) depends on the fixed versions.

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
