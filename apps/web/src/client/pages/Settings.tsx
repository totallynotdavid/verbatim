import { useState } from "react";
import { MAX_NAME_LENGTH, type Me } from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { formatDateTime } from "../lib/format";
import { useResource } from "../lib/useResource";
import { Avatar, ErrorText, Link, PageHeader, Pending } from "../ui";
import { useAction } from "./setup/shared";

type Props = { me: Me; reloadMe: () => Promise<void> };

export function SettingsPage({ me, reloadMe }: Props) {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="stack-lg">
        <Profile key={me.name} me={me} reloadMe={reloadMe} />
        <Partner me={me} reloadMe={reloadMe} />
        {me.partner && <Consent me={me} reloadMe={reloadMe} />}
        <Tokens />
        <YourData />
        <DeleteAccount me={me} />
      </div>
    </>
  );
}

function Profile({ me, reloadMe }: Props) {
  const [name, setName] = useState(me.name);
  const save = useAction();
  const changed = name.trim() !== me.name;

  return (
    <section className="panel stack-sm">
      <h2>Profile</h2>
      <div className="profile">
        <Avatar name={me.name} picture={me.picture} large />
        <span className="stack-sm">
          <span>
            {me.email} <span className="muted">· {me.role === "tutor" ? "Tutor" : "Student"}</span>
          </span>
          <span className="muted small-print">Your photo comes from your Google account.</span>
        </span>
      </div>
      <form
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void save.run(async () => {
            await api.rename(name);
            await reloadMe();
          });
        }}
      >
        <label className="field">
          <span>Name</span>
          <input
            className="input"
            value={name}
            maxLength={MAX_NAME_LENGTH}
            autoComplete="name"
            aria-describedby="name-hint"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <p className="muted small-print" id="name-hint">
          Use the name Google Meet shows for you. Verbatim matches the speaker of each caption by it.
        </p>
        <ErrorText>{save.error}</ErrorText>
        <div className="row">
          <button type="submit" className="button" disabled={save.busy || !changed}>
            Save name
          </button>
        </div>
      </form>
      <form method="post" action="/logout">
        <button type="submit" className="button quiet">
          Sign out
        </button>
      </form>
    </section>
  );
}

function Partner({ me, reloadMe }: Props) {
  const [confirming, setConfirming] = useState(false);
  const leave = useAction();
  const partner = me.partner;

  if (!partner) {
    return (
      <section className="panel stack-sm">
        <h2>Partner</h2>
        <p className="muted">You have no partner. Your past lessons stay here to read.</p>
        <div>
          <Link href="/setup" className="button primary">
            Find a partner
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="panel stack-sm">
      <h2>Partner</h2>
      <div className="profile">
        <Avatar name={partner.name} picture={partner.picture} />
        <span>
          {me.role === "tutor" ? "You tutor" : "You learn with"} <strong>{partner.name}</strong>.
        </span>
      </div>
      {confirming ? (
        <div className="stack-sm">
          <p>
            Leave {partner.name}? You both keep your past lessons to read, but no one can add notes to them.
            Lessons you planned and never held are deleted. {partner.name} sees that you left.
          </p>
          <ErrorText>{leave.error}</ErrorText>
          <div className="row">
            <button
              type="button"
              className="button danger"
              disabled={leave.busy}
              onClick={() =>
                void leave.run(async () => {
                  await api.leavePartner();
                  await reloadMe();
                })
              }
            >
              Leave {partner.name}
            </button>
            <button type="button" className="button quiet" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button type="button" className="button" onClick={() => setConfirming(true)}>
            Leave partner
          </button>
        </div>
      )}
    </section>
  );
}

function Consent({ me, reloadMe }: Props) {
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

function YourData() {
  return (
    <section className="panel stack-sm">
      <h2>Your data</h2>
      <p className="muted">
        One JSON file with your lessons, their agendas, transcripts and notes, your review cards and your
        takes. Recordings stay on the site to play.
      </p>
      <div>
        <a href={api.exportUrl} className="button" download>
          Download your data
        </a>
      </div>
    </section>
  );
}

function DeleteAccount({ me }: { me: Me }) {
  const [typed, setTyped] = useState("");
  const remove = useAction();
  const matches = typed.trim().toLowerCase() === me.email;

  return (
    <section className="panel stack-sm danger-zone">
      <h2>Delete account</h2>
      <p className="muted">
        This deletes your account now and cannot be undone. Your review cards, retries, practice takes and
        model recordings go with it.
        {me.partner || me.hasLessons
          ? ` Lessons you had with a partner stay with them, with your name shown as “Former ${me.role ?? "member"}”. Download your data first if you want a copy.`
          : ""}
      </p>
      <form
        className="stack-sm"
        onSubmit={(event) => {
          event.preventDefault();
          void remove.run(async () => {
            await api.deleteAccount(typed);
            location.assign("/");
          });
        }}
      >
        <label className="field">
          <span>Type {me.email} to confirm</span>
          <input
            className="input"
            type="email"
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <ErrorText>{remove.error}</ErrorText>
        <div className="row">
          <button type="submit" className="button danger" disabled={remove.busy || !matches}>
            Delete my account
          </button>
        </div>
      </form>
    </section>
  );
}
