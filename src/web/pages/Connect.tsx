import { useEffect, useEffectEvent, useState } from "react";
import type { Me } from "../../shared/model";
import { api, errorMessage } from "../lib/api";
import { connectExtension, pingExtension } from "../lib/extension";
import { ErrorText, Link, PageHeader } from "../ui";

type State =
  | { step: "checking" }
  | { step: "missing"; error: string }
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
      const issued = await api.issueToken("Chrome extension");
      const reply = await connectExtension(issued.token, me.email);
      if (reply.ok) setState({ step: "connected", version: reply.extensionVersion });
      else {
        await api.revokeToken(issued.id);
        setState({ step: "failed", error: reply.error });
      }
    } catch (cause) {
      setState({ step: "failed", error: errorMessage(cause) });
    }
  };

  const onPinged = useEffectEvent((reply: Awaited<ReturnType<typeof pingExtension>>) => {
    if (reply.ok) void connect();
    else setState({ step: "missing", error: reply.error });
  });

  // The live flag keeps StrictMode's second mount from issuing a second token.
  useEffect(() => {
    let live = true;
    void pingExtension().then((reply) => {
      if (live) onPinged(reply);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <>
      <PageHeader title="Connect the extension" />
      <section className="panel stack">
        {!me.standingConsent && (
          <p className="notice">
            The extension records nothing until you agree to recording in{" "}
            <Link href="/settings">settings</Link>.
          </p>
        )}
        {state.step === "checking" && <p className="muted">Looking for the extension…</p>}
        {state.step === "connecting" && <p className="muted">Connecting…</p>}
        {state.step === "connected" && (
          <p>
            Connected (extension {state.version}). Join a Meet call with {me.partner?.name} and the extension
            records it. You can close this tab.
          </p>
        )}
        {state.step === "missing" && (
          <>
            <ErrorText>{state.error}</ErrorText>
            <p className="muted">
              Install the Verbatim extension in Chrome, then reload this page. The extension only talks to
              this site.
            </p>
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
