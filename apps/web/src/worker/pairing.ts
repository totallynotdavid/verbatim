import { and, eq, isNull, sql } from "drizzle-orm";
import type { Me, Role } from "@verbatim/contract";
import { batch, isUniqueViolation, type Db } from "./db/client";
import { users } from "./db/schema";
import { conflict, Refused } from "./errors";
import { findUser, type User } from "./users";

/** No 0/O or 1/I, so a code read aloud is typed right. */
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function inviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length]).join("");
}

export async function viewer(db: Db, user: User): Promise<Me> {
  const partner = user.partnerId ? await findUser(db, user.partnerId) : undefined;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    standingConsent: user.standingConsent,
    inviteCode: user.inviteCode,
    partner: partner ? { id: partner.id, name: partner.name, role: partner.role } : null,
  };
}

/** The role is chosen once. */
export async function setRole(db: Db, user: User, role: Role): Promise<void> {
  const set = await db
    .update(users)
    .set({ role })
    .where(and(eq(users.id, user.id), isNull(users.role)))
    .returning({ id: users.id });
  if (set.length === 0) throw conflict("Role is already set and cannot be changed");
}

/** Consent for future recordings. Lessons keep the consent they started with. */
export async function setStandingConsent(db: Db, user: User, consent: boolean): Promise<void> {
  await db.update(users).set({ standingConsent: consent }).where(eq(users.id, user.id));
}

/** The user's open invite code, made on first request. */
export async function createInvite(db: Db, user: User): Promise<string> {
  if (!user.role) throw new Refused("Set a role before generating an invite code");
  if (user.partnerId) throw conflict("Already paired");
  if (user.inviteCode) return user.inviteCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = inviteCode();
    try {
      await db.update(users).set({ inviteCode: code }).where(eq(users.id, user.id));
      return code;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw conflict("Could not generate a unique invite code, try again");
}

/** Pairs the user with the inviter: one tutor and one student, both unpaired. */
export async function acceptInvite(db: Db, user: User, rawCode: string): Promise<void> {
  if (!user.role) throw new Refused("Set a role before entering an invite code");
  if (user.partnerId) throw conflict("Already paired");
  const code = rawCode.trim().toUpperCase();
  const inviter = await db
    .select({ id: users.id, role: users.role, partnerId: users.partnerId })
    .from(users)
    .where(eq(users.inviteCode, code))
    .get();
  if (!inviter) throw new Refused("Invalid or expired invite code");
  if (inviter.id === user.id) throw new Refused("You cannot redeem your own invite code");
  if (inviter.partnerId) throw conflict("That invite has already been used");
  if (!inviter.role || inviter.role === user.role) {
    throw new Refused("A pairing must have one tutor and one student");
  }
  // Both updates are guarded, so a racing accept pairs nobody twice.
  const [first, second] = await batch(db, [
    db
      .update(users)
      .set({ partnerId: user.id, inviteCode: null })
      .where(and(eq(users.id, inviter.id), isNull(users.partnerId))),
    db
      .update(users)
      .set({ partnerId: inviter.id })
      .where(
        and(
          eq(users.id, user.id),
          isNull(users.partnerId),
          sql`exists (select 1 from users p where p.id = ${inviter.id} and p.partner_id = ${user.id})`,
        ),
      ),
  ]);
  if (!first?.meta.changes || !second?.meta.changes) {
    // Undo a half pairing left by a race.
    await db
      .update(users)
      .set({ partnerId: null })
      .where(and(eq(users.id, inviter.id), eq(users.partnerId, user.id)));
    throw conflict("That invite has already been used");
  }
}
