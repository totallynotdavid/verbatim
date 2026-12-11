/** The ID Chrome derives from the `key` in wxt.config.ts. */
export const EXTENSION_ID = "lekedgolgpdocenlpjgmmcbmgphjmjje";

type Reply = { ok: true; extensionVersion: string } | { ok: false; error: string };

type ChromeRuntime = {
  sendMessage: (id: string, message: unknown, callback: (reply: Reply | undefined) => void) => void;
  lastError?: { message?: string };
};

/** Chrome exposes `chrome.runtime` to a page only when an extension lists the page as externally connectable. */
function runtime(): ChromeRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome;
  return chrome?.runtime?.sendMessage ? chrome.runtime : null;
}

function send(message: unknown): Promise<Reply> {
  const chrome = runtime();
  if (!chrome)
    return Promise.resolve({ ok: false, error: "The extension is not installed in this browser." });
  return new Promise((resolve) => {
    chrome.sendMessage(EXTENSION_ID, message, (reply) => {
      const failure = chrome.lastError?.message;
      if (failure || !reply) {
        resolve({ ok: false, error: failure ?? "The extension did not answer." });
        return;
      }
      resolve(reply);
    });
  });
}

export const pingExtension = () => send({ type: "verbatim:ping" });

export const connectExtension = (token: string, account: string) =>
  send({ type: "verbatim:connect", token, account });
