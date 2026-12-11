# Contributing

## Set up

Follow [SETUP.md](SETUP.md) to install dependencies, create a Convex deployment
and run the site. Read [ARCHITECTURE.md](ARCHITECTURE.md) for the layout.

`bun run dev` runs `convex dev`, `next dev` and `wxt` together through
Turborepo. The generated-file ownership and refresh command are documented in
[SETUP.md](SETUP.md#regenerate-generated-code).

## Check your change

From the repository root:

```sh
bun run typecheck   # tsc in every package, and `wxt prepare` for the extension
bun run test        # vitest in packages/convex and apps/extension
bun run build       # next build and wxt build
```

[`mise.toml`](mise.toml) pins Bun and Node; `mise install` installs them. CI
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the same three
commands on every push.

All three use the committed generated files. See
[SETUP.md](SETUP.md#regenerate-generated-code) for the regeneration command.

The extension build writes `apps/extension/.output/chrome-mv3`, which you can
load unpacked in Chrome. See [SETUP.md](SETUP.md#7-load-the-extension).

The backend tests in `packages/convex/tests` run the real Convex functions and
HTTP routes in memory through
[convex-test](https://docs.convex.dev/testing/convex-test), so they need no
deployment. They cover who may read and write what, the review schedule, and the
pronunciation-analysis worker routes. The extension tests in
`apps/extension/tests` drive caption capture against a simulated Meet panel.
Each test takes its expected values from the matching page in [docs](docs/), so
change the page and the test together.

The repository has no linter script. `bun run lint` runs nothing, because no
package defines a `lint` task.

## Format documentation

Markdown is formatted with Prettier, which is not a dependency and has no config
file:

```sh
bunx prettier --print-width 80 --prose-wrap always --write '**/*.md'
```

## Where changes go

- A new Convex table goes in [`schema.ts`](packages/convex/convex/schema.ts),
  with the index each query needs.
- A rule that two modules share goes in `packages/convex/convex/model/`.
- A function that reads or writes a lesson resolves the caller with a helper
  from `model/sessions.ts` before it touches data. See
  [docs/auth.md](docs/auth.md#who-can-read-and-write-what).
- Change the doc page for a workflow in the same change as the workflow. Pages
  are listed in [docs/README.md](docs/README.md).
- Agents working in the repository read [AGENTS.md](AGENTS.md).
