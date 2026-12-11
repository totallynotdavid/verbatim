import type { ReactNode } from "react";
import type { Me } from "@verbatim/contract";
import { useExtensionStatus } from "../lib/extension";
import { Link } from "../ui";
import { SETUP, firstName } from "./setup/shared";

type Props = {
  me: Me;
  hasPlan: boolean;
  hasRecording: boolean;
  planning: boolean;
  onPlan: () => void;
};

/** The one thing that stands between the pair and a recorded lesson, or nothing once they have one. */
export function NextStep({ me, hasPlan, hasRecording, planning, onPlan }: Props) {
  const partner = firstName(me.partner?.name ?? "your partner");
  const planButton = (
    <button type="button" className="button primary" disabled={planning} onClick={onPlan}>
      Plan a lesson
    </button>
  );

  if (!me.standingConsent) {
    return (
      <Panel title="Recording is off">
        <p className="muted">Verbatim records your lessons only after you and {partner} have both agreed.</p>
        <div>
          <Link href={SETUP.recording} className="button primary">
            Agree to recording
          </Link>
        </div>
      </Panel>
    );
  }
  if (!me.partner?.standingConsent) {
    return (
      <Panel title={`Waiting for ${partner} to agree to recording`}>
        <p className="muted">
          {partner} answers on their own Verbatim page.
          {!hasPlan && " You can plan your first lesson meanwhile."}
        </p>
        {!hasPlan && <div>{planButton}</div>}
      </Panel>
    );
  }
  if (hasRecording) return null;
  if (!hasPlan) {
    return (
      <Panel title="Plan your first lesson">
        <p className="muted">Write what you want to talk about. The next recording picks it up.</p>
        <div>{planButton}</div>
      </Panel>
    );
  }
  return <RecordStep me={me} partner={partner} />;
}

function RecordStep({ me, partner }: { me: Me; partner: string }) {
  const { status } = useExtensionStatus();
  const linked = status?.ok === true && status.connected && status.account === me.email;
  return (
    <Panel title="Record your first lesson">
      <p className="muted">
        Open the Meet call with {partner}, turn on captions, and click the Verbatim button in Chrome's toolbar
        or press Alt+Shift+V.
      </p>
      {status !== null && (
        <p className="small-print">
          {linked ? (
            <Link href="/connect">Trouble connecting?</Link>
          ) : (
            <Link href={SETUP.extension}>Set up the extension on this computer</Link>
          )}
        </p>
      )}
    </Panel>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel stack-sm" aria-labelledby="next-step-title">
      <h2 id="next-step-title">{title}</h2>
      {children}
    </section>
  );
}
