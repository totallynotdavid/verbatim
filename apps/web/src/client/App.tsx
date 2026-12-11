import { useEffect } from "react";
import type { Me } from "@verbatim/contract";
import {
  AudioLines,
  Layers,
  type LucideIcon,
  MessageCircleQuestionMark,
  Settings,
  TrendingUp,
} from "lucide-react";
import { ApiError, SIGNED_OUT_EVENT, api } from "./lib/api";
import { clearInvite, pendingInvite } from "./lib/invite";
import type { Tone } from "./lib/labels";
import { useLocation } from "./lib/location";
import { useResource } from "./lib/useResource";
import { ConnectPage } from "./pages/Connect";
import { LessonsPage } from "./pages/Lessons";
import { PrivacyPage } from "./pages/Privacy";
import { QuestionsPage } from "./pages/Questions";
import { QueuePage } from "./pages/Queue";
import { SettingsPage } from "./pages/Settings";
import { SignIn } from "./pages/SignIn";
import { TrendsPage } from "./pages/Trends";
import { Setup } from "./pages/setup/Setup";
import { SETUP } from "./pages/setup/shared";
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
  const path = new URL(useLocation(), location.origin).pathname;

  useEffect(() => {
    const onSignedOut = () => void reload();
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [reload]);

  // The store listing links here, so it renders without an account.
  if (path === "/privacy") return <PrivacyPage />;
  if (!viewer.data) {
    return (
      <main className="center">
        <Pending error={viewer.error} />
      </main>
    );
  }
  const { me } = viewer.data;
  const invite = pendingInvite();
  if (!me) return <SignIn invited={invite !== null} />;
  if (me.partner === null || path.startsWith(SETUP.start)) {
    return <Setup me={me} path={path} invite={invite} onChange={reload} />;
  }
  return <Shell me={me} reloadMe={reload} />;
}

const NAV: { href: string; label: string; icon: LucideIcon; tone: Tone }[] = [
  { href: "/", label: "Lessons", icon: AudioLines, tone: "blue" },
  { href: "/review", label: "Review", icon: Layers, tone: "orange" },
  { href: "/questions", label: "Questions", icon: MessageCircleQuestionMark, tone: "purple" },
  { href: "/trends", label: "Trends", icon: TrendingUp, tone: "green" },
  { href: "/settings", label: "Settings", icon: Settings, tone: "neutral" },
];

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

function Shell({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  const path = new URL(useLocation(), location.origin).pathname;
  const lessonId = /^\/lessons\/([^/]+)$/.exec(path)?.[1];
  const section = lessonId ? "/" : path;
  const partner = me.partner?.name ?? "";
  // A paired user has nothing to accept, so a pending invite link resolves to home.
  useEffect(clearInvite, []);

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark" aria-hidden="true">
            V
          </span>
          Verbatim
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon, tone }) => (
            <Link key={href} href={href} current={section === href}>
              <Icon className="nav-icon" data-tone={tone} size={16} aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <p className="pair" title={partner}>
            <span className="avatar" aria-hidden="true">
              {initials(partner)}
            </span>
            <span className="pair-text">
              <span className="pair-role">{me.role === "tutor" ? "Tutoring" : "Learning with"}</span>
              {partner}
            </span>
          </p>
          <Link href="/privacy" className="sidebar-link">
            Privacy
          </Link>
        </div>
      </aside>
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
