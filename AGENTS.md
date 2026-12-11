# AGENTS.md

Read [docs/architecture.md](docs/architecture.md) and
[docs/development.md](docs/development.md) first.

- Serve lesson and retry audio only through `serveObject` in
  `apps/web/src/worker/storage.ts`, behind the routes in `docs/auth.md`. Never
  hand out an R2 URL.
- Resolve access with a helper from `apps/web/src/worker/access.ts` before a
  function reads or writes lesson data.
- Authorize each `/scoring/*` route with `authorizeRun`, using a purpose of its
  own.
- Create review cards only through `insertAnnotation` in
  `apps/web/src/worker/annotations.ts`.
- Write an `annotations` row with `source: "auto"` only from
  `confirmSuggestion`. Model output goes to `suggestions`.
- Never update a `lines` row's `text` or `ord`.
- Send only retry takes to OpenPronounce, never a lesson recording.
- Change the schema in `apps/web/src/worker/db/schema.ts` and run
  `bun run db:generate` in `apps/web`. Never edit `apps/web/drizzle/` or
  `apps/web/worker-configuration.d.ts` by hand.
- Put a name or shape that more than one package uses in `packages/contract`.
- When `EXTENSION_KEY` in `apps/extension/wxt.config.ts` changes, change
  `EXTENSION_ID` in `packages/contract` with it.
- Change the matching page in `docs/` in the same change as the behaviour it
  describes.
- Format with `bun run format`. Run `bun run check` before you finish.
