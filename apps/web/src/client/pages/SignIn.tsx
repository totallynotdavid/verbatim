import { ErrorText, Link } from "../ui";

const STEPS = [
  { title: "Plan the lesson", body: "Write the topics and readings you want to cover, together." },
  { title: "Talk on Google Meet", body: "One click records the call with its captions and audio." },
  { title: "Review every line", body: "Notes, better wordings and questions come back as practice cards." },
];

export function SignIn({ invited }: { invited: boolean }) {
  const failed = new URLSearchParams(location.search).get("login") === "failed";
  return (
    <main className="welcome">
      <section className="welcome-intro stack-lg">
        <p className="brand">
          <span className="brand-mark" aria-hidden="true">
            V
          </span>
          Verbatim
        </p>
        <div className="stack-sm">
          <h1 className="welcome-title">Your language lessons, word for word.</h1>
          <p className="muted welcome-lead">
            For a tutor and a student who meet on Google Meet. Verbatim keeps what was said, so you can come
            back to it and practise it.
          </p>
        </div>
        <ol className="steps">
          {STEPS.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong>
              <span className="muted">{step.body}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="panel welcome-card stack">
        <h2>{invited ? "You have an invite" : "Sign in"}</h2>
        <p className="muted">
          {invited
            ? "Sign in with Google to accept it and pair with your partner."
            : "Use your Google account. New here? Signing in creates your account."}
        </p>
        {failed && <ErrorText>Sign-in did not finish. Try again.</ErrorText>}
        <a className="button primary large" href="/auth/google">
          Continue with Google
        </a>
        <p className="muted small-print">
          Nothing is recorded until both of you agree. <Link href="/privacy">Privacy policy</Link>
        </p>
      </section>
    </main>
  );
}
