import { useState } from "react";
import type { Me, Role } from "@verbatim/contract";
import { api } from "../../lib/api";
import { clearInvite, inviteLink } from "../../lib/invite";
import { go, replace } from "../../lib/location";
import { usePoll, useResource } from "../../lib/useResource";
import { ErrorText, Link, Pending } from "../../ui";
import { Back, Question, SETUP, firstName, useAction } from "./shared";

const PAIR_POLL_MS = 4000;
const CODE_LENGTH = 6;

const otherRole = (role: Role): Role => (role === "tutor" ? "student" : "tutor");

/** Someone with a code takes the role opposite its owner, so only the inviter is asked for one. */
export function StartPage() {
  return (
    <Question
      title="Has your tutor or student sent you an invite code?"
      missing="Choose whether you have an invite code."
      options={[
        { value: "code", label: "Yes, I have a code" },
        { value: "invite", label: "No, I will invite them" },
      ]}
      onAnswer={(answer) => go(answer === "code" ? SETUP.code : SETUP.role)}
    />
  );
}

export function CodePage({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState(false);
  const pair = useAction();
  const entered = code.trim();

  return (
    <>
      <Back href={me.role ? SETUP.invite : SETUP.start} />
      <form
        className="stack-lg"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (entered.length !== CODE_LENGTH) {
            setInvalid(true);
            return;
          }
          void pair.run(async () => {
            await api.acceptInvite(entered);
            await onChange();
          });
        }}
      >
        <div className="stack-sm">
          <h1>
            <label htmlFor="invite-code">Enter your invite code</label>
          </h1>
          <p className="muted" id="invite-code-hint">
            It has six letters and numbers. Your partner finds it on their Verbatim page.
          </p>
          {invalid && entered.length !== CODE_LENGTH && (
            <ErrorText>Enter all six letters and numbers of the code.</ErrorText>
          )}
          <input
            id="invite-code"
            className="input code-input code-field"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            maxLength={CODE_LENGTH + 2}
            aria-describedby="invite-code-hint"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
        </div>
        <ErrorText>{pair.error}</ErrorText>
        <div>
          <button type="submit" className="button primary large" disabled={pair.busy}>
            Pair
          </button>
        </div>
      </form>
    </>
  );
}

export function RolePage({ onChange }: { onChange: () => Promise<void> }) {
  const save = useAction();
  return (
    <>
      <Back href={SETUP.start} />
      <Question<Role>
        title="Are you the tutor or the student?"
        hint="You cannot change this later."
        missing="Choose tutor or student."
        options={[
          { value: "tutor", label: "Tutor", hint: "You take notes during lessons and grade answers." },
          { value: "student", label: "Student", hint: "You practise and review your own lines." },
        ]}
        busy={save.busy}
        error={save.error}
        onAnswer={(role) =>
          void save.run(async () => {
            await api.setRole(role);
            await onChange();
          })
        }
      />
    </>
  );
}

/** The page asks for `/me` while it waits, so it moves on once the partner accepts. */
export function InvitePage({ me, onChange }: { me: Me; onChange: () => Promise<void> }) {
  const code = useResource(async () => me.inviteCode ?? (await api.createInvite()).code);
  const partner = otherRole(me.role ?? "student");
  usePoll(onChange, code.data ? PAIR_POLL_MS : null);

  return (
    <>
      <div className="stack-sm">
        <h1>Invite your {partner}</h1>
        <p className="muted">
          Send them this link. When they sign in with it, you are paired and this page moves on.
        </p>
      </div>
      {code.data ? <InviteLink code={code.data} /> : <Pending error={code.error} />}
      <p className="muted small-print">
        Your {partner} sent you a code instead? <Link href={SETUP.code}>Enter their code</Link>
      </p>
    </>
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

function skip() {
  clearInvite();
  replace(SETUP.start);
}

export function AcceptPage({ code, onChange }: { code: string; onChange: () => Promise<void> }) {
  const preview = useResource(() => api.previewInvite(code));
  const accept = useAction();

  // The address moves first, so the reload that brings the partner lands on the next setup page.
  const pair = () =>
    accept.run(async () => {
      await api.acceptInvite(code);
      replace(SETUP.recording);
      await onChange();
      clearInvite();
    });

  if (!preview.data) {
    return (
      <>
        <Pending error={preview.error} />
        {preview.error && (
          <div>
            <button type="button" className="button" onClick={skip}>
              Continue without the invite
            </button>
          </div>
        )}
      </>
    );
  }
  const { inviter, role } = preview.data;
  const name = firstName(inviter.name);
  return (
    <>
      <div className="stack-sm">
        <h1>Pair with {name}?</h1>
        <p className="muted">
          {inviter.name} invited you to Verbatim as their {role}. You will both see the lessons you record
          together, and nobody else will.
        </p>
      </div>
      <ErrorText>{accept.error}</ErrorText>
      <div className="row wrap">
        <button
          type="button"
          className="button primary large"
          disabled={accept.busy}
          onClick={() => void pair()}
        >
          Pair with {name}
        </button>
        <button type="button" className="button quiet large" disabled={accept.busy} onClick={skip}>
          Not now
        </button>
      </div>
    </>
  );
}
