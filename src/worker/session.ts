import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { safeEqualText } from "./crypto";
import { connect } from "./db/client";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, sessionCookieValue, signatureOf } from "./session-cookie";
import { tokenUser } from "./api-tokens";
import { findUser, type User } from "./users";

export type AppEnv = { Bindings: Env; Variables: { user: User } };

type AppContext = Context<AppEnv>;

/** Signs the browser in as a user at their current session version. */
export async function startSession(c: AppContext, userId: string, version: number): Promise<void> {
  setCookie(c, SESSION_COOKIE, await sessionCookieValue(c.env.SESSION_SECRET, userId, version), {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function endSession(c: AppContext): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

/**
 * The user the cookie signs in, or undefined. The cookie carries the user id
 * and a session version. A session version different from the stored one
 * is signed out.
 */
export async function sessionUser(c: AppContext): Promise<User | undefined> {
  const value = getCookie(c, SESSION_COOKIE);
  if (!value) return undefined;
  const [userId, version, expires, signature] = value.split(".");
  if (!userId || !version || !expires || !signature || Number(expires) < Date.now() / 1000) {
    return undefined;
  }
  const expected = await signatureOf(c.env.SESSION_SECRET, userId, Number(version), Number(expires));
  if (!safeEqualText(signature, expected)) return undefined;
  const user = await findUser(connect(c.env), userId);
  if (!user || user.sessionVersion !== Number(version)) return undefined;
  return user;
}

/** Cookie only. Token management stays out of reach of a leaked extension token. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const user = await sessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  return next();
});

/** The site's cookie or the extension's bearer token. Leaves the user in `c.get("user")`. */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const bearer = c.req.header("Authorization");
  if (bearer) {
    const result = await tokenUser(c, bearer);
    if (result instanceof Response) return result;
    c.set("user", result);
    return next();
  }
  const user = await sessionUser(c);
  if (!user) return c.json({ error: "unauthorized" }, 401);
  c.set("user", user);
  return next();
});
