import { type ReactNode, useState } from "react";
import type { Me } from "@verbatim/contract";
import { Check } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { allowMicrophone, linkExtension, useExtensionStatus } from "../lib/extension";
import { ErrorText, Link } from "../ui";

type Props = {
  me: Me;
  reloadMe: () => Promise<void>;
  hasPlan: boolean;
  hasRecording: boolean;
  onPlan: () => void;
};

const firstName = (name: string) => name.split(" ")[0] ?? name;

/** Shown on the home page until both have agreed and the pair has a recorded lesson. */
export function GetReady({ me, reloadMe, hasPlan, hasRecording, onPlan }: Props) {
  const extension = useExtensionStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const partner = firstName(me.partner?.name ?? "your partner");
  const status = extension.status;
  const installed = status?.ok === true;
  const linked = status?.ok === true && status.connected && status.account === me.email;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  const agree = () =>
    run(async () => {
      await api.setConsent(true);
      await reloadMe();
    });

  const connect = () =>
    run(async () => {
      const reply = await linkExtension(me.email);
      if (!reply.ok) throw new Error(reply.error);
      extension.refresh();
    });

  const microphone = () =>
    run(async () => {
      const reply = await allowMicrophone();
      if (!reply.ok) throw new Error(reply.error);
    });

  return (
    <section className="panel get-ready stack" aria-labelledby="get-ready-title">
      <div className="stack-sm">
        <h2 id="get-ready-title">Get ready for your first lesson</h2>
        <p className="muted">A few things, once. This list goes away after your first recorded lesson.</p>
      </div>
      <ol className="checklist">
        <Item
          done={me.standingConsent}
          title="Agree to recording"
          action={
            <button
              type="button"
              className="button primary small"
              disabled={busy}
              onClick={() => void agree()}
            >
              I agree
            </button>
          }
        >
          Verbatim records a call only after both of you agree. You can stop at any time in settings.
        </Item>
        <Item done={me.partner?.standingConsent ?? false} title={`${partner} agrees to recording`}>
          Waiting for {partner}. They agree from their own home page.
        </Item>
        <Item done={installed} title="Add the Verbatim extension to Chrome">
          {status === null
            ? "Looking for the extension…"
            : "Only the person who starts the recording needs it. Install it, then come back to this tab."}
        </Item>
        <Item
          done={linked}
          blocked={!installed}
          title="Connect the extension to your account"
          action={
            <button
              type="button"
              className="button primary small"
              disabled={busy}
              onClick={() => void connect()}
            >
              Connect
            </button>
          }
        >
          {status?.ok && status.connected && status.account
            ? `It is connected to ${status.account}.`
            : "So it saves lessons to your account."}
        </Item>
        <Item
          done={status?.ok === true && status.microphone === "granted"}
          blocked={!installed}
          title="Allow the microphone"
          action={
            <button type="button" className="button small" disabled={busy} onClick={() => void microphone()}>
              Allow microphone
            </button>
          }
        >
          {status?.ok && status.microphone === "denied"
            ? "Chrome blocked it. Allow it in the page that opens, from the icon in its address bar."
            : "Without it the recording holds your partner but not you."}
        </Item>
        <Item
          done={hasPlan || hasRecording}
          title="Plan your first lesson"
          action={
            <button type="button" className="button small" onClick={onPlan}>
              Plan a lesson
            </button>
          }
        >
          Write what you want to talk about. The next recording picks it up.
        </Item>
        <Item done={hasRecording} title={`Record a lesson with ${partner}`}>
          Open the Meet call, turn on captions, and click the Verbatim button in Chrome's toolbar or press
          Alt+Shift+V. That starts the lesson with captions and audio.{" "}
          <Link href="/connect">Trouble connecting?</Link>
        </Item>
      </ol>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

type ItemProps = {
  done: boolean;
  title: string;
  /** A step that waits on an earlier one: its action stays hidden until then. */
  blocked?: boolean;
  action?: ReactNode;
  children: ReactNode;
};

function Item({ done, title, blocked = false, action, children }: ItemProps) {
  return (
    <li className="checklist-item" data-state={done ? "done" : blocked ? "blocked" : "open"}>
      <span className="checklist-mark" aria-hidden="true">
        {done && <Check size={12} strokeWidth={3} />}
      </span>
      <div className="checklist-body">
        <strong>
          {title}
          {done && <span className="visually-hidden"> (done)</span>}
        </strong>
        {!done && (
          <div className="checklist-detail">
            <p className="muted">{children}</p>
            {!blocked && action}
          </div>
        )}
      </div>
    </li>
  );
}
