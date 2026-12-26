# andytrip.xvx.cz

[EmDash CMS](https://emdashcms.com/) site (blog template) running on
Cloudflare Workers with D1 and R2 (Workers Free plan).

- Production: <https://andytrip.xvx.cz> (deployed on push to `main`)
- Preview: <https://andytrip-xvx-cz-preview.mylabs.workers.dev> (deployed
  from every pull request, shared by all pull requests - after an EmDash
  upgrade is merged, rebase other open pull requests onto `main`, otherwise
  their preview deploy fails on the newer database migrations)
- Admin: `/_emdash/admin` on each of them

## Local development

Install [mise](https://mise.jdx.dev/), then:

```bash
mise install
mise run dev
```

Open <http://localhost:4321> and complete the setup wizard at
<http://localhost:4321/_emdash/admin>. Local data is stored in `.wrangler/`.

Other tasks:

```bash
mise run build # production build (MODE=preview for the preview Worker)
```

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
