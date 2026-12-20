"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { LevelSection } from "@/lib/types";
import { api, DeleteButton, errorMessage, Field, Icon, Notice, type DeleteControls } from "./ui";

function SectionForm({ section, busy, error, save, close }: {
  section?: LevelSection; busy: boolean; error?: string;
  save: (event: FormEvent<HTMLFormElement>) => void; close: () => void;
}) {
  return <form className="form-stack tight section-editor" onSubmit={save}>
    <Field label="Section name">
      <input name="sectionName" required defaultValue={section?.sectionName} disabled={busy} />
    </Field>
    <Field label="Percentage (optional)" hint="Use 0 to 100, including decimals, or leave blank.">
      <input type="number" name="percentage" min={0} max={100} step="any" defaultValue={section?.percentage ?? ""}
        disabled={busy} />
    </Field>
    {error && <Notice error>{error}</Notice>}
    <div className="section-actions">
      <button className="button secondary small" disabled={busy}>{busy ? "Saving..." : section ? "Save changes" : "Save section"}</button>
      <button type="button" className="button secondary small" disabled={busy} onClick={close}>Cancel</button>
    </div>
  </form>;
}

function SectionManager({ topicId, levelId, levelName, deletion, onManageQuestions }: {
  topicId: number; levelId: number; levelName: string; deletion: DeleteControls; onManageQuestions: () => void;
}) {
  const [load, setLoad] = useState<{ sections: LevelSection[] } | { error: string }>();
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

  useEffect(() => {
    const controller = new AbortController();
    api<LevelSection[]>({ action: "listSections", topicId, levelId }, controller.signal)
      .then((sections) => { if (!controller.signal.aborted) setLoad({ sections }); })
      .catch((error) => { if (!controller.signal.aborted) setLoad({ error: errorMessage(error) }); });
    return () => controller.abort();
  }, [topicId, levelId, attempt]);

  function choose(next: typeof editing) {
    setFeedback(undefined);
    setEditing(next);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || editing === null) return;
    const data = new FormData(event.currentTarget);
    const sectionName = String(data.get("sectionName") ?? "");
    const value = String(data.get("percentage") ?? "");
    const percentage = value === "" ? null : Number(value);
    if (percentage !== null && !Number.isFinite(percentage)) {
      setFeedback({ message: "Enter a percentage from 0 to 100.", error: true });
      return;
    }
    const creating = editing === "new";
    setBusy(true);
    setFeedback(undefined);
    try {
      const saved = await api<LevelSection>({
        action: creating ? "createSection" : "updateSection", id: creating ? undefined : editing,
        topicId, levelId, sectionName, percentage,
      });
      setLoad((current) => current && "sections" in current ? {
        sections: [...current.sections.filter(({ id }) => id !== saved.id), saved],
      } : current);
      setEditing(null);
      setFeedback({ message: `${creating ? "Added" : "Updated"} "${saved.sectionName}".` });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  if (!load) return <p className="muted" role="status">Loading sections...</p>;
  if ("error" in load) return <div className="form-stack tight">
    <Notice error>{load.error}</Notice>
    <button type="button" className="button secondary small fit" onClick={() => {
      setLoad(undefined);
      setAttempt((previous) => previous + 1);
    }}>Try again</button>
  </div>;

  const sections = [...load.sections].sort((a, b) => a.sectionName.localeCompare(b.sectionName, "en") || a.id - b.id);
  const formError = feedback?.error ? feedback.message : undefined;
  return <div className="form-stack tight" aria-busy={busy}>
    <p className="muted">Sections are optional. Percentages do not have to add up to 100 and do not weight quizzes.</p>
    {sections.length > 0 && <button type="button" className="inline-link fit" disabled={busy} onClick={onManageQuestions}>
      Manage section assignments in Question Bank
    </button>}
    {feedback && !feedback.error && <Notice>{feedback.message}</Notice>}
    {sections.length ? <ul className="section-list" role="list">
      {sections.map((section) => <li key={section.id}>
        <div className="section-row">
          <div><strong>{section.sectionName}</strong>
            <small className="muted">{section.percentage === null ? "No percentage" : `${section.percentage}%`}</small></div>
          <div className="section-actions">
            <button className="button secondary small" type="button" disabled={busy || editing === section.id}
              aria-label={`Edit section "${section.sectionName}"`} onClick={() => choose(section.id)}>Edit</button>
            <DeleteButton controls={{ ...deletion, disabled: deletion.disabled || busy }} target={{
              input: { action: "deleteSection", topicId, levelId, id: section.id },
              name: `section "${section.sectionName}" from "${levelName}"`,
              impact: "This section and its question links will be deleted. The questions will be kept.",
              onDeleted() {
                setLoad((current) => current && "sections" in current
                  ? { sections: current.sections.filter(({ id }) => id !== section.id) } : current);
                setEditing((current) => current === section.id ? null : current);
                setFeedback({ message: `Deleted section "${section.sectionName}".` });
              },
            }}>Delete</DeleteButton>
          </div>
        </div>
        {editing === section.id && <SectionForm section={section} busy={busy} error={formError} save={save} close={() => choose(null)} />}
      </li>)}
    </ul> : <p className="muted">No sections yet.</p>}
    {editing === "new" ? <SectionForm busy={busy} error={formError} save={save} close={() => choose(null)} />
      : <button type="button" className="button secondary small fit" disabled={busy} onClick={() => choose("new")}>
        <Icon name="plus" size={16} /> Add section
      </button>}
  </div>;
}

export function LevelSections(props: Parameters<typeof SectionManager>[0]) {
  const [expanded, setExpanded] = useState(false);
  return <details className="level-sections" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary aria-label={`Sections for ${props.levelName}`}>Sections</summary>
    {expanded && <SectionManager {...props} />}
  </details>;
}
