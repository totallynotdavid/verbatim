import { type ReactNode, useId, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { errorMessage } from "../../lib/api";
import { ErrorText, Link } from "../../ui";

export const SETUP = {
  start: "/setup",
  code: "/setup/code",
  role: "/setup/role",
  invite: "/setup/invite",
  recording: "/setup/recording",
  extension: "/setup/extension",
  microphone: "/setup/microphone",
} as const;

export const firstName = (name: string) => name.split(" ")[0] ?? name;

export function Back({ href }: { href: string }) {
  return (
    <Link href={href} className="back">
      <ChevronLeft size={14} aria-hidden="true" />
      Back
    </Link>
  );
}

/** One request at a time, with its failure kept for the page to show. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    }
    setBusy(false);
  };
  return { busy, error, run };
}

type Option<T> = { value: T; label: string; hint?: string };

type QuestionProps<T> = {
  title: string;
  hint?: ReactNode;
  options: Option<T>[];
  initial?: T;
  /** Shown when the user continues without choosing. */
  missing: string;
  busy?: boolean;
  error?: string | null;
  onAnswer: (value: T) => void;
};

/** A page that asks one question: the heading is the question, the radios its answers. */
export function Question<T extends string>(props: QuestionProps<T>) {
  const { title, hint, options, missing, busy = false, error = null, onAnswer } = props;
  const [value, setValue] = useState<T | undefined>(props.initial);
  const [unanswered, setUnanswered] = useState(false);
  const name = useId();

  return (
    <form
      className="stack-lg"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (value === undefined) setUnanswered(true);
        else onAnswer(value);
      }}
    >
      <fieldset className="question">
        <legend>
          <h1>{title}</h1>
        </legend>
        {hint && <p className="muted">{hint}</p>}
        {unanswered && value === undefined && <ErrorText>{missing}</ErrorText>}
        <div className="radios">
          {options.map((option) => (
            <label key={option.value} className="radio">
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                onChange={() => setValue(option.value)}
              />
              <span className="radio-text">
                <strong>{option.label}</strong>
                {option.hint && <span className="muted">{option.hint}</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <ErrorText>{error}</ErrorText>
      <div>
        <button type="submit" className="button primary large" disabled={busy}>
          Continue
        </button>
      </div>
    </form>
  );
}
