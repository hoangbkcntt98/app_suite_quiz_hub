"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { MAX_SECTION_PROMPT_LENGTH, type SectionPrompt, type Topic } from "@/lib/types";
import { api, errorMessage, Field, LevelSelect, Notice } from "./ui";

type PromptScope = { topics: Topic[]; topicId: number; levelId: number };

export function TestPrompt({ prompt }: { prompt: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ prompt: string; output?: string; error?: string }>();
  const current = result?.prompt === prompt ? result : undefined;

  async function run() {
    setBusy(true);
    setResult(undefined);
    try {
      const { output } = await api<{ output: string }>({ action: "testSectionPrompt", prompt });
      setResult({ prompt, output });
    } catch (error) {
      setResult({ prompt, error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return <div className="form-stack tight">
    <button type="button" className="button secondary small fit" disabled={!prompt.trim() || busy}
      onClick={run}>{busy ? "Testing prompt..." : "Test Prompt"}</button>
    {current?.error && <Notice error>{current.error}</Notice>}
    {current?.output && <Field label="Test output" hint="Preview only. No questions are saved.">
      <textarea readOnly rows={8} value={current.output} />
    </Field>}
  </div>;
}

function PromptForm({ section, ...scope }: PromptScope & { section: SectionPrompt }) {
  const [saved, setSaved] = useState(section.prompt);
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFeedback(undefined);
    try {
      const { prompt } = await api<{ prompt: string }>({
        action: "saveSectionPrompt", topicId: scope.topicId, levelId: scope.levelId, sectionId: section.id, prompt: draft,
      });
      setSaved(prompt);
      setDraft(prompt);
      setFeedback({ message: prompt ? "Prompt saved." : "Prompt removed." });
    } catch (error) {
      setFeedback({ message: errorMessage(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-stack tight" onSubmit={save}>
    <Field label={`Prompt for ${section.sectionName}`}>
      <textarea rows={4} maxLength={MAX_SECTION_PROMPT_LENGTH} value={draft} disabled={busy}
        placeholder="Describe the skills, question format, and difficulty to use for this section."
        onChange={(event) => { setDraft(event.target.value); setFeedback(undefined); }} />
    </Field>
    <div className="section-actions">
      <BrowsePrompt {...scope} disabled={busy} onPick={({ prompt }) => { setDraft(prompt); setFeedback(undefined); }} />
      <button className="button secondary small fit" disabled={busy || draft.trim() === saved}>
        {busy ? "Saving..." : !draft.trim() && saved ? "Remove prompt" : "Save prompt"}
      </button>
    </div>
    <TestPrompt prompt={draft} />
    {feedback && <Notice error={feedback.error}>{feedback.message}</Notice>}
  </form>;
}

function LoadPrompts({ topicId, levelId, children }: { topicId: number; levelId: number; children: (sections: SectionPrompt[]) => ReactNode }) {
  const [result, setResult] = useState<{ sections: SectionPrompt[] } | { error: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api<SectionPrompt[]>({ action: "listSectionPrompts", topicId, levelId }, controller.signal)
      .then((sections) => { if (!controller.signal.aborted) setResult({ sections }); })
      .catch((error) => { if (!controller.signal.aborted) setResult({ error: errorMessage(error) }); });
    return () => controller.abort();
  }, [topicId, levelId, attempt]);

  if (!result) return <p className="muted" role="status">Loading section prompts...</p>;
  if ("error" in result) return <div className="form-stack tight">
    <Notice error>{result.error}</Notice>
    <button type="button" className="button secondary small fit" onClick={() => {
      setResult(undefined); setAttempt((n) => n + 1);
    }}>Try again</button>
  </div>;
  return children(result.sections);
}

export function SectionPromptEditor({ onTopics, ...scope }: PromptScope & { onTopics: () => void }) {
  return <LoadPrompts topicId={scope.topicId} levelId={scope.levelId}>{(sections) => sections.length ? <>
    <p className="muted">Write instructions or browse a saved prompt to use as a starting point. Save changes per section.</p>
    {sections.map((section) => <PromptForm key={section.id} section={section} {...scope} />)}
  </> : <p className="play-hint">No sections in this level or certification.{" "}
    <button type="button" className="inline-link" onClick={onTopics}>Add a section in Topics</button></p>}</LoadPrompts>;
}

type PickPrompt = (section: SectionPrompt) => void;

function PromptChoices({ sections, onPick }: { sections: SectionPrompt[]; onPick: PickPrompt }) {
  const [id, setId] = useState("");
  const saved = sections.filter(({ prompt }) => prompt.trim());
  const choice = saved.find((section) => String(section.id) === id);
  if (!saved.length) return <p className="muted">No saved prompts in this level or certification.</p>;
  return <>
    <Field label="Section"><select value={id} onChange={(event) => setId(event.target.value)}>
      <option value="">Select a saved prompt</option>
      {saved.map(({ id, sectionName }) => <option key={id} value={id}>{sectionName}</option>)}
    </select></Field>
    {choice && <>
      <Field label="Prompt preview"><textarea readOnly rows={5} value={choice.prompt} /></Field>
      <TestPrompt key={choice.id} prompt={choice.prompt} />
    </>}
    <button type="button" className="button primary fit" disabled={!choice} onClick={() => choice && onPick(choice)}>Use prompt</button>
  </>;
}

function PromptDialog({ topics, topicId, levelId, onPick, close }: PromptScope & { onPick: PickPrompt; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [sourceTopic, setSourceTopic] = useState(topicId);
  const [sourceLevel, setSourceLevel] = useState(String(levelId || ""));
  const topic = topics.find(({ id }) => id === sourceTopic);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className="delete-dialog panel form-stack" aria-labelledby={headingId}
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <h2 id={headingId}>Browse Prompt</h2>
    <Field label="Source topic"><select value={sourceTopic} onChange={(event) => {
      setSourceTopic(Number(event.target.value)); setSourceLevel("");
    }}>
      {topics.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></Field>
    <LevelSelect topic={topic} label="Source level or certification" value={sourceLevel} onChange={setSourceLevel}
      disabled={!topic?.levels.length} placeholder={topic?.levels.length ? "Select a level or certification" : "No levels or certifications yet"} />
    {sourceLevel && <LoadPrompts key={`${sourceTopic}:${sourceLevel}`} topicId={sourceTopic} levelId={Number(sourceLevel)}>
      {(sections) => <PromptChoices sections={sections} onPick={onPick} />}
    </LoadPrompts>}
    <button type="button" className="button secondary fit" onClick={close}>Cancel</button>
  </dialog>;
}

export function BrowsePrompt({ disabled, onPick, ...scope }: PromptScope & { disabled?: boolean; onPick: PickPrompt }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="button secondary small fit" aria-haspopup="dialog" disabled={disabled}
      onClick={() => setOpen(true)}>Browse Prompt</button>
    {open && <PromptDialog {...scope} close={() => setOpen(false)} onPick={(section) => { onPick(section); setOpen(false); }} />}
  </>;
}
