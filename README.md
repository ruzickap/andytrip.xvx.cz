# andytrip.xvx.cz

[EmDash CMS](https://emdashcms.com/) site (blog template) running on
Cloudflare Workers with D1 and R2 (Workers Free plan).

- Production: <https://andytrip.xvx.cz> (deployed on push to `main`)
- Preview: <https://andytrip-xvx-cz-preview.mylabs.workers.dev> (deployed
  from every pull request except Renovate ones, shared by all pull
  requests; every deploy
  replaces its content with a copy of production - see
  [Preview content](#preview-content))
- Admin: `/_emdash/admin` on each of them

How the repository was set up and why: [docs/how-this-was-built.md](docs/how-this-was-built.md).

## Local development

Install [mise](https://mise.jdx.dev/), then:

```bash
mise install
mise run dev
```

Open <http://localhost:4321> and complete the setup wizard at
<http://localhost:4321/_emdash/admin>. Local data (D1, R2, KV) is stored in
`.cloudflare/state/` - delete it to start over with an empty site.

`mise run dev` gets `EMDASH_ENCRYPTION_KEY` (the preview key) from AWS SSM
through [fnox](https://fnox.jdx.dev/) (`fnox.toml`), so it needs the AWS
profile `my-aws`.

Other tasks:

```bash
mise run build # production build (MODE=preview for the preview Worker)
mise run test  # typecheck, build, smoke test on a local D1 seeded from seed/
mise run smoke-test https://andytrip.xvx.cz # check a running site
```

To create or delete the preview or production by hand from the local
repository (`mise run destroy-preview`, `mise run destroy-production`), see
[docs/create-and-delete-environments.md](docs/create-and-delete-environments.md).

## Directory structure

```text
.
├── .agents/skills/         # EmDash agent skills from the scaffolder
├── .github/workflows/      # deploy.yml (preview / production) + shared CI
├── docs/                   # how it was built, create and delete environments
├── scripts/                # longer mise tasks: copy-prod-to-preview, destroy-*,
│                           # test (local smoke test), smoke-test
├── seed/seed.json          # content model (collections, fields, taxonomies,
│                           # menus) and sample content for the setup wizard
├── src/
│   ├── components/         # PostCard, Byline, Pagination
│   ├── layouts/Base.astro  # page frame: header, menus, footer, SEO
│   ├── pages/              # routes, all server-rendered from D1
│   │   ├── category/       # posts in a category (/category/<slug>)
│   │   ├── pages/          # static pages (/pages/<slug>)
│   │   ├── posts/          # post list (/posts) and post detail (/posts/<slug>)
│   │   ├── tag/            # posts with a tag (/tag/<slug>)
│   │   ├── 404.astro       # not found page
│   │   ├── index.astro     # home: featured post + latest posts
│   │   ├── rss.xml.ts      # RSS feed (/rss.xml)
│   │   └── search.astro    # full-text search (/search)
│   ├── styles/             # design tokens, theme and article (prose) CSS
│   ├── utils/              # date locale, reading time, site title
│   ├── live.config.ts      # EmDash content loader (boilerplate)
│   └── worker.ts           # Cloudflare Worker entry point (EmDash)
├── AGENTS.md               # notes for AI agents working on this repository
├── astro.config.mjs        # Astro + EmDash: D1 database, R2 media, migrations
├── cloudflare.config.ts    # Workers, D1, R2, domains; production / preview
├── emdash-env.d.ts         # generated TypeScript types of the content model
├── fnox.toml               # local secrets from AWS SSM: encryption keys, Cloudflare token
├── mise.toml               # tools (Node.js, pnpm, fnox) and tasks (dev, build, ...)
├── package.json            # dependencies (pnpm-lock.yaml)
└── pnpm-workspace.yaml     # pnpm supply-chain hardening and overrides
```

Generated locally and gitignored: `node_modules/`, `.astro/`,
`.emdash/migrations.json` (migration manifest from the build),
`.cloudflare/` (`output/` is the build, `state/` the local data).

The site content (posts, pages, media) is not in git - it lives in D1 and R2
and is edited in the admin.

## Architecture

Production and preview are two separate Cloudflare Workers built from the
same code. Each has its own database (D1), media storage (R2) and admin, so
testing on the preview never touches the production content - the preview
only gets a copy of it.

### Production - <https://andytrip.xvx.cz>

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  visitor(["Visitor"])
  editor(["Editor"])
  ci["GitHub Actions - deploy.yml<br/>push to main: mise run build + deploy"]

  subgraph prod["Cloudflare - https://andytrip.xvx.cz"]
    worker["Worker andytrip-xvx-cz<br/>EmDash (Astro, server-rendered)<br/>admin: /_emdash/admin"]
    d1[("D1 andytrip-xvx-cz<br/>posts, pages, users, settings")]
    r2[("R2 andytrip-xvx-cz-media<br/>photos, uploads")]
    kv[("KV SESSION<br/>login sessions")]
    room["Durable Object EmDashRoom<br/>co-editing"]
    cron["Cron * * * * *<br/>scheduled publishing"]
  end

  visitor -- "HTTPS, custom domain" --> worker
  editor -- "admin" --> worker
  ci -- "cf deploy + emdash migrate" --> worker
  cron --> worker
  worker --- d1 & r2 & kv & room

  classDef user fill:#2da44e,stroke:#1a7f37,color:#fff
  classDef deploy fill:#1f6feb,stroke:#0b4aa8,color:#fff
  classDef app fill:#f38020,stroke:#c2410c,color:#fff
  classDef data fill:#fde68a,stroke:#b45309,color:#000
  classDef extra fill:#e5e7eb,stroke:#6b7280,color:#000

  class visitor,editor user
  class ci deploy
  class worker app
  class d1,r2,kv data
  class room,cron extra

  style prod fill:#ffedd5,stroke:#f38020,color:#000
```

Open in the Cloudflare dashboard (diagrams on GitHub are not clickable):

| Object                                          | Link                                                                                                          |
|-------------------------------------------------|---------------------------------------------------------------------------------------------------------------|
| Worker `andytrip-xvx-cz` (logs, settings, cron) | [andytrip-xvx-cz](https://dash.cloudflare.com/?to=/:account/workers/services/view/andytrip-xvx-cz/production) |
| D1 `andytrip-xvx-cz`                            | [D1 databases](https://dash.cloudflare.com/?to=/:account/workers/d1)                                          |
| R2 `andytrip-xvx-cz-media`                      | [andytrip-xvx-cz-media](https://dash.cloudflare.com/?to=/:account/r2/default/buckets/andytrip-xvx-cz-media)   |
| KV `SESSION`                                    | [KV namespaces](https://dash.cloudflare.com/?to=/:account/workers/kv/namespaces)                              |
| Durable Object `EmDashRoom`                     | [Durable Objects](https://dash.cloudflare.com/?to=/:account/workers/durable-objects)                          |
| GitHub Actions `deploy.yml`                     | [deploy runs](https://github.com/ruzickap/andytrip.xvx.cz/actions/workflows/deploy.yml)                       |

### Preview - <https://andytrip-xvx-cz-preview.mylabs.workers.dev>

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  editor(["Editor"])
  ci["GitHub Actions - deploy.yml<br/>pull request: MODE=preview mise run build + deploy"]

  subgraph prev["Cloudflare - https://andytrip-xvx-cz-preview.mylabs.workers.dev"]
    worker["Worker andytrip-xvx-cz-preview<br/>EmDash (Astro, server-rendered)<br/>admin: /_emdash/admin"]
    d1[("D1 andytrip-xvx-cz-preview<br/>copy of production")]
    r2[("R2 andytrip-xvx-cz-preview-media<br/>copy of production media")]
    kv[("KV SESSION<br/>login sessions")]
    room["Durable Object EmDashRoom<br/>co-editing"]
    cron["Cron * * * * *<br/>scheduled publishing"]
  end

  prodData[("Production D1 andytrip-xvx-cz<br/>R2 andytrip-xvx-cz-media")]

  editor -- "test a pull request" --> worker
  ci -- "cf deploy + emdash migrate" --> worker
  prodData -. "mise run copy-prod-to-preview<br/>(read-only copy on every deploy)" .-> d1 & r2
  cron --> worker
  worker --- d1 & r2 & kv & room

  classDef user fill:#2da44e,stroke:#1a7f37,color:#fff
  classDef deploy fill:#1f6feb,stroke:#0b4aa8,color:#fff
  classDef app fill:#fbad41,stroke:#c2410c,color:#000
  classDef data fill:#fde68a,stroke:#b45309,color:#000
  classDef extra fill:#e5e7eb,stroke:#6b7280,color:#000
  classDef prodSource fill:#f38020,stroke:#c2410c,color:#fff

  class editor user
  class ci deploy
  class worker app
  class d1,r2,kv data
  class prodData prodSource
  class room,cron extra

  style prev fill:#fef3c7,stroke:#fbad41,color:#000
```

Open in the Cloudflare dashboard (diagrams on GitHub are not clickable):

| Object                                                  | Link                                                                                                                          |
|---------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| Worker `andytrip-xvx-cz-preview` (logs, settings, cron) | [andytrip-xvx-cz-preview](https://dash.cloudflare.com/?to=/:account/workers/services/view/andytrip-xvx-cz-preview/production) |
| D1 `andytrip-xvx-cz-preview`                            | [D1 databases](https://dash.cloudflare.com/?to=/:account/workers/d1)                                                          |
| R2 `andytrip-xvx-cz-preview-media`                      | [andytrip-xvx-cz-preview-media](https://dash.cloudflare.com/?to=/:account/r2/default/buckets/andytrip-xvx-cz-preview-media)   |
| KV `SESSION`                                            | [KV namespaces](https://dash.cloudflare.com/?to=/:account/workers/kv/namespaces)                                              |
| Durable Object `EmDashRoom`                             | [Durable Objects](https://dash.cloudflare.com/?to=/:account/workers/durable-objects)                                          |
| GitHub Actions `deploy.yml`                             | [deploy runs](https://github.com/ruzickap/andytrip.xvx.cz/actions/workflows/deploy.yml)                                       |

- Deploys normally run from GitHub Actions: a pull request updates the
  preview, a merge to `main` updates production. Database migrations run
  right after each deploy (`mise run migrate`). By hand: see
  [docs/create-and-delete-environments.md](docs/create-and-delete-environments.md).
- The preview is shared by all pull requests - the last deployed one wins.
- `mise run dev` runs the same Worker locally with local D1, R2 and KV in
  `.cloudflare/state/` (see [Local development](#local-development)).

### Preview content

Every preview deploy replaces the preview content with a copy of production
(`mise run copy-prod-to-preview`, skipped until production exists):

- D1: all tables are copied, then the migrations of the pull request run on
  top - an EmDash upgrade is tested on the real production data.
- R2: media that differ are copied, media missing in production are deleted.
- Production is only read. Changes made in the preview admin are lost on
  the next preview deploy.
- Login: production passkeys work only on `andytrip.xvx.cz`. Passkeys
  registered on the preview are kept for users with the same email, so
  register one in the preview admin once (`mise run destroy-preview` removes
  them).
- Plugin secrets (e.g. SMTP password) are encrypted with the production key
  and can't be read on the preview.
- The production export briefly blocks production database queries (a few
  seconds for a small blog).

## First deployment

The first visitor to finish the setup wizard becomes the administrator.
Open `/_emdash/admin` right after the first production deploy (and after
the first preview deploy) and finish the setup.

`EMDASH_ENCRYPTION_KEY` (encrypts EmDash plugin secrets, e.g. an SMTP
password) is set on the Worker automatically by every deploy
(`mise run encryption-key`). The values live in KeePassXC (group
`aws-ssm-parameter-store`, entries `andytrip_emdash_encryption_key_prod` /
`_preview`), go through AWS SSM
`/github/ruzickap/andytrip.xvx.cz/actions-secrets/EMDASH_ENCRYPTION_KEY_*` and
`ruzickap/my-git-projects` OpenTofu to the GitHub Actions secrets
`EMDASH_ENCRYPTION_KEY_PROD` / `EMDASH_ENCRYPTION_KEY_PREVIEW`. Never change
the production key: stored plugin secrets can't be decrypted without it.
The preview key is also used by the local `mise run dev`.
Generate a key only with `pnpm exec emdash secrets generate` - EmDash needs
the `emdash_enc_v1_` format.
