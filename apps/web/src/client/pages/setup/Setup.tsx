import { useEffect } from "react";
import type { Me } from "@verbatim/contract";
import { replace } from "../../lib/location";
import { Link } from "../../ui";
import { AcceptPage, CodePage, InvitePage, RolePage, StartPage } from "./Pairing";
import { ExtensionPage, MicrophonePage, RecordingPage } from "./Recording";
import { SETUP } from "./shared";

type Page = keyof typeof SETUP | "accept";

/**
 * Which setup page the user sees. Pairing comes first and cannot be skipped;
 * a page the user is past (a role already set, a pair already made) resolves
 * to the next one, so every address stays safe to revisit.
 */
function pageFor(me: Me, path: string, invite: string | null): Page {
  if (me.partner === null) {
    if (invite) return "accept";
    if (path === SETUP.code) return "code";
    if (me.role !== null) return "invite";
    return path === SETUP.role ? "role" : "start";
  }
  if (path === SETUP.extension) return "extension";
  if (path === SETUP.microphone) return "microphone";
  return "recording";
}

type Props = { me: Me; path: string; invite: string | null; onChange: () => Promise<void> };

/** One question or task per page, from the first sign-in to a ready extension. */
export function Setup({ me, path, invite, onChange }: Props) {
  const page = pageFor(me, path, invite);

  // An invite keeps its /join address until it is answered.
  useEffect(() => {
    if (page !== "accept" && path !== SETUP[page]) replace(SETUP[page]);
  }, [page, path]);

  return (
    <div className="setup">
      <header className="setup-bar">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            V
          </span>
          Verbatim
        </Link>
        <form method="post" action="/logout" className="setup-account">
          <span className="muted small-print">{me.email}</span>
          <button type="submit" className="button quiet small">
            Sign out
          </button>
        </form>
      </header>
      <main className="setup-main">
        <div className="setup-page stack-lg">
          <SetupPage page={page} me={me} invite={invite} onChange={onChange} />
        </div>
      </main>
    </div>
  );
}

function SetupPage(props: { page: Page; me: Me; invite: string | null; onChange: () => Promise<void> }) {
  const { page, me, invite, onChange } = props;
  switch (page) {
    case "accept":
      return <AcceptPage key={invite} code={invite ?? ""} onChange={onChange} />;
    case "start":
      return <StartPage />;
    case "code":
      return <CodePage me={me} onChange={onChange} />;
    case "role":
      return <RolePage onChange={onChange} />;
    case "invite":
      return <InvitePage me={me} onChange={onChange} />;
    case "recording":
      return <RecordingPage me={me} onChange={onChange} />;
    case "extension":
      return <ExtensionPage me={me} />;
    case "microphone":
      return <MicrophonePage me={me} />;
  }
}
