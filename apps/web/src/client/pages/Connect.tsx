import { useEffect, useEffectEvent, useState } from "react";
import type { ExtensionStatus, Me } from "@verbatim/contract";
import { errorMessage } from "../lib/api";
import { linkExtension, pingExtension } from "../lib/extension";
import { ErrorText, Link, PageHeader } from "../ui";
import { InstallSteps } from "./InstallSteps";

type State =
  | { step: "checking" }
  | { step: "missing" }
  | { step: "connecting" }
  | { step: "connected"; version: string }
  | { step: "failed"; error: string };

/**
 * The extension opens this page when it has no working token, so a present
 * extension is connected without a click. The extension closes the tab after.
 */
export function ConnectPage({ me }: { me: Me }) {
  const [state, setState] = useState<State>({ step: "checking" });

  const connect = async () => {
    setState({ step: "connecting" });
    try {
      const reply = await linkExtension(me.email);
      setState(
        reply.ok
          ? { step: "connected", version: reply.extensionVersion }
          : { step: "failed", error: reply.error },
      );
    } catch (cause) {
      setState({ step: "failed", error: errorMessage(cause) });
    }
  };

  const onPinged = useEffectEvent((reply: ExtensionStatus) => {
    if (reply.ok) void connect();
    else setState({ step: "missing" });
  });

  // The live flag keeps StrictMode's second mount from issuing a second token.
  // A missing extension is looked for again each time the tab regains focus,
  // which is when the user comes back from Chrome's extensions page.
  useEffect(() => {
    let live = true;
    let found = false;
    const look = () => {
      if (found) return;
      void pingExtension().then((reply) => {
        if (!live || found) return;
        found = reply.ok;
        onPinged(reply);
      });
    };
    look();
    window.addEventListener("focus", look);
    return () => {
      live = false;
      window.removeEventListener("focus", look);
    };
  }, []);

  return (
    <>
      <PageHeader title="Connect the extension" />
      <section className="panel stack">
        {state.step === "checking" && <p className="muted">Looking for the extension…</p>}
        {state.step === "connecting" && <p className="muted">Connecting…</p>}
        {state.step === "connected" && (
          <>
            <p>
              Connected (extension {state.version}). Open a Meet call with {me.partner?.name}, then click the
              Verbatim button in the toolbar or press Alt+Shift+V to record it. You can close this tab.
            </p>
            {me.recordingConsent !== "yes" && (
              <p className="notice">
                Nothing is recorded until you agree to recording on <Link href="/">your home page</Link>.
              </p>
            )}
          </>
        )}
        {state.step === "missing" && (
          <>
            <p className="muted">The Verbatim extension is not in this browser yet.</p>
            <InstallSteps />
          </>
        )}
        {state.step === "failed" && (
          <>
            <ErrorText>{state.error}</ErrorText>
            <button type="button" className="button primary" onClick={() => void connect()}>
              Try again
            </button>
          </>
        )}
      </section>
    </>
  );
}
