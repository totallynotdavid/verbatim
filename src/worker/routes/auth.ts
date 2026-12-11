import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { safeEqualText } from "../crypto";
import { connect } from "../db/client";
import { authorizeUrl, CALLBACK_PATH, identify, newHandshake } from "../google";
import { endSession, sessionUser, startSession, type AppEnv } from "../session";
import { findOrCreateUser, revokeSessions } from "../users";

/** Google sign-in and sign-out. The SPA shows the outcome from the `login` query. */
export const auth = new Hono<AppEnv>();

const HANDSHAKE_COOKIE = "verbatim_google";
const HANDSHAKE_SECONDS = 10 * 60;

const handshakeCookie = { httpOnly: true, secure: true, sameSite: "Lax", path: "/auth" } as const;

auth.get("/auth/google", async (c) => {
  const handshake = newHandshake();
  setCookie(c, HANDSHAKE_COOKIE, `${handshake.state}.${handshake.verifier}`, {
    ...handshakeCookie,
    maxAge: HANDSHAKE_SECONDS,
  });
  return c.redirect(await authorizeUrl(c.env.GOOGLE_CLIENT_ID, new URL(c.req.url).origin, handshake));
});

auth.get(CALLBACK_PATH, async (c) => {
  const [state = "", verifier = ""] = (getCookie(c, HANDSHAKE_COOKIE) ?? "").split(".");
  deleteCookie(c, HANDSHAKE_COOKIE, handshakeCookie);

  const code = c.req.query("code");
  if (!code || !state || !safeEqualText(state, c.req.query("state") ?? "")) {
    return c.redirect("/?login=failed", 303);
  }
  const identity = await identify(c.env, new URL(c.req.url).origin, code, verifier);
  if (!identity) return c.redirect("/?login=failed", 303);

  const user = await findOrCreateUser(connect(c.env), identity);
  await startSession(c, user.id, user.sessionVersion);
  return c.redirect("/", 303);
});

// Signing out anywhere signs out every browser, so a copied cookie dies with it.
auth.post("/logout", async (c) => {
  const user = await sessionUser(c);
  if (user) await revokeSessions(connect(c.env), user.id);
  endSession(c);
  return c.redirect("/", 303);
});
