import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { InvitePreview, Me, RecordingConsent, Role } from "@verbatim/contract";
import { batch, isUniqueViolation, type Db } from "./db/client";
import { agendaItems, lessons, users } from "./db/schema";
import { conflict, Refused } from "./errors";
import { practiceAudioKeys } from "./practice";
import { findUser, type User } from "./users";

/** No 0/O or 1/I, so a code read aloud is typed right. */
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function inviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length]).join("");
}

export async function viewer(db: Db, user: User): Promise<Me> {
  const [partner, lessonCount] = await Promise.all([
    user.partnerId ? findUser(db, user.partnerId) : undefined,
    db.$count(lessons, or(eq(lessons.tutorId, user.id), eq(lessons.studentId, user.id))),
  ]);
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    picture: user.picture,
    role: user.role,
    recordingConsent: user.recordingConsent,
    inviteCode: user.inviteCode,
    hasLessons: lessonCount > 0,
    partner: partner
      ? {
          id: partner.id,
          name: partner.name,
          picture: partner.picture,
          role: partner.role,
          recordingConsent: partner.recordingConsent,
        }
      : null,
  };
}

/**
 * Ends the pairing for both people. Recorded lessons stay readable for both
 * and frozen (see `liveLesson`); plans that never happened go, with their
 * practice takes. Consent belonged to the pairing, so both answer again for
 * the next partner. Roles stay.
 */
export async function leavePartner(db: Db, bucket: R2Bucket, user: User): Promise<void> {
  if (!user.partnerId) throw new Refused("You have no partner to leave");
  const partnerId = user.partnerId;
  const pairPlans = db
    .select({ id: lessons.id })
    .from(lessons)
    .where(
      and(
        eq(lessons.status, "planned"),
        or(
          and(eq(lessons.tutorId, user.id), eq(lessons.studentId, partnerId)),
          and(eq(lessons.tutorId, partnerId), eq(lessons.studentId, user.id)),
        ),
      ),
    );
  const keys = await practiceAudioKeys(
    db,
    db.select({ id: agendaItems.id }).from(agendaItems).where(inArray(agendaItems.lessonId, pairPlans)),
  );
  const unpaired = { partnerId: null, recordingConsent: null };
  // Guarded by the pointer each side holds, so a racing leave unpairs once and touches no new pair.
  await batch(db, [
    db
      .update(users)
      .set(unpaired)
      .where(and(eq(users.id, user.id), eq(users.partnerId, partnerId))),
    db
      .update(users)
      .set(unpaired)
      .where(and(eq(users.id, partnerId), eq(users.partnerId, user.id))),
    db.delete(lessons).where(inArray(lessons.id, pairPlans)),
  ]);
  if (keys.length > 0) await bucket.delete(keys);
}

const otherRole = (role: Role): Role => (role === "tutor" ? "student" : "tutor");

/** The open invite behind a code, checked the way accepting it would check it. */
async function openInvite(db: Db, user: User, rawCode: string) {
  if (user.partnerId) throw conflict("Already paired");
  const code = rawCode.trim().toUpperCase();
  const inviter = await db
    .select({ id: users.id, name: users.name, role: users.role, partnerId: users.partnerId })
    .from(users)
    .where(eq(users.inviteCode, code))
    .get();
  if (!inviter?.role) throw new Refused("Invalid or expired invite code");
  if (inviter.id === user.id) throw new Refused("You cannot redeem your own invite code");
  if (inviter.partnerId) throw conflict("That invite has already been used");
  const role = user.role ?? otherRole(inviter.role);
  if (inviter.role === role) throw new Refused("A pairing must have one tutor and one student");
  return { inviter: { ...inviter, role: inviter.role }, role };
}

/** Who sent an invite, and the role accepting it gives the user. */
export async function previewInvite(db: Db, user: User, rawCode: string): Promise<InvitePreview> {
  const { inviter, role } = await openInvite(db, user, rawCode);
  return { inviter: { name: inviter.name, role: inviter.role }, role };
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
export async function setRecordingConsent(db: Db, user: User, consent: RecordingConsent): Promise<void> {
  await db.update(users).set({ recordingConsent: consent }).where(eq(users.id, user.id));
}

/**
 * The user's open invite code, made on first request. Two first requests at
 * once both return the code that was stored, never one that was overwritten.
 */
export async function createInvite(db: Db, user: User): Promise<string> {
  if (!user.role) throw new Refused("Set a role before generating an invite code");
  if (user.partnerId) throw conflict("Already paired");
  if (user.inviteCode) return user.inviteCode;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await db
        .update(users)
        .set({ inviteCode: inviteCode() })
        .where(and(eq(users.id, user.id), isNull(users.inviteCode)));
      const stored = (await findUser(db, user.id))?.inviteCode;
      if (stored) return stored;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw conflict("Could not generate a unique invite code, try again");
}

/**
 * Pairs the user with the inviter: one tutor and one student, both unpaired.
 * A user without a role takes the side the inviter left open.
 */
export async function acceptInvite(db: Db, user: User, rawCode: string): Promise<void> {
  const { inviter, role } = await openInvite(db, user, rawCode);
  // Both updates are guarded, so a racing accept pairs nobody twice.
  const [first, second] = await batch(db, [
    db
      .update(users)
      .set({ partnerId: user.id, inviteCode: null })
      .where(and(eq(users.id, inviter.id), isNull(users.partnerId))),
    db
      .update(users)
      .set({ partnerId: inviter.id, role, inviteCode: null })
      .where(
        and(
          eq(users.id, user.id),
          isNull(users.partnerId),
          user.role ? eq(users.role, user.role) : isNull(users.role),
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
