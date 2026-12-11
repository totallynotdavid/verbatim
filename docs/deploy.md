# Deploy

A push to `master` deploys once `bun run check` passes. The `deploy` job in
[`ci.yml`](../.github/workflows/ci.yml) applies new migrations, then runs
`bun run deploy` in `apps/web`. It reads `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` from the repository's Actions secrets.

The Worker serves `verbatim.rising.sh` as a custom domain.
[`wrangler.jsonc`](../apps/web/wrangler.jsonc) names its D1 database, R2 bucket
and queue. Run every `wrangler` command on this page from `apps/web`.

Each deploy also serves the extension as `/verbatim-extension.zip` for loading
unpacked ([capture](capture.md#installing-from-the-site)). The store release is
separate ([Chrome Web Store](capture.md#chrome-web-store)).

## A new Cloudflare account

Create the resources once, then put the printed `database_id` in
`wrangler.jsonc`:

```sh
bunx wrangler d1 create verbatim
bunx wrangler r2 bucket create verbatim-audio
bunx wrangler queues create verbatim-jobs
```

## Secrets

Worker secrets are set once and survive every deploy:

```sh
openssl rand -hex 32 | bunx wrangler secret put SESSION_SECRET
bunx wrangler secret put GOOGLE_CLIENT_ID
bunx wrangler secret put GOOGLE_CLIENT_SECRET
```

The optional scoring secrets are in [scoring](scoring.md#setup).

Changing `SESSION_SECRET` signs everyone out.

## Google OAuth client

Create a Web application OAuth client in Google Cloud. Add the redirect URI
`https://<host>/auth/google/callback` for each host that serves the Worker, and
use its id and secret for `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Sign-in
asks for the `openid`, `email` and `profile` scopes.

## Migrations

`bun run db:migrate:remote` applies every migration in `apps/web/drizzle/` that
the database has not seen. CI runs it before each deploy.
