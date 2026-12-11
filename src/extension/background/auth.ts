import { browser } from "wxt/browser";
import type { AuthStatus } from "../shared/protocol";

/** Stores the API token the site handed over. Only a new handoff replaces it. */

const STORAGE_KEY = "verbatim.auth";

export type StoredAuth = {
  token: string;
  /** The site that issued the token; every API call goes there. */
  origin: string;
  account: string | null;
  /** Set when the site answered 401. Kept so the overlay can name the account. */
  rejected: boolean;
};

export async function loadAuth(): Promise<StoredAuth | null> {
  const stored = await browser.storage.local.get(STORAGE_KEY);
  return (stored[STORAGE_KEY] as StoredAuth | undefined) ?? null;
}

export async function saveAuth(auth: Omit<StoredAuth, "rejected">): Promise<StoredAuth> {
  const record: StoredAuth = { ...auth, rejected: false };
  await browser.storage.local.set({ [STORAGE_KEY]: record });
  return record;
}

export async function rejectAuth(): Promise<void> {
  const current = await loadAuth();
  if (current === null) return;
  await browser.storage.local.set({ [STORAGE_KEY]: { ...current, rejected: true } });
}

export function authStatus(auth: StoredAuth | null): AuthStatus {
  if (auth === null || auth.token === "") return "missing";
  return auth.rejected ? "rejected" : "connected";
}

/** The usable token, or null when the overlay must ask the user to connect. */
export function connected(auth: StoredAuth | null): StoredAuth | null {
  return authStatus(auth) === "connected" ? auth : null;
}
