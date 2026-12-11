# Development

```sh
mise install                 # Bun and Node at the versions in mise.toml
bun install
cp .dev.vars.example .dev.vars   # then fill in the Google client
bun run db:migrate:local
bun run dev
```

`bun run dev` starts Vite with the Cloudflare plugin. The Worker, D1, R2 and the
Queue run locally in workerd, and their state lives in `.wrangler/state`. Delete
that folder to start from an empty database.

## Local secrets

The Worker reads its secrets from `.dev.vars`, which git ignores.
[`.dev.vars.example`](../.dev.vars.example) lists every name.

| Name                                                             | Needed for                                                                                    |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`                                                 | Signing the session cookie. Any long random string.                                           |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`                       | Sign-in. The OAuth client must list `http://localhost:5173/auth/google/callback` as redirect. |
| `REPLICATE_API_TOKEN`, `SCORING_CALLBACK_SECRET`                 | Lesson analysis ([scoring](scoring.md#setup)).                                                |
| `OPENPRONOUNCE_URL`, `OPENPRONOUNCE_KEY`, `OPENPRONOUNCE_SECRET` | Retry scoring ([scoring](scoring.md#setup)).                                                  |

Lesson analysis needs Replicate to reach the Worker, so it does not finish on
`localhost`.

## Scripts

| Command                    | Does                                                                          |
| -------------------------- | ----------------------------------------------------------------------------- |
| `bun run dev`              | The site and the Worker on `http://localhost:5173`.                           |
| `bun run build`            | Builds the SPA into `dist/client` and the Worker into `dist/verbatim`.        |
| `bun run preview`          | Serves the build locally.                                                     |
| `bun run db:generate`      | Writes a migration in `drizzle/` from `src/worker/db/schema.ts`.              |
| `bun run db:migrate:local` | Applies migrations to the local D1.                                           |
| `bun run types`            | Regenerates `worker-configuration.d.ts` from `wrangler.jsonc`.                |
| `bun run format`           | Formats code and Markdown with oxfmt.                                         |
| `bun run lint`             | oxlint, with warnings as errors.                                              |
| `bun run typecheck`        | `bun run types`, then tsc for the Worker, the site and the extension.         |
| `bun run test`             | The Worker tests and the extension tests.                                     |
| `bun run extension:dev`    | Runs the extension in a Chrome that WXT opens, rebuilding on change.          |
| `bun run extension:build`  | Builds the extension into `.output/chrome-mv3`.                               |
| `bun run check`            | format check, lint, typecheck, test, build and extension build. CI runs this. |

## The extension against a local site

The extension talks to `https://verbatim.rising.sh` unless built with
`WXT_WEB_ORIGIN` ([capture.md](capture.md#configuration)). For the local site:

```sh
WXT_WEB_ORIGIN=http://localhost:5173 bun run extension:build
```

Load `.output/chrome-mv3` as an unpacked extension in `chrome://extensions`,
then open `http://localhost:5173/connect`.

## Changing the schema

Edit [`src/worker/db/schema.ts`](../src/worker/db/schema.ts), then run
`bun run db:generate` and commit the new file in `drizzle/`. Never edit a
migration by hand.

## Tests

The Worker tests in `test/` run inside workerd through
`@cloudflare/vitest-plugin`, against a real local D1, R2 and Queue. Each test
starts from an empty database and a fixed clock
([`test/setup.ts`](../test/setup.ts)). Replicate, OpenPronounce and Google are
the only fakes: tests stub `fetch` for them.

Jobs go to a queue nothing consumes, so a test runs each job through the queue
handler itself ([`vitest.config.ts`](../vitest.config.ts)). The extension tests
in `test/extension/` run in happy-dom.
