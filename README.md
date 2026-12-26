# andytrip.xvx.cz

[EmDash CMS](https://emdashcms.com/) site (blog template) running on
Cloudflare Workers with D1 and R2 (Workers Free plan).

- Production: <https://andytrip.xvx.cz> (deployed on push to `main`)
- Preview: <https://andytrip-xvx-cz-preview.mylabs.workers.dev> (deployed
  from every pull request, shared by all pull requests - after an EmDash
  upgrade is merged, rebase other open pull requests onto `main`, otherwise
  their preview deploy fails on the newer database migrations)
- Admin: `/_emdash/admin` on each of them

How the repository was set up and why: [docs/how-this-was-built.md](docs/how-this-was-built.md).

## Architecture

Production and preview are two separate Cloudflare Workers built from the
same code. Each has its own database (D1), media storage (R2) and admin, so
testing on the preview never touches the production content.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 400}}}%%
flowchart TB
  visitor(["Visitor"])
  editor(["Editor"])

  subgraph gh["GitHub Actions - deploy.yml (mise)"]
    prMerge["push to main<br/>mise run build + deploy"]
    prOpen["pull request<br/>MODE=preview mise run build + deploy"]
  end

  subgraph prod["Production - https://andytrip.xvx.cz"]
    prodW["Worker andytrip-xvx-cz<br/>EmDash (Astro, server-rendered)<br/>admin: /_emdash/admin"]
    prodD1[("D1 andytrip-xvx-cz<br/>posts, pages, users, settings")]
    prodR2[("R2 andytrip-xvx-cz-media<br/>photos, uploads")]
    prodKV[("KV SESSION<br/>login sessions")]
    prodDO["Durable Object EmDashRoom<br/>co-editing"]
    prodCron["Cron * * * * *<br/>scheduled publishing"]
  end

  subgraph prev["Preview - https://andytrip-xvx-cz-preview.mylabs.workers.dev"]
    prevW["Worker andytrip-xvx-cz-preview<br/>EmDash (Astro, server-rendered)<br/>admin: /_emdash/admin"]
    prevD1[("D1 andytrip-xvx-cz-preview")]
    prevR2[("R2 andytrip-xvx-cz-preview-media")]
    prevKV[("KV SESSION")]
    prevDO["Durable Object EmDashRoom"]
    prevCron["Cron * * * * *"]
  end

  visitor -- "HTTPS, custom domain" --> prodW
  editor -- "admin" --> prodW
  editor -- "test a pull request" --> prevW

  prMerge -- "cf deploy + emdash migrate" --> prodW
  prOpen -- "cf deploy + emdash migrate" --> prevW

  prodW --- prodD1 & prodR2 & prodKV & prodDO
  prodCron --> prodW
  prevW --- prevD1 & prevR2 & prevKV & prevDO
  prevCron --> prevW

  classDef user fill:#2da44e,stroke:#1a7f37,color:#fff
  classDef ci fill:#1f6feb,stroke:#0b4aa8,color:#fff
  classDef prodWorker fill:#f38020,stroke:#c2410c,color:#fff
  classDef prevWorker fill:#fbad41,stroke:#c2410c,color:#000
  classDef data fill:#fde68a,stroke:#b45309,color:#000
  classDef extra fill:#e5e7eb,stroke:#6b7280,color:#000

  class visitor,editor user
  class prMerge,prOpen ci
  class prodW prodWorker
  class prevW prevWorker
  class prodD1,prodR2,prodKV,prevD1,prevR2,prevKV data
  class prodDO,prodCron,prevDO,prevCron extra

  style gh fill:#dbeafe,stroke:#1f6feb,color:#000
  style prod fill:#ffedd5,stroke:#f38020,color:#000
  style prev fill:#fef3c7,stroke:#fbad41,color:#000
```

- Deploys run only from GitHub Actions: a pull request updates the preview,
  a merge to `main` updates production. Database migrations run right after
  each deploy (`mise run migrate`).
- The preview is shared by all pull requests - the last deployed one wins.
- `mise run dev` runs the same Worker locally with local D1, R2 and KV in
  `.cloudflare/state/` (see [Local development](#local-development)).

## Local development

Install [mise](https://mise.jdx.dev/), then:

```bash
mise install
mise run dev
```

Open <http://localhost:4321> and complete the setup wizard at
<http://localhost:4321/_emdash/admin>. Local data (D1, R2, KV) is stored in
`.cloudflare/state/` - delete it to start over with an empty site.

Other tasks:

```bash
mise run build # production build (MODE=preview for the preview Worker)
```

## Directory structure

```text
.
├── src/
│   ├── pages/              # routes, all server-rendered from D1
│   │   ├── index.astro     # home: featured post + latest posts
│   │   ├── posts/          # post list (/posts) and post detail (/posts/<slug>)
│   │   ├── pages/          # static pages (/pages/<slug>)
│   │   ├── category/       # posts in a category (/category/<slug>)
│   │   ├── tag/            # posts with a tag (/tag/<slug>)
│   │   ├── search.astro    # full-text search (/search)
│   │   ├── rss.xml.ts      # RSS feed (/rss.xml)
│   │   └── 404.astro       # not found page
│   ├── layouts/Base.astro  # page frame: header, menus, footer, SEO
│   ├── components/         # PostCard, Byline, Pagination
│   ├── styles/             # design tokens, theme and article (prose) CSS
│   ├── utils/              # date locale, reading time, site title
│   ├── live.config.ts      # EmDash content loader (boilerplate)
│   └── worker.ts           # Cloudflare Worker entry point (EmDash)
├── seed/seed.json          # content model (collections, fields, taxonomies,
│                           # menus) and sample content for the setup wizard
├── astro.config.mjs        # Astro + EmDash: D1 database, R2 media, migrations
├── cloudflare.config.ts    # Workers, D1, R2, domains; production / preview
├── mise.toml               # tools (Node.js, pnpm) and tasks (dev, build, ...)
├── package.json            # dependencies (pnpm-lock.yaml)
├── pnpm-workspace.yaml     # pnpm supply-chain hardening and overrides
├── emdash-env.d.ts         # generated TypeScript types of the content model
├── .github/workflows/      # deploy.yml (preview / production) + shared CI
├── docs/                   # how this repository was built and why
├── .agents/skills/         # EmDash agent skills from the scaffolder
├── AGENTS.md               # notes for AI agents working on this repository
└── .env                    # local EMDASH_ENCRYPTION_KEY (gitignored)
```

Generated locally and gitignored: `node_modules/`, `.astro/`,
`.emdash/migrations.json` (migration manifest from the build),
`.cloudflare/` (`output/` is the build, `state/` the local data).

The site content (posts, pages, media) is not in git - it lives in D1 and R2
and is edited in the admin.

## First deployment

The first visitor to finish the setup wizard becomes the administrator.
Open `/_emdash/admin` right after the first production deploy (and after
the first preview deploy) and finish the setup.

Set `EMDASH_ENCRYPTION_KEY` once per Worker - EmDash encrypts plugin
secrets (e.g. SMTP password) with it. Keep the production value in
KeePassXC: without it the stored plugin secrets can't be decrypted. The
preview Worker uses the key from the local `.env`. With
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set:

```bash
# New production key - save it to KeePassXC first
openssl rand -base64 32
pnpm exec cf workers secrets update EMDASH_ENCRYPTION_KEY
pnpm exec cf workers secrets update EMDASH_ENCRYPTION_KEY --mode preview
```
