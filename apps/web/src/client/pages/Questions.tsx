import { useState } from "react";
import { DIFFICULTIES, TOPICS, type Me, type Question } from "@verbatim/contract";
import { api, errorMessage, type QuestionInput } from "../lib/api";
import { count } from "../lib/format";
import { DIFFICULTY, TOPIC } from "../lib/labels";
import { useResource } from "../lib/useResource";
import { Badge, Empty, ErrorText, PageHeader, Pending } from "../ui";

export function QuestionsPage({ me }: { me: Me }) {
  const questions = useResource(api.questions);
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const isTutor = me.role === "tutor";

  const needle = filter.trim().toLowerCase();
  const shown = (questions.data ?? []).filter(
    (question) =>
      !needle ||
      question.prompt.toLowerCase().includes(needle) ||
      question.tags.some((tag) => tag.includes(needle)) ||
      TOPIC[question.topic].label.toLowerCase().includes(needle),
  );

  const saved = async () => {
    setEditing(null);
    await questions.reload();
  };

  return (
    <>
      <PageHeader title="Questions">
        {isTutor && editing !== "new" && (
          <button type="button" className="button primary" onClick={() => setEditing("new")}>
            New question
          </button>
        )}
      </PageHeader>
      <p className="muted">
        {isTutor
          ? "The interview questions you ask. Tag a stretch of a lesson with one to grade the answer."
          : "The interview questions your tutor asks in lessons."}
      </p>
      {editing === "new" && <QuestionForm onDone={saved} onCancel={() => setEditing(null)} />}
      {!questions.data ? (
        <Pending error={questions.error} />
      ) : questions.data.length === 0 ? (
        <Empty title="No questions yet">
          {isTutor && <p className="muted">Write the first question you plan to ask.</p>}
        </Empty>
      ) : (
        <>
          <input
            className="input"
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by text, tag or topic"
            aria-label="Filter questions"
          />
          {shown.length === 0 && <p className="muted">No question matches “{filter}”.</p>}
          <ul className="list">
            {shown.map((question) =>
              editing === question.id ? (
                <li key={question.id}>
                  <QuestionForm question={question} onDone={saved} onCancel={() => setEditing(null)} />
                </li>
              ) : (
                <QuestionRow
                  key={question.id}
                  question={question}
                  canEdit={isTutor}
                  onEdit={() => setEditing(question.id)}
                  onRemoved={questions.reload}
                />
              ),
            )}
          </ul>
        </>
      )}
    </>
  );
}

function QuestionRow(props: {
  question: Question;
  canEdit: boolean;
  onEdit: () => void;
  onRemoved: () => Promise<void>;
}) {
  const { question } = props;
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    if (!confirm("Delete this question?")) return;
    try {
      await api.removeQuestion(question.id);
      await props.onRemoved();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  return (
    <li className="list-row align-start">
      <span className="list-main">
        <span>{question.prompt}</span>
        <span className="row wrap">
          <Badge tone={TOPIC[question.topic].tone}>{TOPIC[question.topic].label}</Badge>
          <Badge tone={DIFFICULTY[question.difficulty].tone}>{DIFFICULTY[question.difficulty].label}</Badge>
          {question.tags.map((tag) => (
            <span key={tag} className="tag">
              {tag}
            </span>
          ))}
          <span className="muted">
            {question.usageCount === 0 ? "not asked yet" : count(question.usageCount, "tagged answer")}
          </span>
        </span>
        <ErrorText>{error}</ErrorText>
      </span>
      {props.canEdit && (
        <span className="row">
          <button type="button" className="button quiet" onClick={props.onEdit}>
            Edit
          </button>
          <button type="button" className="button quiet danger" onClick={() => void remove()}>
            Delete
          </button>
        </span>
      )}
    </li>
  );
}

function QuestionForm(props: { question?: Question; onDone: () => Promise<void>; onCancel: () => void }) {
  const [input, setInput] = useState<QuestionInput>({
    topic: props.question?.topic ?? "algorithms",
    difficulty: props.question?.difficulty ?? "medium",
    prompt: props.question?.prompt ?? "",
    tags: props.question?.tags ?? [],
  });
  const [tags, setTags] = useState(input.tags.join(", "));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const value = {
      ...input,
      prompt: input.prompt.trim(),
      tags: tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean),
    };
    try {
      if (props.question) await api.editQuestion(props.question.id, value);
      else await api.addQuestion(value);
      await props.onDone();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <form
      className="panel stack-sm"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="field">
        <span>Question</span>
        <textarea
          className="input"
          rows={3}
          value={input.prompt}
          onChange={(event) => setInput({ ...input, prompt: event.target.value })}
          required
          autoFocus
        />
      </label>
      <div className="row wrap">
        <label className="field">
          <span>Topic</span>
          <select
            className="input"
            value={input.topic}
            onChange={(event) => setInput({ ...input, topic: event.target.value as QuestionInput["topic"] })}
          >
            {TOPICS.map((topic) => (
              <option key={topic} value={topic}>
                {TOPIC[topic].label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Difficulty</span>
          <select
            className="input"
            value={input.difficulty}
            onChange={(event) =>
              setInput({ ...input, difficulty: event.target.value as QuestionInput["difficulty"] })
            }
          >
            {DIFFICULTIES.map((difficulty) => (
              <option key={difficulty} value={difficulty}>
                {DIFFICULTY[difficulty].label}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <span>Tags, separated by commas</span>
          <input
            className="input"
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="graphs, caching"
          />
        </label>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="row">
        <button type="submit" className="button primary" disabled={busy || !input.prompt.trim()}>
          {props.question ? "Save" : "Add question"}
        </button>
        <button type="button" className="button quiet" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
