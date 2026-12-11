import { EXTENSION_ID } from "@verbatim/contract";
import { expect, test } from "vitest";
import { EXTENSION_KEY } from "../wxt.config";

/** Chrome's rule: the first 32 hex digits of SHA-256 over the DER key, with 0-f written as a-p. */
async function chromeExtensionId(base64Key: string): Promise<string> {
  const der = Uint8Array.from(atob(base64Key), (c) => c.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", der));
  const hex = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  return Array.from(hex, (d) => String.fromCharCode(97 + parseInt(d, 16))).join("");
}

test("the site messages the ID the manifest key gives the extension", async () => {
  expect(await chromeExtensionId(EXTENSION_KEY)).toBe(EXTENSION_ID);
});
