import { useState } from "react";
import {
  MAX_READING_LENGTH,
  MAX_TOPIC_LENGTH,
  type AgendaItemView,
  type AgendaKind,
  type Review,
} from "@verbatim/contract";
import { api, errorMessage } from "../lib/api";
import { Badge, Empty, ErrorText } from "../ui";

/** Topics and readings either side adds before, during or after the lesson. */
export function AgendaPanel(props: { review: Review; reload: () => Promise<void> }) {
  const { review } = props;
  return (
    <div className="stack">
      {review.agenda.length === 0 ? (
        <Empty title="Nothing planned">
          <p className="muted">
            Add a topic to talk about, or a reading the student reads aloud. The Reading tab then shows how
            the reading came out.
          </p>
        </Empty>
      ) : (
        <ul className="list">
          {review.agenda.map((item) => (
            <AgendaRow key={item.id} item={item} reload={props.reload} />
          ))}
        </ul>
      )}
      <AgendaForm lessonId={review.lesson.id} reload={props.reload} />
    </div>
  );
}

function useAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reload();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act };
}

function AgendaRow({ item, reload }: { item: AgendaItemView; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const [body, setBody] = useState(item.body ?? "");
  const { busy, error, act } = useAction(reload);
  const reading = item.kind === "reading";

  const save = async () => {
    const patch = reading ? { text: text.trim(), body: body.trim() } : { text: text.trim() };
    if (await act(() => api.editAgendaItem(item.id, patch))) setEditing(false);
  };

  return (
    <li className="note stack-sm">
      <div className="row wrap">
        <Badge tone={reading ? "purple" : "blue"}>{reading ? "Reading" : "Topic"}</Badge>
        <span className="muted">{item.authorName ?? ""}</span>
      </div>
      {editing ? (
        <AgendaFields kind={item.kind} text={text} body={body} onText={setText} onBody={setBody} />
      ) : reading ? (
        <details>
          <summary>
            <strong>{item.text}</strong>
          </summary>
          <p className="reading-body">{item.body}</p>
        </details>
      ) : (
        <p>{item.text}</p>
      )}
      {item.isOwn && (
        <div className="row">
          {editing ? (
            <>
              <button
                type="button"
                className="button primary small"
                disabled={busy}
                onClick={() => void save()}
              >
                Save
              </button>
              <button type="button" className="button quiet small" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button type="button" className="button quiet small" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button
                type="button"
                className="button quiet small danger"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Remove this ${reading ? "reading" : "topic"}?`))
                    void act(() => api.removeAgendaItem(item.id));
                }}
              >
                Remove
              </button>
            </>
          )}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function AgendaForm({ lessonId, reload }: { lessonId: string; reload: () => Promise<void> }) {
  const [kind, setKind] = useState<AgendaKind>("topic");
  const [text, setText] = useState("");
  const [body, setBody] = useState("");
  const { busy, error, act } = useAction(reload);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    const item =
      kind === "reading" ? { kind, text: text.trim(), body: body.trim() } : { kind, text: text.trim() };
    if (await act(() => api.addAgendaItem(lessonId, item))) {
      setText("");
      setBody("");
    }
  };

  return (
    <form className="panel stack-sm" onSubmit={(event) => void add(event)}>
      <div className="row" role="radiogroup" aria-label="Add">
        {(["topic", "reading"] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            className="chip"
            aria-checked={kind === option}
            onClick={() => setKind(option)}
          >
            {option === "topic" ? "Topic" : "Reading"}
          </button>
        ))}
      </div>
      <AgendaFields kind={kind} text={text} body={body} onText={setText} onBody={setBody} />
      <div className="row">
        <button type="submit" className="button primary small" disabled={busy || text.trim() === ""}>
          Add {kind}
        </button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function AgendaFields(props: {
  kind: AgendaKind;
  text: string;
  body: string;
  onText: (text: string) => void;
  onBody: (body: string) => void;
}) {
  const reading = props.kind === "reading";
  return (
    <>
      <input
        className="input"
        aria-label={reading ? "Reading title" : "Topic"}
        placeholder={reading ? "Title, such as “Countries of South America”" : "What to talk about"}
        maxLength={MAX_TOPIC_LENGTH}
        value={props.text}
        onChange={(event) => props.onText(event.target.value)}
      />
      {reading && (
        <textarea
          className="input"
          rows={6}
          aria-label="Passage"
          placeholder="Paste the text the student reads aloud"
          maxLength={MAX_READING_LENGTH}
          value={props.body}
          onChange={(event) => props.onBody(event.target.value)}
        />
      )}
    </>
  );
}
