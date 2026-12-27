# How this repository was built

This document explains, step by step, how the site was set up: which files
came from where, what was changed and why. It is meant for a person who
wants to understand the repository, not only use it (for daily use see
[README.md](../README.md)).

## The big picture

```mermaid
flowchart LR
  subgraph mgp["my-git-projects"]
    tofu["OpenTofu<br/>opentofu/cloudflare-github"]
    mg["multi-gitter<br/>gh-repo-defaults"]
  end

  subgraph repo["andytrip.xvx.cz (this repository)"]
    code["EmDash site<br/>src/, seed/, cloudflare.config.ts"]
    shared["linters, CI, SECURITY.md"]
    deploy["deploy.yml<br/>mise run build / deploy"]
  end

  local["laptop<br/>mise run dev<br/>localhost:4321"]

  subgraph cf["Cloudflare account (Workers Free plan)"]
    prod["Worker andytrip-xvx-cz<br/>andytrip.xvx.cz"]
    prodData[("D1 andytrip-xvx-cz<br/>R2 andytrip-xvx-cz-media")]
    prev["Worker andytrip-xvx-cz-preview<br/>andytrip-xvx-cz-preview.mylabs.workers.dev"]
    prevData[("D1 andytrip-xvx-cz-preview<br/>R2 andytrip-xvx-cz-preview-media")]
  end

  tofu -- "repository, secrets,<br/>Cloudflare API token" --> repo
  mg -- "copies shared files" --> shared
  code --> local
  code --> deploy
  deploy -- "pull request" --> prev
  deploy -- "push to main" --> prod
  prod --- prodData
  prev --- prevData

  classDef infra fill:#5c4ee5,stroke:#3b2fb0,color:#fff
  classDef site fill:#1f6feb,stroke:#0b4aa8,color:#fff
  classDef dev fill:#2da44e,stroke:#1a7f37,color:#fff
  classDef prodWorker fill:#f38020,stroke:#c2410c,color:#fff
  classDef prevWorker fill:#fbad41,stroke:#c2410c,color:#000
  classDef data fill:#fde68a,stroke:#b45309,color:#000

  class tofu,mg infra
  class code,shared,deploy site
  class local dev
  class prod prodWorker
  class prev prevWorker
  class prodData,prevData data

  style mgp fill:#ede9fe,stroke:#5c4ee5,color:#000
  style repo fill:#dbeafe,stroke:#1f6feb,color:#000
  style cf fill:#ffedd5,stroke:#f38020,color:#000
```

