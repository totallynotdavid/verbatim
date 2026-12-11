import { and, eq, isNull, sql } from "drizzle-orm";
import { MAX_NAME_LENGTH, type RecordingConsent, type Role } from "@verbatim/contract";
import { isUniqueViolation, type Db } from "./db/client";
import { users } from "./db/schema";
import { Refused } from "./errors";

/** The user row a request works with. Read once per request, by `session.ts`. */
export type User = {
  id: string;
  email: string;
  name: string;
  picture: string | null;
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
  picture: users.picture,
  sessionVersion: users.sessionVersion,
  role: users.role,
  partnerId: users.partnerId,
  recordingConsent: users.recordingConsent,
  inviteCode: users.inviteCode,
};

/** A live account. A deleted account's stand-in row is never found, so it cannot sign in or act. */
export const findUser = (db: Db, id: string): Promise<User | undefined> =>
  db
    .select(userColumns)
    .from(users)
    .where(and(eq(users.id, id), isNull(users.deletedAt)))
    .get();

export const findUserByEmail = (db: Db, email: string): Promise<User | undefined> =>
  db
    .select(userColumns)
    .from(users)
    .where(and(eq(users.email, email), isNull(users.deletedAt)))
    .get();

/** Makes every session cookie the user holds stale. */
export async function revokeSessions(db: Db, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId));
}

type GooglePerson = { email: string; name: string; picture: string | null };

/**
 * The user with this email, made on their first Google sign-in. Later sign-ins
 * refresh the photo but keep the name, which the user may have changed.
 * Two racing sign-ins end with one user.
 */
export async function findOrCreateUser(db: Db, person: GooglePerson): Promise<User> {
  const existing = await findUserByEmail(db, person.email);
  if (existing) {
    if (existing.picture === person.picture) return existing;
    await db.update(users).set({ picture: person.picture }).where(eq(users.id, existing.id));
    return { ...existing, picture: person.picture };
  }
  try {
    await db.insert(users).values({ id: crypto.randomUUID(), ...person });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
  return (await findUserByEmail(db, person.email))!;
}

/** The name the partner, notes and captions see. */
export async function renameUser(db: Db, user: User, rawName: string): Promise<void> {
  const name = rawName.trim();
  if (name === "") throw new Refused("Enter a name");
  if (name.length > MAX_NAME_LENGTH) {
    throw new Refused(`A name cannot be longer than ${MAX_NAME_LENGTH} characters`);
  }
  await db.update(users).set({ name }).where(eq(users.id, user.id));
}
