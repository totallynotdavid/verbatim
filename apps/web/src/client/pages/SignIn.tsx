import { ErrorText, Link } from "../ui";

export function SignIn() {
  const failed = new URLSearchParams(location.search).get("login") === "failed";
  return (
    <main className="center">
      <section className="panel narrow stack">
        <h1>Verbatim</h1>
        <p className="muted">
          Record a Google Meet lesson with its captions, then review every line with your tutor.
        </p>
        {failed && <ErrorText>Sign-in did not finish. Try again.</ErrorText>}
        <a className="button primary" href="/auth/google">
          Sign in with Google
        </a>
        <p className="muted small-print">
          <Link href="/privacy">Privacy policy</Link>
        </p>
      </section>
    </main>
  );
}
