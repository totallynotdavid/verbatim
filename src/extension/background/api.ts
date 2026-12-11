import { failureMessage } from "../shared/http";
import type { StoredAuth } from "./auth";
import { rejectAuth } from "./auth";

/** Calls the site's JSON API with the stored token. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** True when the site refused the token itself, not the request. */
export function isRejected(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

export function apiUrl(auth: StoredAuth, path: string): string {
  return `${auth.origin}/api${path}`;
}

/** A 401 marks the stored token rejected before the error reaches the caller. */
export async function call<T>(auth: StoredAuth, path: string, body?: unknown): Promise<T> {
  const response = await fetch(apiUrl(auth, path), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${auth.token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401) await rejectAuth();
    throw new ApiError(response.status, await failureMessage(response));
  }
  return (await response.json()) as T;
}
