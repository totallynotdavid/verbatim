import { type ReactNode, useState } from "react";
import { followLink } from "./lib/location";
import type { Tone } from "./lib/labels";
import { splitByRanges } from "./lib/textRange";

export function Link(props: { href: string; className?: string; current?: boolean; children: ReactNode }) {
  return (
    <a
      href={props.href}
      className={props.className}
      aria-current={props.current ? "page" : undefined}
      onClick={followLink}
    >
      {props.children}
    </a>
  );
}

export function Badge({ tone, title, children }: { tone: Tone; title?: string; children: ReactNode }) {
  return (
    <span className="badge" data-tone={tone} title={title}>
      {children}
    </span>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

/** The Google photo, or the person's initials without one or when it fails to load. */
export function Avatar({
  name,
  picture,
  large = false,
}: {
  name: string;
  picture: string | null;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const className = large ? "avatar large" : "avatar";
  if (picture && !failed) {
    return (
      <img
        className={className}
        src={picture}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className={className} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="error" role="alert">
      {children}
    </p>
  );
}

/** What a page shows while its data loads, or after the load failed. */
export function Pending({ error }: { error: string | null }) {
  return error ? <ErrorText>{error}</ErrorText> : <p className="muted">Loading…</p>;
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {children}
    </header>
  );
}

/** A transcript line with one noted stretch marked. */
export function MarkedLine({ text, start, end }: { text: string; start: number | null; end: number | null }) {
  if (start === null || end === null) return <>{text}</>;
  return (
    <>
      {splitByRanges(text, [{ start, end }]).map((piece) =>
        piece.covering.length > 0 ? <mark key={piece.start}>{piece.text}</mark> : piece.text,
      )}
    </>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}
