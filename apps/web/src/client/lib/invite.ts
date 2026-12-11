import { replace } from "./location";

const KEY = "verbatim:invite";
const JOIN_PATH = /^\/join\/([A-Za-z0-9]{6})\/?$/;

/**
 * Sign-in always lands on `/`, so the code from an invite link is kept in
 * session storage across the Google round trip.
 */
export function pendingInvite(): string | null {
  const fromPath = JOIN_PATH.exec(location.pathname)?.[1]?.toUpperCase();
  if (fromPath) {
    sessionStorage.setItem(KEY, fromPath);
    return fromPath;
  }
  return sessionStorage.getItem(KEY);
}

export function clearInvite(): void {
  sessionStorage.removeItem(KEY);
  if (JOIN_PATH.test(location.pathname)) replace("/");
}

export const inviteLink = (code: string) => `${location.origin}/join/${code}`;