- **[EmDash](https://emdashcms.com/)** is the CMS (content management
  system, like WordPress). It is an [Astro](https://astro.build/) web app.
- **Cloudflare Worker** runs the app. **D1** is its database (SQLite),
  **R2** stores uploaded media (photos). Both are created automatically by
  the first deploy.
- **mise** installs the right Node.js, pnpm and fnox versions and runs the
  tasks (`mise run dev`, `build`, `deploy`), the same way locally and in CI.

## Step 1 - GitHub repository and Cloudflare token (OpenTofu)

Done in `ruzickap/my-git-projects`, module `opentofu/cloudflare-github`
(pull request ruzickap/my-git-projects#517):

- `github-repositories.tf` - the `ruzickap/andytrip.xvx.cz` repository with
  Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (later
  also `EMDASH_ENCRYPTION_KEY_PROD` / `_PREVIEW`, pull request
  ruzickap/my-git-projects#519 - see [Step 6](#step-6---manual-steps-outside-git)).
- `cloudflare_account_token.tf` - a deploy token only for this site:
  - account: Workers Scripts, D1, Workers R2 Storage, Workers KV Storage
    (write), Account Settings (read)
  - zone `xvx.cz` only: Workers Routes (write), Zone (read)
  - no DNS Write: a Workers Custom Domain creates its own DNS record, and a
    leaked token with DNS Write could change any `xvx.cz` record (e.g. MX)

Nothing about the site itself (Worker, D1, R2, domain) is in OpenTofu - the
deploy creates those.

## Step 2 - scaffolding the EmDash site

The application code comes from the official EmDash template
`cloudflare:blog`. It was generated in a temporary directory first, so it
could be inspected before copying:

```bash
npx create-emdash@latest andytrip --template cloudflare:blog --pm pnpm \
  --no-install --no-sandboxed-plugins --yes
```

- `--pm pnpm` - pnpm brings supply-chain hardening (`pnpm-workspace.yaml`).
- `--no-sandboxed-plugins` - sandboxed plugins need Worker Loader, which is
  only on the Workers Paid plan.

Copied into the repository: `src/`, `seed/`, `astro.config.mjs`,
`cloudflare.config.ts`, `package.json`, `pnpm-workspace.yaml`,
`tsconfig.json`, `emdash-env.d.ts`, `.gitignore`, `.agents/skills/`.

Not copied: the template `LICENSE` and `README.md` (the repository has its
own), the template `AGENTS.md` (its useful rules were merged into ours), and
editor configs `.claude/`, `.cursor/`, `.vscode/`, `.mcp.json`.

`.env` with a generated `EMDASH_ENCRYPTION_KEY` was also created. Its key
became the preview key (see [Step 6](#step-6---manual-steps-outside-git))
and the file was removed - local development now gets the key through fnox.

## Step 3 - changes to the template

| File                           | Change                                                                                                                                                                      | Why                                                    |
|--------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------|--------------------------------------------------------|
| `cloudflare.config.ts`         | Worker, D1 and R2 names, `andytrip.xvx.cz` domain, `--mode preview` for a second Worker on workers.dev, `EMDASH_SITE_URL`                                                   | separate production and preview with their own data    |
| `astro.config.mjs`             | `migrations: { runtime: "check", dev: "auto" }`                                                                                                                             | see [Problem 1](#problem-1---the-preview-returned-503) |
| `mise.toml`                    | new: pinned Node.js, pnpm and fnox, tasks `install`, `dev`, `build`, `deploy`, `migrate`, `encryption-key`, `destroy-preview`, `destroy-production`, `copy-prod-to-preview` | one way to build, locally and in CI                    |
| `scripts/`                     | new: `copy-prod-to-preview.ts`, `destroy.sh` (longer mise tasks)                                                                                                            | readable and linted outside `mise.toml`                |
| `fnox.toml`                    | new: local encryption keys and Cloudflare token from AWS SSM                                                                                                                | no key in a `.env` file                                |
| `tsconfig.json`                | `scripts` added to `include`                                                                                                                                                | `astro check` type-checks the scripts too              |
| `.github/workflows/deploy.yml` | new: build, deploy, encryption key and preview content through mise                                                                                                         | preview for pull requests, production on `main`        |
| `pnpm-workspace.yaml`          | `overrides` for 4 packages                                                                                                                                                  | see [Problem 2](#problem-2---vulnerable-dependencies)  |
| `.prettierrc.json`             | new: tabs, width 100                                                                                                                                                        | the template style, so Prettier does not reformat it   |
| `src/pages/*`                  | query errors are thrown, home "View all" link                                                                                                                               | bugs found by the Copilot review                       |
| `README.md`, `AGENTS.md`       | rewritten                                                                                                                                                                   | how to use and change the site                         |

### Production and preview (`cloudflare.config.ts`)

The config is a function of the build mode:

- default (`production`): Worker `andytrip-xvx-cz` on `andytrip.xvx.cz`
  only (no workers.dev URL)
- `--mode preview`: Worker `andytrip-xvx-cz-preview` on
  `https://andytrip-xvx-cz-preview.mylabs.workers.dev` (`mylabs` is the
  account's workers.dev subdomain, read from the Cloudflare API)

Each has its own D1 and R2, so testing on the preview never touches
production content - every preview deploy copies production into the
preview (`mise run copy-prod-to-preview`). `EMDASH_SITE_URL` tells EmDash
its public address - the setup wizard and passkeys (password-less login
keys) are bound to it. It is left out for local `mise run dev`, otherwise
local login would be bound to the production domain.

### The deploy workflow (`deploy.yml`)

1. `jdx/mise-action` installs the tools from `mise.toml`.
2. `mise run build` installs dependencies and builds (`MODE=preview` for
   pull requests).
3. `mise run deploy` runs `cf deploy`, then `mise run migrate`.
4. `mise run encryption-key` sets `EMDASH_ENCRYPTION_KEY` on the Worker - a
   separate step for preview and production, so a pull request never gets
   the production key.
5. Pull requests only: `mise run copy-prod-to-preview` replaces the preview
   content with a copy of production (skipped until production exists).

Only steps 3-5 get the Cloudflare token, install and build don't.

The GitHub environment (`preview` / `production`) adds a "View deployment"
link to the pull request. Pull requests from forks are skipped (they get no
secrets).

## Step 4 - problems found and how they were fixed

### Problem 1 - the preview returned 503

The first preview deploy worked, but every page returned `503 Database
migrations are required`.

- Cause: EmDash creates its database tables (migrations) on the first
  request. On the Workers Free plan a request may use only 10 ms of CPU, so
  Cloudflare stopped the Worker after 97 of 102 migrations, and the
  migration lock stayed held.
- One-time repair: the lock was taken over and the rest applied from the
  laptop with `emdash migrate --take-over-lock`.
- Permanent fix: deployed Workers only check migrations
  (`runtime: "check"`), and `mise run migrate` applies them after every
  deploy through the D1 API, where no CPU limit applies.

### Problem 2 - vulnerable dependencies

Trivy, grype and osv-scanner found 3 high and 7 medium issues (denial of
service) in `css-what`, `domutils` and `parse5`. They are not used directly:
`astro` > `svgo` and `emdash` > `@emdash-cms/gutenberg-to-portable-text`
pin old versions. `overrides` in `pnpm-workspace.yaml` force the fixed
versions. The build, the dev server, svgo and the WordPress-to-EmDash
conversion were tested with them. Remove the overrides once the upstream
packages depend on fixed versions.

### Problem 3 - local `mise run preview` could not log in

The build is made for the deployed site URL, so setup and login cannot work
on `localhost`. The task was removed - use `mise run dev` locally.

### Problem 4 - the shared preview database

All pull requests deploy to the same preview Worker and database. A pull
request with an older EmDash could not migrate a database already migrated
by a newer one. Fixed by `mise run copy-prod-to-preview`: every preview
deploy replaces the preview D1 and R2 with a copy of production (the same
EmDash version as `main`) and runs the pull request migrations on it. D1
can't export databases with FTS5 search tables, so the task exports all
other tables and rebuilds the search index from its triggers.

## Step 5 - linting

The full MegaLinter image found about a hundred issues, almost all in code that
is not ours. `.mega-linter.yml` was adjusted only for this repository:

- skip `.agents/` (agent skill docs shipped by the scaffolder) and generated
  files (`pnpm-lock.yaml`, `emdash-env.d.ts`)
- disable `jscpd` (copy-paste detector) and `stylelint`: the template
  repeats markup on purpose and uses its own CSS style
- disable `ts-standard`: TypeScript is formatted by Prettier instead

The shared workflow also checks shell examples from every changed Markdown
file, before MegaLinter and outside its exclusions. It fails on the
`.agents/` docs only in a pull request that changes them (the initial
import and skill updates) - that is accepted, no exception is added.

The link checker (lychee) fails until the first production deploy, because
`https://andytrip.xvx.cz` does not exist before it.

## Step 6 - manual steps outside git

- Preview D1: migration lock taken over once (Problem 1).
- `EMDASH_ENCRYPTION_KEY` (encrypts EmDash plugin secrets): the production
  key was generated with `emdash secrets generate` and the preview key taken
  from the scaffolder's `.env`; both were stored in KeePassXC (group
  `aws-ssm-parameter-store`) and synced to AWS SSM by `opentofu/aws`.
  `opentofu/cloudflare-github` passes them to GitHub Actions secrets and
  `deploy.yml` sets them on the Workers. Local `mise run dev` reads the
  preview key from SSM with fnox (`fnox.toml`).

Still to do after the first production deploy: finish the setup wizard on
`https://andytrip.xvx.cz/_emdash/admin` - the first visitor becomes the
administrator.

## Updating from a newer EmDash template

To see what a newer template changed, scaffold it again into a temporary
directory (Step 2) and compare it with this repository, keeping the changes
from Step 3. EmDash itself is updated by Renovate in `package.json`.
