import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { send, signUp } from "./helpers";

const base64url = (value: unknown) =>
  btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

const idToken = (claims: Record<string, unknown>) =>
  `${base64url({ alg: "RS256" })}.${base64url(claims)}.signature`;

const googleClaims = (overrides: Record<string, unknown> = {}) => ({
  aud: env.GOOGLE_CLIENT_ID,
  iss: "https://accounts.google.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  email: "Ana.Learner@Example.com",
  email_verified: true,
  name: "Ana Learner",
  ...overrides,
});

/** Google's token endpoint answers with an id_token carrying these claims. */
function stubGoogle(claims: Record<string, unknown>) {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) !== "https://oauth2.googleapis.com/token")
      throw new Error(`unexpected fetch ${String(input)}`);
    return Response.json({ id_token: idToken(claims) });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const cookieValue = (res: Response, name: string) =>
  res.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${name}=`))
    ?.split(";")[0];

/** Starts a sign-in and returns the handshake cookie and the state Google would echo. */
async function startSignIn() {
  const res = await send("/auth/google");
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("Location")!);
  expect(location.origin).toBe("https://accounts.google.com");
  expect(location.searchParams.get("redirect_uri")).toBe("https://verbatim.test/auth/google/callback");
  return { handshake: cookieValue(res, "verbatim_google")!, state: location.searchParams.get("state")! };
}

async function signInOnce() {
  const { handshake, state } = await startSignIn();
  const res = await send(`/auth/google/callback?code=abc&state=${state}`, { headers: { Cookie: handshake } });
  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/");
  const session = cookieValue(res, "verbatim_session");
  expect(session).toBeDefined();
  const user = (await (await send("/api/me", { cookie: session })).json()) as {
    id: string;
    email: string;
    name: string;
  };
  return { user, session: session! };
}

describe("Google sign-in", () => {
  it("makes the user on the first sign-in and signs the same user in again", async () => {
    stubGoogle(googleClaims());
    const first = await signInOnce();
    expect(first.user).toMatchObject({ email: "ana.learner@example.com", name: "Ana Learner" });
    expect((await signInOnce()).user.id).toBe(first.user.id);
  });

  it("signs every browser out when one signs out", async () => {
    stubGoogle(googleClaims());
    const laptop = await signInOnce();
    const phone = await signInOnce();
    const out = await send("/logout", { method: "POST", cookie: laptop.session });
    expect(out.status).toBe(303);
    expect((await send("/api/me", { cookie: laptop.session })).status).toBe(401);
    expect((await send("/api/me", { cookie: phone.session })).status).toBe(401);
    expect((await send("/api/me", { cookie: (await signInOnce()).session })).status).toBe(200);
  });

  // Overrides are functions so they read the faked clock, not the one at collection.
  it.each([
    ["a state that does not match the cookie", () => ({}), "forged"],
    ["an unverified email", () => ({ email_verified: false }), undefined],
    ["a token for another app", () => ({ aud: "other-app" }), undefined],
    ["an expired token", () => ({ exp: Math.floor(Date.now() / 1000) - 1 }), undefined],
  ])("refuses %s", async (_case, overrides, forgedState) => {
    stubGoogle(googleClaims(overrides()));
    const { handshake, state } = await startSignIn();
    const res = await send(`/auth/google/callback?code=abc&state=${forgedState ?? state}`, {
      headers: { Cookie: handshake },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/?login=failed");
    expect(cookieValue(res, "verbatim_session")).toBeUndefined();
  });
});

describe("API tokens", () => {
  it("act for the user on the API but cannot manage tokens", async () => {
    const ana = await signUp("Ana");
    const issued = await ana.call<{ id: string; token: string }>("/api/tokens", "POST", { name: "Chrome" });

    const me = await send("/api/me", { bearer: issued.token });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { id: string }).id).toBe(ana.id);
    expect((await send("/api/tokens", { bearer: issued.token })).status).toBe(401);
    expect(
      (await send("/api/tokens", { method: "POST", bearer: issued.token, json: { name: "x" } })).status,
    ).toBe(401);
    expect((await send("/api/me/export", { bearer: issued.token })).status).toBe(401);
    expect((await send("/api/me/partner/leave", { method: "POST", bearer: issued.token })).status).toBe(401);
    expect(
      (await send("/api/me", { method: "DELETE", bearer: issued.token, json: { confirm: "x" } })).status,
    ).toBe(401);

    const listed = await ana.call<{ id: string; lastUsedAt: number | null }[]>("/api/tokens");
    expect(listed).toEqual([expect.objectContaining({ id: issued.id, lastUsedAt: Date.now() })]);
    expect(listed[0]).not.toHaveProperty("token");

    expect(await ana.status(`/api/tokens/${issued.id}`, "DELETE")).toBe(204);
    expect((await send("/api/me", { bearer: issued.token })).status).toBe(401);
  });

  it("locks an address out after five unknown tokens in 15 minutes", async () => {
    const ana = await signUp("Ana");
    const { token } = await ana.call<{ token: string }>("/api/tokens", "POST", { name: "Chrome" });
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect((await send("/api/me", { bearer: `vb_guess${attempt}`, address: "203.0.113.9" })).status).toBe(
        401,
      );
    }
    const locked = await send("/api/me", { bearer: "vb_guess6", address: "203.0.113.9" });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("Retry-After")).toBe("900");

    // A valid token still works from the locked address; another address is not locked.
    expect((await send("/api/me", { bearer: token, address: "203.0.113.9" })).status).toBe(200);
    expect((await send("/api/me", { bearer: "vb_guess7", address: "198.51.100.1" })).status).toBe(401);

    vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1000);
    expect((await send("/api/me", { bearer: "vb_guess8", address: "203.0.113.9" })).status).toBe(401);
  });
});
