import { and, desc, eq } from "drizzle-orm";
import type { Context } from "hono";
import type { AppEnv } from "./session";
import type { ApiToken, IssuedToken } from "@verbatim/contract";
import { randomToken, sha256 } from "./crypto";
import { connect, type Db } from "./db/client";
import { apiTokens } from "./db/schema";
import { nowSeconds } from "./clock";
import { countAttempt } from "./login-limit";
import { findUser, type User } from "./users";

/** Makes a token recognizable in a leaked file or a secret scanner. */
const PREFIX = "verbatim_";

const tokenColumns = {
  id: apiTokens.id,
  name: apiTokens.name,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
};

/** Makes a token that acts for the user. The returned secret is the only copy. */
export async function issueToken(db: Db, userId: string, name: string): Promise<IssuedToken> {
  const token = PREFIX + randomToken();
  const row = await db
    .insert(apiTokens)
    .values({
      id: crypto.randomUUID(),
      userId,
      name,
      tokenHash: await sha256(token),
      createdAt: Date.now(),
    })
    .returning(tokenColumns)
    .get();
  return { ...row, token };
}

export function listTokens(db: Db, userId: string): Promise<ApiToken[]> {
  return db
    .select(tokenColumns)
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt), apiTokens.id);
}

/** Returns false when the user has no token with that id. */
export async function revokeToken(db: Db, userId: string, id: string): Promise<boolean> {
  const revoked = await db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id });
  return revoked.length > 0;
}

/** The token's owner, or undefined. A match stamps the token's last use. */
async function ownerOfToken(db: Db, token: string): Promise<User | undefined> {
  const used = await db
    .update(apiTokens)
    .set({ lastUsedAt: Date.now() })
    .where(eq(apiTokens.tokenHash, await sha256(token)))
    .returning({ userId: apiTokens.userId })
    .get();
  return used ? findUser(db, used.userId) : undefined;
}

/**
 * The user an `Authorization: Bearer <token>` header names, or the response
 * that refuses it. Only a presented token that matches nothing counts as a bad
 * attempt: the sixth from one address in 15 minutes is a 429.
 */
export async function tokenUser(c: Context<AppEnv>, header: string): Promise<User | Response> {
  const token = header.match(/^Bearer +(\S+)$/i)?.[1];
  if (!token) return c.json({ error: "unauthorized" }, 401);
  const db = connect(c.env);
  const owner = await ownerOfToken(db, token);
  if (owner) return owner;
  const address = c.req.header("CF-Connecting-IP") ?? "unknown";
  const lockedUntil = await countAttempt(db, `bearer:${address}`);
  if (lockedUntil === null) return c.json({ error: "unauthorized" }, 401);
  c.header("Retry-After", String(Math.max(1, lockedUntil - nowSeconds())));
  return c.json({ error: "too many attempts" }, 429);
}
