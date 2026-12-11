import { useState } from "react";
import type { Me, Role } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { clearInvite, inviteLink } from "../lib/invite";
import { usePoll, useResource } from "../lib/useResource";
import { ErrorText, Pending } from "../ui";

const PAIR_POLL_MS = 4000;
const STEP_NAMES = ["Your role", "Pair up", "Get ready"];

const otherRole = (role: Role): Role => (role === "tutor" ? "student" : "tutor");

/**
 * Role first, then pairing: the server refuses to make an invite without a
 * role. An invite link skips the role, because the inviter's role settles it.
 */
export function Onboarding(props: { me: Me; invite: string | null; onChange: () => Promise<void> }) {
  const { me, onChange } = props;
  const [invite, setInvite] = useState(props.invite);
  const dropInvite = () => {
    clearInvite();
    setInvite(null);
  };

  return (
    <main className="center">
      <section className="panel onboarding stack">
        <Steps current={invite || me.role === null ? 0 : 1} />
        <h1>Welcome, {me.name.split(" ")[0]}</h1>
        {invite ? (
          <AcceptInvite key={invite} code={invite} onChange={onChange} onSkip={dropInvite} />
        ) : me.role === null ? (
          <ChooseRole onChange={onChange} />
        ) : (
          <Pair me={me} onChange={onChange} />
        )}
        <form method="post" action="/logout" className="onboarding-foot">
          <span className="muted small-print">Signed in as {me.email}</span>
          <button type="submit" className="button quiet small">
            Sign out
          </button>
        </form>
      </section>
    </main>
  );
}

function Steps({ current }: { current: number }) {
  return (
    <ol className="progress" aria-label="Setup steps">
      {STEP_NAMES.map((name, index) => (
        <li key={name} data-state={index < current ? "done" : index === current ? "current" : "next"}>
          <span aria-hidden="true">{index + 1}</span>
          {name}
        </li>
      ))}
    </ol>
  );
}

function AcceptInvite(props: { code: string; onChange: () => Promise<void>; onSkip: () => void }) {
  const { code, onChange, onSkip } = props;
  const preview = useResource(() => api.previewInvite(code));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.acceptInvite(code);
      clearInvite();
      await onChange();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  if (!preview.data) {
    return (
      <div className="stack">
        <Pending error={preview.error} />
        {preview.error && (
          <button type="button" className="button" onClick={onSkip}>
            Continue without the invite
          </button>
        )}
      </div>
    );
  }
  const { inviter, role } = preview.data;
  return (
    <div className="stack">
      <p className="invite-card">
        <strong>{inviter.name}</strong> invited you to Verbatim as their {role}.
      </p>
      <p className="muted">
        Accepting pairs your accounts. You both see the lessons you record together, and nobody else does.
      </p>
      <div className="row wrap">
        <button type="button" className="button primary" disabled={busy} onClick={() => void accept()}>
          Accept and pair with {inviter.name.split(" ")[0]}
        </button>
        <button type="button" className="button quiet" disabled={busy} onClick={onSkip}>
          Not now
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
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

/** The page asks for `/me` while it waits, so it moves on once the partner accepts the link. */
function Pair({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  const code = useResource(async () => me.inviteCode ?? (await api.createInvite()).code);
  const partner = otherRole(me.role ?? "student");
  usePoll(onChange, code.data ? PAIR_POLL_MS : null);

  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <h2>Invite your {partner}</h2>
        <p className="muted">
          Send them this link. When they open it and sign in, you are paired and this page moves on by itself.
        </p>
        {code.data ? <InviteLink code={code.data} /> : <Pending error={code.error} />}
      </div>
      <EnterCode partner={partner} onChange={onChange} />
    </div>
  );
}

function InviteLink({ code }: { code: string }) {
  const link = inviteLink(code);
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator.share === "function";

  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="stack-sm">
      <div className="invite-link">
        <input
          className="input"
          readOnly
          value={link}
          aria-label="Invite link"
          onFocus={(e) => e.target.select()}
        />
        <button type="button" className="button primary" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy link"}
        </button>
        {canShare && (
          <button
            type="button"
            className="button"
            onClick={() => void navigator.share({ title: "Verbatim", url: link }).catch(() => undefined)}
          >
            Share
          </button>
        )}
      </div>
      <p className="muted small-print">
        Or read them the code <span className="invite-code">{code}</span>
      </p>
      <p className="waiting muted small-print" aria-live="polite">
        Waiting for them to join…
      </p>
    </div>
  );
}

function EnterCode({ partner, onChange }: { partner: Role; onChange: () => Promise<void> }) {
  const [entered, setEntered] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pair = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.acceptInvite(entered.trim());
      await onChange();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <form
      className="stack-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void pair();
      }}
    >
      <h2>Got a code from your {partner}?</h2>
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
        <button type="submit" className="button" disabled={busy || entered.trim().length !== 6}>
          Pair
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
