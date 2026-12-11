import { useState } from "react";
import type { Me, Role } from "../../shared/model";
import { api, errorMessage } from "../lib/api";
import { ErrorText } from "../ui";

/** Role first, then pairing: the server refuses an invite without a role. */
export function Onboarding({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  return (
    <main className="center">
      <section className="panel narrow stack">
        <h1>Welcome, {me.name}</h1>
        {me.role === null ? <ChooseRole onChange={onChange} /> : <Pair me={me} onChange={onChange} />}
        <form method="post" action="/logout">
          <button type="submit" className="button quiet">
            Sign out
          </button>
        </form>
      </section>
    </main>
  );
}

function ChooseRole({ onChange }: { onChange: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (role: Role) => {
    setBusy(true);
    try {
      await api.setRole(role);
      await onChange();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p>Which side of the lesson are you on? This cannot be changed later.</p>
      <div className="choice-grid">
        <button type="button" className="choice" disabled={busy} onClick={() => void choose("student")}>
          <strong>I am the student</strong>
          <span className="muted">I practise and review my own lines.</span>
        </button>
        <button type="button" className="choice" disabled={busy} onClick={() => void choose("tutor")}>
          <strong>I am the tutor</strong>
          <span className="muted">I take notes, tag questions and grade answers.</span>
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function Pair({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  const [code, setCode] = useState(me.inviteCode);
  const [entered, setEntered] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const partner = me.role === "tutor" ? "student" : "tutor";

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };

  return (
    <div className="stack">
      <p>Pair with your {partner}. One of you shares a code, the other enters it.</p>
      <div className="stack-sm">
        <h2>Share your code</h2>
        {code ? (
          <p className="invite-code" aria-label="Your invite code">
            {code}
          </p>
        ) : (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void run(async () => setCode((await api.createInvite()).code))}
          >
            Create an invite code
          </button>
        )}
        {code && (
          <button type="button" className="button quiet" onClick={() => void onChange()}>
            My {partner} entered it
          </button>
        )}
      </div>
      <form
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api.acceptInvite(entered.trim());
            await onChange();
          });
        }}
      >
        <h2>Or enter theirs</h2>
        <div className="row">
          <input
            className="input code-input"
            value={entered}
            onChange={(event) => setEntered(event.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={6}
            aria-label="Invite code"
            autoComplete="off"
          />
          <button type="submit" className="button primary" disabled={busy || entered.trim().length !== 6}>
            Pair
          </button>
        </div>
      </form>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
