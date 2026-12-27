# Create and delete environments from the local repository

Normally GitHub Actions (`deploy.yml`) creates and updates both
environments: a pull request deploys the preview, a push to `main` deploys
production. This document shows how to do the same by hand from the local
repository, and how to delete an environment again.

| Environment | URL                                                  | Worker, D1, KV            | R2                              |
|-------------|------------------------------------------------------|---------------------------|---------------------------------|
| Preview     | <https://andytrip-xvx-cz-preview.mylabs.workers.dev> | `andytrip-xvx-cz-preview` | `andytrip-xvx-cz-preview-media` |
| Production  | <https://andytrip.xvx.cz>                            | `andytrip-xvx-cz`         | `andytrip-xvx-cz-media`         |

The first deploy creates everything (Worker, D1, R2, KV, the
`andytrip.xvx.cz` domain). Deleting removes all of it, including the
content and media.

## Before you start

Run everything from the repository root.

1. Install the tools (Node.js, pnpm, fnox):

   ```bash
   mise install
   ```

2. Export the andytrip Cloudflare token - the same one GitHub Actions
   uses. OpenTofu in `ruzickap/my-git-projects` (`opentofu/cloudflare-github`)
   stores it in AWS SSM and fnox (`fnox.toml`) reads it from there, so the
   AWS profile `my-aws` must work:

   ```bash
   eval "$(mise exec -- fnox export --format shell CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN)"
   ```

   The encryption keys below come from AWS SSM through fnox too.

## Preview

### Create or update the preview

```bash
export MODE=preview
mise run build
# cf deploy, then the database migrations (mise run migrate)
mise run deploy
EMDASH_ENCRYPTION_KEY=$(mise exec -- fnox get EMDASH_ENCRYPTION_KEY_PREVIEW) mise run encryption-key
# Replace the preview content with a copy of production (skipped until production exists)
mise run copy-prod-to-preview
```

Open <https://andytrip-xvx-cz-preview.mylabs.workers.dev/_emdash/admin>.
On an empty preview (production does not exist yet) finish the setup
wizard - the first visitor becomes the administrator.

The same happens on every push to a pull request, so usually just push.

### Delete the preview

```bash
mise run destroy-preview
```

It asks for a confirmation, then deletes the Worker, D1, R2 with all media
and KV. Passkeys registered on the preview are lost too. The next pull
request deploy (or the steps above) creates the preview again.

## Production

### Create or update production

Production should run what is on `main`. The simplest way is to run the
deploy workflow on `main` from GitHub:

```bash
gh workflow run deploy.yml --ref main
```

By hand from the local repository:

```bash
git switch main
git pull
export MODE=production
mise run build
mise run deploy
EMDASH_ENCRYPTION_KEY=$(mise exec -- fnox get EMDASH_ENCRYPTION_KEY_PROD) mise run encryption-key
```

After the first deploy open <https://andytrip.xvx.cz/_emdash/admin> right
away and finish the setup wizard - the first visitor becomes the
administrator.

### Delete production

> [!CAUTION]
> This deletes all production content and media for good. There is no
> backup: D1 Time Travel is deleted with the database, and
> `wrangler d1 export` can't export the EmDash search (FTS5) tables. The
> preview holds a copy of production from the last preview deploy - don't
> deploy the preview again if you need it.

```bash
mise run destroy-production
```

It asks for a confirmation, then deletes the Worker, D1, R2 with all media
and KV. Then check in the Cloudflare dashboard (`xvx.cz` > DNS > Records)
that the `andytrip.xvx.cz` record of the Worker custom domain is gone - the
andytrip token has no DNS permission to remove it. A push to `main` (or the
steps above) creates production again, empty.
