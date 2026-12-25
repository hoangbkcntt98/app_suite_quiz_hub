"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MAX_EXAM_MINUTES, MAX_EXAM_QUESTIONS, MAX_POINT_UNITS, type ExamDraftQuestion, type ExamInfo } from "@/lib/exam-types";
import type { LevelSection, Topic } from "@/lib/types";
import { api, errorMessage, Field, Icon, LevelSelect, Notice, SectionHeading } from "./ui";

type Draft = ExamDraftQuestion & { section: string; points: string };
type BuildMode = "draw" | "manual";
const units = (points: string) => Math.round(Number(points) * 100);
const pointProps = { type: "number", min: 0, max: MAX_POINT_UNITS / 100, step: 0.01, required: true };

export function ExamBuilder({ topics, close, saved }: { topics: Topic[]; close: () => void; saved: (exam: ExamInfo) => void }) {
  const [mode, setMode] = useState<BuildMode>("draw");
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [session, setSession] = useState("");
  const [sections, setSections] = useState<LevelSection[]>([]);
  const [count, setCount] = useState("10");
  const [search, setSearch] = useState("");
  const [browseLimit, setBrowseLimit] = useState("20");
  const [found, setFound] = useState<ExamDraftQuestion[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [items, setItems] = useState<Draft[]>([]);
  const [name, setName] = useState("");
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");
  const [group, setGroup] = useState("*");
  const [points, setPoints] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = [...new Set(items.map((item) => item.section))];
  const choices = [...new Set(items.flatMap((item) => item.sections))];
  const totalPoints = items.reduce((sum, item) => sum + units(item.points), 0) / 100;
  const target = groups.some((s) => `section:${s}` === group) ? group : "*";
  const canAdd = items.length < MAX_EXAM_QUESTIONS;
  const selectedFound = found?.filter((question) => selectedIds.includes(question.id) && !items.some(({ id }) => id === question.id)) ?? [];
  const availableFound = found?.filter((question) => !items.some(({ id }) => id === question.id)) ?? [];

  useEffect(() => {
    if (!topic || !level) return;
    const controller = new AbortController();
    api<LevelSection[]>({ action: "listSections", topicId: Number(topic), levelId: Number(level) }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setSections(result); })
      .catch((reason) => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [topic, level]);

  function changeTopic(value: string) {
    setTopic(value); setLevel(""); setSession(""); setSections([]); setFound(null); setSelectedIds([]);
  }

  function changeLevel(value: string) {
    setLevel(value); setSession(""); setSections([]); setFound(null); setSelectedIds([]);
  }

  function pickMode(next: BuildMode) {
    if (next === mode) return;
    setMode(next); setItems([]); setFound(null); setSelectedIds([]); setError(""); setGroup("*");
  }

  function add(question: ExamDraftQuestion) {
    if (!canAdd || items.some(({ id }) => id === question.id)) return;
    setItems((old) => [...old, { ...question, points: "1", section: (question.sections[0] ?? "").slice(0, 160) }]);
    setSelectedIds((old) => old.filter((id) => id !== question.id));
  }

  function addSelected() {
    if (!canAdd) return;
    const selected = new Set(selectedIds);
    const choices = (found ?? []).filter((question) => selected.has(question.id) && !items.some(({ id }) => id === question.id));
    const toAdd = choices.slice(0, MAX_EXAM_QUESTIONS - items.length);
    if (!toAdd.length) return;
    setItems((old) => [...old, ...toAdd.map((question) => ({
      ...question, points: "1", section: (question.sections[0] ?? "").slice(0, 160),
    }))]);
    setSelectedIds([]);
  }

  async function draw(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      const questions = await api<ExamDraftQuestion[]>({ action: "drawExam", topicId: Number(topic) || undefined,
        levelId: Number(level) || undefined, count: Number(count) });
      setItems(questions.map((q) => ({ ...q, points: "1", section: (q.sections[0] ?? "").slice(0, 160) })));
      setGroup("*");
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  async function browse(event: FormEvent) {
    event.preventDefault();
    setError(""); setBusy(true);
    try {
      setFound(await api<ExamDraftQuestion[]>({ action: "browseExamQuestions", topicId: Number(topic) || undefined,
        levelId: Number(level) || undefined, sectionId: Number(session) || undefined, search: search || undefined,
        limit: Number(browseLimit) }));
      setSelectedIds([]);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    const duration = Number(hours) * 60 + Number(minutes);
    if (duration > MAX_EXAM_MINUTES) { setError("The maximum time limit is seven days."); return; }
    setBusy(true);
    try {
      saved(await api<ExamInfo>({ action: "createExam", name, minutes: duration || null,
        items: items.map((q) => ({ id: q.id, section: q.section, units: units(q.points) })) }));
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  function change(index: number, patch: Partial<Pick<Draft, "points" | "section">>) {
    setItems((old) => old.map((q, i) => i === index ? { ...q, ...patch } : q));
  }
  return <>
    <button className="text-button" disabled={busy} onClick={close}>Back to exams</button>
    <SectionHeading index="EXAM BUILDER" title="Create an exam" subtitle="Draw a fixed random set, or browse the bank and add exactly the questions you want." />
    <div className="library-grid">
      <section className="panel form-stack">
        <div className="exam-mode" role="tablist" aria-label="Question selection method">
          <button role="tab" aria-selected={mode === "draw"} className="rating" onClick={() => pickMode("draw")}>Draw questions</button>
          <button role="tab" aria-selected={mode === "manual"} className="rating" onClick={() => pickMode("manual")}>Manual add questions</button>
        </div>
        {mode === "draw" ? <form className="form-stack" onSubmit={draw}>
          <h2>1. Draw questions</h2>
          <BankFilters topic={topic} level={level} setTopic={changeTopic} setLevel={changeLevel} topics={topics} disabled={busy || !!items.length} />
          <Field label="Number of questions"><input type="number" min={1} max={MAX_EXAM_QUESTIONS} required value={count}
            disabled={busy || !!items.length} onChange={(e) => setCount(e.target.value)} /></Field>
          {items.length ? <button type="button" className="button secondary" disabled={busy} onClick={() => { setItems([]); setError(""); }}>Discard draw and choose again</button>
            : <button className="button primary" disabled={busy}>{busy ? "Drawing..." : "Draw random questions"}</button>}
        </form> : <form className="form-stack" onSubmit={browse}>
          <h2>1. Browse questions</h2>
          <p className="muted">No questions are preselected. Filter by Topic, Certification, then Session and add the questions you want.</p>
          <BankFilters topic={topic} level={level} setTopic={changeTopic} setLevel={changeLevel} topics={topics} disabled={busy} />
          {topic && level && <Field label="Session"><select value={session} disabled={busy} onChange={(e) => { setSession(e.target.value); setFound(null); setSelectedIds([]); }}>
            <option value="">All sessions</option>{sections.map((item) => <option key={item.id} value={item.id}>{item.sectionName}</option>)}
          </select></Field>}
          <Field label="Search questions"><input value={search} maxLength={200} placeholder="Optional text search" disabled={busy}
            onChange={(e) => { setSearch(e.target.value); setFound(null); setSelectedIds([]); }} /></Field>
          <Field label="Browse limit"><input type="number" min={1} max={MAX_EXAM_QUESTIONS} required value={browseLimit} disabled={busy}
            onChange={(e) => { setBrowseLimit(e.target.value); setFound(null); setSelectedIds([]); }} /></Field>
          <button className="button primary" disabled={busy}>{busy ? "Searching..." : "Browse questions"}</button>
          {found && <div className="exam-browser" aria-live="polite">
            <p><strong>{found.length}</strong> matching questions (up to {browseLimit})</p>
            {!found.length && <p className="muted">No questions match these filters.</p>}
            {!!availableFound.length && <div className="exam-select-actions">
              <label><input type="checkbox" checked={selectedFound.length === availableFound.length} disabled={busy || !canAdd}
                onChange={(e) => setSelectedIds(e.target.checked ? availableFound.map(({ id }) => id) : [])} /> Select all results</label>
              <button type="button" className="button secondary small" disabled={busy || !canAdd || !selectedFound.length} onClick={addSelected}>
                Add selected ({selectedFound.length})</button>
            </div>}
            {found.map((question) => {
              const added = items.some(({ id }) => id === question.id);
              const selected = selectedIds.includes(question.id);
              return <article className="exam-row" key={question.id}>
                <label className="exam-select">
                  <input type="checkbox" checked={selected} disabled={busy || added || !canAdd}
                    aria-label={`Select question: ${question.question}`}
                    onChange={(e) => setSelectedIds((old) => e.target.checked ? [...old, question.id] : old.filter((id) => id !== question.id))} />
                  Select
                </label>
                <p><strong>{question.question}</strong></p>
                <small className="muted">{[question.topic, question.level, question.sections.join(", ")].filter(Boolean).join(" / ") || "No classification"}</small>
                <button type="button" className="button secondary small" disabled={busy || added || !canAdd} onClick={() => add(question)}>
                  {added ? "Added" : !canAdd ? "Exam limit reached" : "Add to exam"}</button>
              </article>;
            })}
          </div>}
        </form>}
      </section>
      <section className="panel form-stack">
        <h2>2. Configure exam</h2>
        <form id="exam-details" className="form-stack" onSubmit={save}>
          <Field label="Exam name"><input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <fieldset className="form-stack"><legend className="field-label">Test time limit (optional)</legend>
            <div className="field-grid">
              <Field label="Hours"><input type="number" min={0} max={168} placeholder="0" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
              <Field label="Minutes"><input type="number" min={0} max={59} placeholder="0" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
            </div><small>Leave at zero for no limit. Practice never uses a countdown.</small>
          </fieldset>
        </form>
        {!items.length ? <p className="muted">{mode === "manual" ? "Use Browse questions to add questions to this exam." : "Draw questions first to preview your exam."}</p> : <>
          <form className="exam-bulk form-stack" onSubmit={(e) => {
            e.preventDefault();
            setItems((old) => old.map((q) => target === "*" || target === `section:${q.section}` ? { ...q, points } : q));
          }}>
            <h3>Assign points</h3>
            <div className="field-grid">
              <Field label="Apply to"><select value={target} onChange={(e) => setGroup(e.target.value)}>
                <option value="*">All questions</option>{groups.map((s) => <option key={s} value={`section:${s}`}>{s || "No session"}</option>)}
              </select></Field>
              <Field label="Points per question"><input {...pointProps} value={points} onChange={(e) => setPoints(e.target.value)} /></Field>
            </div>
            <button className="button secondary small" disabled={busy}>Apply points</button>
          </form>
          <p className="muted">Keep a bank session or enter your own. You can override points on any question.</p>
          <datalist id="exam-sections">{choices.map((s) => <option key={s} value={s} />)}</datalist>
          {items.map((q, i) => <div key={q.id} className="exam-row form-stack">
            <div className="exam-item-title"><p><strong>{i + 1}.</strong> {q.question}</p><button type="button" className="icon-button danger compact" disabled={busy}
              aria-label={`Remove question ${i + 1} from exam`} title="Remove question"
              onClick={() => setItems((old) => old.filter(({ id }) => id !== q.id))}><Icon name="trash" size={16} /></button></div>
            <div className="field-grid">
              <Field label={`Session for Q${i + 1}`}><input form="exam-details" list="exam-sections" value={q.section} maxLength={160}
                onChange={(e) => change(i, { section: e.target.value })} /></Field>
              <Field label={`Points for Q${i + 1}`}><input {...pointProps} form="exam-details" value={q.points} onChange={(e) => change(i, { points: e.target.value })} /></Field>
            </div></div>)}
          <strong>{items.length} questions &middot; {totalPoints} points total</strong>
        </>}
        <button className="button primary" form="exam-details" disabled={busy || !items.length}>{busy ? "Saving..." : "Save exam"}</button>
      </section>
    </div>
    {error && <Notice error>{error}</Notice>}
  </>;
}

function BankFilters({ topic, level, setTopic, setLevel, topics, disabled }: {
  topic: string; level: string; setTopic: (value: string) => void; setLevel: (value: string) => void; topics: Topic[]; disabled: boolean;
}) {
  return <>
    <Field label="Topic"><select value={topic} disabled={disabled} onChange={(e) => setTopic(e.target.value)}>
      <option value="">All topics</option>{topics.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.count})</option>)}
    </select></Field>
    {topic && <LevelSelect topic={topics.find((item) => item.id === Number(topic))} value={level} onChange={setLevel} counts disabled={disabled} />}
  </>;
}
