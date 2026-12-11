import { useCallback, useEffect, useState } from "react";
import {
  EXTENSION_ID,
  type ExtensionMessage,
  type ExtensionReply,
  type ExtensionStatus,
} from "@verbatim/contract";
import { api } from "./api";

type ChromeRuntime = {
  sendMessage: (id: string, message: ExtensionMessage, callback: (reply: unknown) => void) => void;
  lastError?: { message?: string };
};

type Failure = { ok: false; error: string };

export const NOT_INSTALLED = "The extension is not installed in this browser.";

/** Chrome exposes `chrome.runtime` to a page only when an extension lists the page as externally connectable. */
function runtime(): ChromeRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome;
  return chrome?.runtime?.sendMessage ? chrome.runtime : null;
}

function send<Reply>(message: ExtensionMessage): Promise<Reply | Failure> {
  const chrome = runtime();
  if (!chrome) return Promise.resolve({ ok: false, error: NOT_INSTALLED });
  return new Promise((resolve) => {
    chrome.sendMessage(EXTENSION_ID, message, (reply) => {
      const failure = chrome.lastError?.message;
      if (failure || !reply) {
        resolve({ ok: false, error: failure ?? "The extension did not answer." });
        return;
      }
      resolve(reply as Reply);
    });
  });
}

export const pingExtension = () => send<ExtensionStatus>({ type: "verbatim:ping" });

export const connectExtension = (token: string, account: string) =>
  send<ExtensionReply>({ type: "verbatim:connect", token, account });

export const allowMicrophone = () => send<ExtensionReply>({ type: "verbatim:allowMicrophone" });

/** Issues a token for this browser's extension; a token the extension refused is revoked at once. */
export async function linkExtension(account: string): Promise<ExtensionReply> {
  const issued = await api.issueToken("Chrome extension");
  const reply = await connectExtension(issued.token, account);
  if (!reply.ok) await api.revokeToken(issued.id);
  return reply;
}

/** The extension's status, asked again whenever the tab regains focus, so an install shows without a reload. */
export function useExtensionStatus(): { status: ExtensionStatus | null; refresh: () => void } {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const refresh = useCallback(() => {
    void pingExtension().then(setStatus);
  }, []);
  useEffect(() => {
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);
  return { status, refresh };
}
