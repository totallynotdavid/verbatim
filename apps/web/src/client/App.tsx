import { useEffect } from "react";
import type { Me } from "@verbatim/contract";
import { ApiError, SIGNED_OUT_EVENT, api } from "./lib/api";
import { useLocation } from "./lib/location";
import { useResource } from "./lib/useResource";
import { ConnectPage } from "./pages/Connect";
import { LessonsPage } from "./pages/Lessons";
import { Onboarding } from "./pages/Onboarding";
import { QuestionsPage } from "./pages/Questions";
import { QueuePage } from "./pages/Queue";
import { SettingsPage } from "./pages/Settings";
import { SignIn } from "./pages/SignIn";
import { TrendsPage } from "./pages/Trends";
import { ReviewPage } from "./review/ReviewPage";
import { Link, Pending } from "./ui";

/** A signed-out visitor loads as `{ me: null }`, so it differs from a load still in flight. */
async function loadViewer(): Promise<{ me: Me | null }> {
  try {
    return { me: await api.me() };
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) return { me: null };
    throw cause;
  }
}

export function App() {
  const viewer = useResource(loadViewer);
  const { reload } = viewer;

  useEffect(() => {
    const onSignedOut = () => void reload();
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [reload]);

  if (!viewer.data) {
    return (
      <main className="center">
        <Pending error={viewer.error} />
      </main>
    );
  }
  const { me } = viewer.data;
  if (!me) return <SignIn />;
  if (me.role === null || me.partner === null) return <Onboarding me={me} onChange={reload} />;
  return <Shell me={me} reloadMe={reload} />;
}

const NAV = [
  { href: "/", label: "Lessons" },
  { href: "/review", label: "Review" },
  { href: "/questions", label: "Questions" },
  { href: "/trends", label: "Trends" },
  { href: "/settings", label: "Settings" },
];

function Shell({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  const path = new URL(useLocation(), location.origin).pathname;
  const lessonId = /^\/lessons\/([^/]+)$/.exec(path)?.[1];
  const section = lessonId ? "/" : path;

  return (
    <div className="shell">
      <header className="topbar">
        <Link href="/" className="brand">
          Verbatim
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} current={section === item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <span className="muted topbar-pair">
          {me.role === "tutor" ? "Tutoring" : "Learning with"} {me.partner?.name}
        </span>
      </header>
      <main className="page">
        <Route path={path} lessonId={lessonId} me={me} reloadMe={reloadMe} />
      </main>
    </div>
  );
}

function Route(props: { path: string; lessonId: string | undefined; me: Me; reloadMe: () => Promise<void> }) {
  const { path, lessonId, me, reloadMe } = props;
  if (lessonId) return <ReviewPage key={lessonId} lessonId={lessonId} />;
  switch (path) {
    case "/":
      return <LessonsPage me={me} />;
    case "/review":
      return <QueuePage me={me} />;
    case "/questions":
      return <QuestionsPage me={me} />;
    case "/trends":
      return <TrendsPage />;
    case "/settings":
      return <SettingsPage me={me} reloadMe={reloadMe} />;
    case "/connect":
      return <ConnectPage me={me} />;
    default:
      return (
        <p>
          Nothing lives at this address. <Link href="/">Go to your lessons</Link>.
        </p>
      );
  }
}
