# Setup

This takes a fresh clone to a working dev server and a loaded extension. You
need [Bun](https://bun.sh), Chrome, a [Convex](https://convex.dev) account and a
Google Cloud project.

## 1. Install dependencies

```sh
bun install
```

## 2. Create the Convex deployment

The Convex project lives in `packages/convex`, not the repository root.

```sh
cd packages/convex
bunx convex dev --once
```

The first run opens a browser to log in and create or pick a project. It then:

- writes `packages/convex/.env.local` with `CONVEX_DEPLOYMENT` and `CONVEX_URL`
  (`https://<name>.convex.cloud`);
- pushes `convex/schema.ts` and the functions once, and exits.

`bun run dev` in step 6 starts the watching `convex dev`, so do not leave
another one running. A fresh clone does not need a Convex login to typecheck or
build because the generated files are committed.

## Regenerate generated code

The committed files in `packages/convex/convex/_generated/` supply the typed API
used by the web app and extension. After changing the schema or a Convex
function, regenerate them against the configured deployment:

```sh
cd packages/convex
bunx convex codegen
```

`convex codegen` writes the generated files without changing the code running on
the deployment. It may contact that deployment to evaluate configuration.

## 3. Create the Google OAuth client

Google is the only sign-in method.

1. In [Google Cloud Console](https://console.cloud.google.com/) open **APIs &
   Services → Credentials → Create Credentials → OAuth client ID → Web
   application**.
2. Add this **Authorized redirect URI**:

   ```text
   https://<name>.convex.site/api/auth/callback/google
   ```

   The host is the deployment's HTTP Actions URL: the same name as the
   `.convex.cloud` URL, with `.convex.site`. It is on the deployment's Settings
   page in the Convex dashboard.

3. Copy the **Client ID** and **Client secret**.

## 4. Set the Convex environment

From `packages/convex`:

```sh
bunx convex env set AUTH_GOOGLE_ID <client-id>
bunx convex env set AUTH_GOOGLE_SECRET <client-secret>
bunx convex env set SITE_URL http://localhost:3000
```

Convex Auth signs its session tokens with a key pair stored in `JWT_PRIVATE_KEY`
and `JWKS`. Generate and set both once per deployment:

```sh
(umask 077; node scripts/auth-keys.mjs > auth-keys.env)
bunx convex env set --from-file auth-keys.env
rm auth-keys.env
```

A new pair signs out every existing session, so do not rerun it on a live
deployment. `SITE_URL` is the website's origin. Convex Auth validates sign-in
redirects against it and the audio routes use it as their CORS origin. Set it to
the production origin when you deploy.

## 5. Point the website at the deployment

Create `apps/web/.env.local`:

```sh
NEXT_PUBLIC_CONVEX_URL=https://<name>.convex.cloud
```

## 6. Run it

```sh
bun run dev
```

This runs `dev` in every workspace that defines it: `convex dev`, `next dev` and
`wxt`. Open `http://localhost:3000`, sign in with Google, pick **tutor** or
**student** (the role cannot be changed afterwards), and pair the two accounts:
one generates an invite code on the pairing page, the other enters it. Each
person then turns on recording consent under **Settings**.

## 7. Load the extension

```sh
cd apps/extension
bun run build
```

In Chrome open `chrome://extensions`, enable **Developer mode**, choose **Load
unpacked**, and select `apps/extension/.output/chrome-mv3`. Pin **Verbatim
Capture** to the toolbar. Recording starts from that icon.

The extension ID is fixed by the `key` in
[`apps/extension/wxt.config.ts`](apps/extension/wxt.config.ts) to
`lekedgolgpdocenlpjgmmcbmgphjmjje`. The website sends the extension its token to
that ID, so Chrome must show the same one.

The build reads the Convex URL from `packages/convex/.env.local`. Set
`WXT_CONVEX_URL` or `WXT_WEB_ORIGIN` to point it elsewhere. On an origin other
than `localhost` or the production site, add it to `externally_connectable` in
the same config file.

## 8. Record a first lesson

1. Open **Extension** in the website's sidebar. It should say "Extension
   connected".
2. Join a Meet call and turn captions on.
3. Click the Verbatim toolbar icon once in the Meet tab, then **Start lesson**
   in the panel at the bottom right.
4. Stop the lesson. It appears on `/dashboard` with status `ready`.

[docs/capture.md](docs/capture.md) explains each step and what the panel says
when one is missed.

## Production

The site runs on Vercel at `https://verbatim-olive.vercel.app` against the
Convex production deployment `adorable-dragon-564`.

- The Vercel project's root directory is `apps/web`. A push to `master` builds
  it with [`apps/web/vercel.json`](apps/web/vercel.json): `convex deploy` pushes
  the functions to production and then runs the Next.js build with
  `NEXT_PUBLIC_CONVEX_URL` set to the production URL. A push that changes
  nothing under `apps/web`, `packages` or `bun.lock` skips the build. Preview
  builds are skipped.
- Vercel holds one variable, `CONVEX_DEPLOY_KEY`, a production deploy key from
  the Convex dashboard (or `bunx convex deploy-key create --prod`).
- The production deployment has its own environment: step 4's variables with
  `--prod`, `SITE_URL` set to the site's origin, and a separate key pair.
- The Google OAuth client lists the production redirect URI,
  `https://adorable-dragon-564.convex.site/api/auth/callback/google`, beside the
  dev one.
- The OAuth consent screen is in **Testing**. Besides the Google Cloud project's
  own accounts, only accounts listed as test users under **Google Auth Platform
  → Audience** can sign in. Publishing needs a home page and a privacy policy on
  an authorized domain.
- To build the extension for production, from `apps/extension`:

  ```sh
  WXT_CONVEX_URL=https://adorable-dragon-564.convex.cloud \
  WXT_WEB_ORIGIN=https://verbatim-olive.vercel.app bun run build
  ```

## Optional: pronunciation workers

The lesson analysis and retry scoring need a Replicate token, a deployed
OpenPronounce and a shared secret. Without them the rest of the product works
and those two features stay off. See [docs/scoring.md](docs/scoring.md).
