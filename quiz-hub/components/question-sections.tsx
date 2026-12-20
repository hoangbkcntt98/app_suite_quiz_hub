"use client";

import { useEffect, useState } from "react";
import type { QuestionSection } from "@/lib/types";
import { api, errorMessage, Notice } from "./ui";

type Props = { topicId: number; levelId: number; questionId: number; disabled: boolean };

function SectionAssignments({ topicId, levelId, questionId, disabled }: Props) {
  const [sections, setSections] = useState<QuestionSection[]>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<QuestionSection[]>({ action: "listQuestionSections", topicId, levelId, questionId }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setSections(result); })
      .catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [topicId, levelId, questionId, attempt]);

  async function change(section: QuestionSection, assigned: boolean) {
    if (saving || disabled) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await api({ action: "setQuestionSection", topicId, levelId, questionId, sectionId: section.id, assigned });
      setSections((current) => current?.map((item) => item.id === section.id ? { ...item, assigned } : item));
      setStatus(assigned ? `Added to "${section.sectionName}".` : `Removed from "${section.sectionName}". The question was kept.`);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return <div className="form-stack tight">
    {error && <>
      <Notice error>{error}</Notice>
      <button type="button" className="button secondary small fit" disabled={disabled || saving} onClick={() => {
        setSections(undefined);
        setError("");
        setAttempt((current) => current + 1);
      }}>Reload sections</button>
    </>}
    {!sections && !error && <p className="muted" role="status">Loading section assignments...</p>}
    {sections?.length === 0 && <p className="muted">No sections for this level or certification. Add sections in Topics.</p>}
    {!!sections?.length && <fieldset className="section-assignments" disabled={disabled || saving} aria-busy={saving}>
      <legend className="field-label">Assigned sections</legend>
      <p className="muted">Check a section to add this question. Uncheck it to remove the link without deleting the question.</p>
      {sections.map((section) => <label key={section.id}>
        <input type="checkbox" checked={section.assigned}
          onChange={(event) => void change(section, event.target.checked)} />
        <span>{section.sectionName}</span>
      </label>)}
    </fieldset>}
    {status && <Notice>{status}</Notice>}
  </div>;
}

export function QuestionSectionEditor(props: Props) {
  const [expanded, setExpanded] = useState(false);
  return <details className="level-sections" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Manage section assignments</summary>
    {expanded && <SectionAssignments {...props} />}
  </details>;
}
