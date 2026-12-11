# Deploy

```sh
bunx wrangler d1 create verbatim          # prints the database_id
bunx wrangler r2 bucket create verbatim-audio
bunx wrangler queues create verbatim-jobs

D1_DATABASE_ID=<database_id> bun scripts/set-database-id.ts
bun run db:migrate:remote
bun run deploy
```

`wrangler.jsonc` holds the placeholder `REPLACE_WITH_DATABASE_ID`.
[`scripts/set-database-id.ts`](../scripts/set-database-id.ts) replaces it with
`D1_DATABASE_ID`; do not commit the result. The Worker serves
`verbatim.rising.sh` as a custom domain.

## Secrets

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

`bun run db:migrate:remote` applies every migration in `drizzle/` that the
database has not seen. Run it before `bun run deploy` when a change adds one.
