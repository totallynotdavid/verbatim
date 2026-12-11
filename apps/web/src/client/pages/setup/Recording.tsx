import { useEffect, useRef } from "react";
import type { Me } from "@verbatim/contract";
import { api } from "../../lib/api";
import { allowMicrophone, linkExtension, useExtensionStatus } from "../../lib/extension";
import { go, replace } from "../../lib/location";
import { ErrorText, Link } from "../../ui";
import { InstallSteps } from "../InstallSteps";
import { Back, Question, SETUP, firstName, useAction } from "./shared";

const partnerName = (me: Me) => firstName(me.partner?.name ?? "your partner");

export function RecordingPage({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  const partner = partnerName(me);
  const save = useAction();
  return (
    <Question
      title={`Can Verbatim record your lessons with ${partner}?`}
      hint={
        <>
          Verbatim records a Meet call only when you and {partner} have both said yes. {partner} sees your
          answer, and you can change it in Settings. <Link href="/privacy">How recordings are kept</Link>
        </>
      }
      missing="Choose whether Verbatim can record your lessons."
      options={[
        { value: "yes", label: "Yes, record our lessons" },
        { value: "no", label: "No, do not record" },
      ]}
      initial={me.recordingConsent ?? undefined}
      busy={save.busy}
      error={save.error}
      onAnswer={(answer) =>
        void save.run(async () => {
          if (answer !== me.recordingConsent) {
            await api.setConsent(answer);
            await onChange();
          }
          go(answer === "yes" ? SETUP.extension : "/");
        })
      }
    />
  );
}

/** Whether this browser's extension is installed, and linked to this account. */
function useExtension(me: Me) {
  const extension = useExtensionStatus();
  const status = extension.status;
  const installed = status?.ok === true;
  const linked = status?.ok === true && status.connected && status.account === me.email;
  const microphone = status?.ok === true ? status.microphone : null;
  return { ...extension, installed, linked, microphone };
}

/**
 * Connects a found extension without a click, then moves on to the microphone.
 * The address is replaced, so Back from the next page does not bounce here.
 */
export function ExtensionPage({ me }: { me: Me }) {
  const { status, refresh, installed, linked } = useExtension(me);
  const connect = useAction();
  // StrictMode mounts effects twice; one attempt keeps it to one token.
  const tried = useRef(false);

  const link = () =>
    connect.run(async () => {
      const reply = await linkExtension(me.email);
      if (!reply.ok) throw new Error(reply.error);
      refresh();
    });

  useEffect(() => {
    if (!installed || linked || tried.current) return;
    tried.current = true;
    void link();
  });

  useEffect(() => {
    if (linked) replace(SETUP.microphone);
  }, [linked]);

  return (
    <>
      <Back href={SETUP.recording} />
      <div className="stack-sm">
        <h1>Add the extension to Chrome</h1>
        <p className="muted">
          Verbatim records the call through a Chrome extension. Only the person who starts the recording needs
          it.
        </p>
      </div>
      {status === null ? (
        <p className="muted">Looking for the extension…</p>
      ) : !installed ? (
        <div className="stack">
          <InstallSteps />
          <p className="waiting muted small-print" aria-live="polite">
            Waiting for the extension…
          </p>
        </div>
      ) : connect.error ? (
        <div className="stack-sm">
          <ErrorText>{connect.error}</ErrorText>
          <div>
            <button type="button" className="button primary large" onClick={() => void link()}>
              Try again
            </button>
          </div>
        </div>
      ) : (
        <p className="muted">Connecting…</p>
      )}
      <p>
        <Link href="/">Skip for now</Link>
      </p>
    </>
  );
}

export function MicrophonePage({ me }: { me: Me }) {
  const { status, installed, linked, microphone } = useExtension(me);
  const allow = useAction();
  const partner = partnerName(me);

  useEffect(() => {
    if (status !== null && !linked) replace(SETUP.extension);
  }, [status, linked]);

  if (!installed) return <p className="muted">Looking for the extension…</p>;
  return (
    <>
      <Back href={SETUP.recording} />
      <div className="stack-sm">
        <h1>Allow the microphone</h1>
        <p className="muted">
          Without it, the recording holds {partner}'s voice but not yours. Chrome asks once, in a tab the
          extension opens.
        </p>
      </div>
      {microphone === "granted" ? (
        <>
          <p>The microphone is allowed. You are ready to record.</p>
          <div>
            <Link href="/" className="button primary large">
              Go to your lessons
            </Link>
          </div>
        </>
      ) : (
        <>
          {microphone === "denied" && (
            <p className="notice">
              Chrome blocked it. Allow it in the tab that opens, from the icon in its address bar.
            </p>
          )}
          <ErrorText>{allow.error}</ErrorText>
          <div className="row wrap">
            <button
              type="button"
              className="button primary large"
              disabled={allow.busy}
              onClick={() =>
                void allow.run(async () => {
                  const reply = await allowMicrophone();
                  if (!reply.ok) throw new Error(reply.error);
                })
              }
            >
              Allow microphone
            </button>
            <Link href="/" className="button quiet large">
              Skip for now
            </Link>
          </div>
        </>
      )}
    </>
  );
}
