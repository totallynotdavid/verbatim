import { eq, sql } from "drizzle-orm";
import type { RecordingConsent, Role } from "@verbatim/contract";
import { isUniqueViolation, type Db } from "./db/client";
import { users } from "./db/schema";

/** The user row a request works with. Read once per request, by `session.ts`. */
export type User = {
  id: string;
  email: string;
  name: string;
  sessionVersion: number;
  role: Role | null;
  partnerId: string | null;
  recordingConsent: RecordingConsent | null;
  inviteCode: string | null;
};

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  sessionVersion: users.sessionVersion,
  role: users.role,
  partnerId: users.partnerId,
  recordingConsent: users.recordingConsent,
  inviteCode: users.inviteCode,
};

export const findUser = (db: Db, id: string): Promise<User | undefined> =>
  db.select(userColumns).from(users).where(eq(users.id, id)).get();

export const findUserByEmail = (db: Db, email: string): Promise<User | undefined> =>
  db.select(userColumns).from(users).where(eq(users.email, email)).get();

/** Makes every session cookie the user holds stale. */
export async function revokeSessions(db: Db, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));
}

/** The user with this email, made on their first Google sign-in. Two racing sign-ins end with one user. */
export async function findOrCreateUser(db: Db, person: { email: string; name: string }): Promise<User> {
  const existing = await findUserByEmail(db, person.email);
  if (existing) return existing;
  try {
    await db.insert(users).values({ id: crypto.randomUUID(), ...person });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  return (await findUserByEmail(db, person.email))!;
}
