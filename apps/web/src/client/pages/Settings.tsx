import { useState } from "react";
import type { Me } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useResource } from "../lib/useResource";
import { ErrorText, Link, PageHeader, Pending } from "../ui";

export function SettingsPage({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="stack-lg">
        <Account me={me} />
        <Consent me={me} reloadMe={reloadMe} />
        <Tokens />
      </div>
    </>
  );
}

function Account({ me }: { me: Me }) {
  return (
    <section className="panel stack-sm">
      <h2>Account</h2>
      <p>
        {me.name} <span className="muted">· {me.email}</span>
      </p>
      <p className="muted">
        {me.role === "tutor" ? "Tutor" : "Student"}, paired with {me.partner?.name}.
      </p>
      <form method="post" action="/logout">
        <button type="submit" className="button">
          Sign out
        </button>
      </form>
    </section>
  );
}

function Consent({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.setConsent(agreed ? "no" : "yes");
      await reloadMe();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  const agreed = me.recordingConsent === "yes";
  const partner = me.partner?.name ?? "Your partner";
  const partnerAnswer = {
    yes: `${partner} has agreed.`,
    no: `${partner} said no.`,
    none: `${partner} has not answered yet.`,
  }[me.partner?.recordingConsent ?? "none"];

  return (
    <section className="panel stack-sm">
      <h2>Recording</h2>
      <label className="check">
        <input type="checkbox" checked={agreed} disabled={busy} onChange={() => void toggle()} />
        <span>I agree that Meet calls with {partner} are recorded, with their captions and audio.</span>
      </label>
      <p className="muted">
        {partnerAnswer} A lesson is recorded only when both of you agree. Turning this off stops new
        recordings; past lessons stay. <Link href="/privacy">How recordings are kept</Link>
      </p>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

function Tokens() {
  const tokens = useResource(api.tokens);
  const [error, setError] = useState<string | null>(null);

  const revoke = async (id: string) => {
    setError(null);
    try {
      await api.revokeToken(id);
      await tokens.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <section className="panel stack-sm">
      <h2>Connected extensions</h2>
      <p className="muted">
        Each connection holds a token that records for you. Revoke one you no longer use.{" "}
        <Link href="/connect">Connect this browser</Link>.
      </p>
      {!tokens.data ? (
        <Pending error={tokens.error} />
      ) : tokens.data.length === 0 ? (
        <p className="muted">No extension is connected.</p>
      ) : (
        <ul className="list">
          {tokens.data.map((token) => (
            <li key={token.id} className="list-row">
              <span className="list-main">
                <strong>{token.name}</strong>
                <span className="muted">
                  Connected {formatDateTime(token.createdAt)}
                  {token.lastUsedAt ? ` · last used ${formatDateTime(token.lastUsedAt)}` : " · never used"}
                </span>
              </span>
              <button type="button" className="button danger" onClick={() => void revoke(token.id)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
