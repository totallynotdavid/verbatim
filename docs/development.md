# Development

```sh
mise install                 # Bun and Node at the versions in mise.toml
bun install
cp apps/web/.dev.vars.example apps/web/.dev.vars   # then fill in the Google client
bun run --filter @verbatim/web db:migrate:local
bun run dev
```

`bun run dev` starts Vite with the Cloudflare plugin. The Worker, D1, R2 and the
Queue run locally in workerd, and their state lives in
`apps/web/.wrangler/state`. Delete that folder to start from an empty database.

## Packages

The repository is a Bun workspace of three packages
([architecture](architecture.md#packages)). Run a package's script with
`bun run --filter <name> <script>` or from inside its folder. Run `wrangler` and
`drizzle-kit` from `apps/web`, where their config lives.

## Local secrets

The Worker reads its secrets from `apps/web/.dev.vars`, which git ignores.
[`.dev.vars.example`](../apps/web/.dev.vars.example) lists every name.

| Name                                                             | Needed for                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                                                 | Signing the session cookie. Any long random string.                                           |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                       | Sign-in. The OAuth client must list `http://localhost:5173/auth/google/callback` as redirect. |
| `REPLICATE_API_TOKEN`, `SCORING_CALLBACK_SECRET`                 | Lesson analysis ([scoring](scoring.md#setup)).                                                |
| `OPENPRONOUNCE_URL`, `OPENPRONOUNCE_KEY`, `OPENPRONOUNCE_SECRET` | Retry scoring ([scoring](scoring.md#setup)).                                                  |

Lesson analysis needs Replicate to reach the Worker, so it does not finish on
`localhost`.

## Scripts

At the root:

| Command             | Does                                                         |
| ------------------- | ------------------------------------------------------------ |
| `bun run dev`       | The site and the Worker on `http://localhost:5173`.          |
| `bun run format`    | Formats code and Markdown with oxfmt.                        |
| `bun run lint`      | oxlint, with warnings as errors.                             |
| `bun run typecheck` | Every package's `typecheck`.                                 |
| `bun run test`      | Every package's tests.                                       |
| `bun run build`     | Every package's build.                                       |
| `bun run check`     | Format check, lint, typecheck, test and build. CI runs this. |

In `apps/web`:

| Command                    | Does                                                                   |
| -------------------------- | ---------------------------------------------------------------------- |
| `bun run build`            | Builds the SPA into `dist/client` and the Worker into `dist/verbatim`. |
| `bun run preview`          | Serves the build locally.                                              |
| `bun run db:generate`      | Writes a migration in `drizzle/` from `src/worker/db/schema.ts`.       |
| `bun run db:migrate:local` | Applies migrations to the local D1.                                    |
| `bun run types`            | Regenerates `worker-configuration.d.ts` from `wrangler.jsonc`.         |
| `bun run typecheck`        | `bun run types`, then tsc for the Worker and for the site.             |
| `bun run extension:zip`    | Builds the extension's site package and copies it into `dist/client`.  |

In `apps/extension`:

| Command             | Does                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------ |
| `bun run dev`       | Runs the extension in a Chrome that WXT opens, rebuilding on change.                 |
| `bun run build`     | Builds the extension into `.output/chrome-mv3`.                                      |
| `bun run zip`       | Builds the Chrome Web Store package ([capture](capture.md#chrome-web-store)).        |
| `bun run zip:site`  | Builds the package the site serves ([capture](capture.md#installing-from-the-site)). |
| `bun run typecheck` | Generates WXT's types, then runs tsc.                                                |

## The extension against a local site

The extension talks to `https://verbatim.rising.sh` unless built with
`WXT_WEB_ORIGIN` ([capture.md](capture.md#configuration)). For the local site:

```sh
WXT_WEB_ORIGIN=http://localhost:5173 bun run --filter @verbatim/extension build
```

Load `apps/extension/.output/chrome-mv3` as an unpacked extension in
`chrome://extensions`, then open `http://localhost:5173/connect`.

## Changing the schema

Edit [`src/worker/db/schema.ts`](../apps/web/src/worker/db/schema.ts), then run
`bun run db:generate` in `apps/web` and commit the new file in
`apps/web/drizzle/`. Never edit a migration by hand.

## Tests

The Worker tests in `apps/web/test` run inside workerd through
`@cloudflare/vitest-plugin`, against a real local D1, R2 and Queue. Each test
starts from an empty database and a fixed clock
([`test/setup.ts`](../apps/web/test/setup.ts)). Replicate, OpenPronounce and
Google are the only fakes: tests stub `fetch` for them.

Jobs go to a queue nothing consumes, so a test runs each job through the queue
handler itself ([`vitest.config.ts`](../apps/web/vitest.config.ts)). The
extension tests in `apps/extension/test` run in happy-dom.
